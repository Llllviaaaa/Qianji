import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { agent } from "../lib/agent";
import { harnessRuntimes } from "../lib/harnessRuntime";
import { describeError } from "../lib/errors";
import { hunkKey, restorePatch, restorePreview } from "../lib/restoreSelection";
import { useAppStore } from "../store";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";

function currentTurn() {
  const { sessionId, messages } = useAppStore.getState();
  const id = messages.findLast(message => message.role === "user")?.entryId;
  return sessionId && id && /^\d+$/.test(id) ? { sessionId, userSeq: Number(id) } : null;
}

export function RestoreChangesDialog({ cwd, paths, session, close, refresh }: {
  session?: boolean;
  cwd: string;
  paths: string[];
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const id = useId();
  const [turn] = useState(() => session ? currentTurn() : null);
  const streaming = useAppStore(state => state.isStreaming);
  const [selected, select] = useState(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const read = async () => {
    const root = await agent.gitRepositoryRoot(cwd);
    if (turn && root) {
      const result = await harnessRuntimes.call("checkpoint.diff", { ...turn, previewPaths: paths }).catch(() => null);
      if (result?.preview && result.preview.root === root && !result.indexChanged) {
        return { root, scoped: true, files: restorePreview(result.preview.diff, paths) };
      }
    }
    const snapshot = await agent.gitReviewSnapshot(cwd, "unstaged");
    return { root, scoped: false, files: restorePreview(snapshot.diff, paths) };
  };
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["restore-preview", id, cwd, paths],
    queryFn: read,
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const skipped = paths.filter(path => !data?.files.some(file => file.path === path));

  async function restore() {
    if (!data || busy || !selected.size) return;
    setBusy(true);
    setFailure("");
    try {
      const patch = restorePatch(data.files, selected);
      const latest = await read();
      if (!patch || latest.root !== data.root || latest.scoped !== data.scoped
        || patch !== restorePatch(latest.files, selected)) {
        select(new Set());
        setFailure("文件有新变化，已停止撤销。请重新核对改动。");
        await refetch();
        return;
      }
      await agent.gitApplyPatch(cwd, patch, { cached: false, reverse: true });
      close();
      useAppStore.getState().showToast(`已撤销 ${selected.size} 处未暂存的改动`, "info");
      void refresh().catch(() => useAppStore.getState().showToast("撤销已完成，请手动刷新变更列表", "error"));
    } catch (err) {
      setFailure(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open className="qj-restore" title="选择要撤销的改动"
      description="下方可能包含你手动写的内容。撤销会移除选中段落里的新增行，恢复删除行。已暂存的内容会保留。"
      onOpenChange={open => { if (!open && !busy) close(); }}
      hideCloseButton={busy}
      footer={<>
        <Button disabled={busy} onClick={close}>取消</Button>
        <Button variant="danger" disabled={busy || isFetching || streaming || !selected.size} onClick={() => void restore()}>
          {busy ? "正在撤销…" : `撤销选中的 ${selected.size} 处改动`}
        </Button>
      </>}>
      {streaming && <p role="status">任务仍在执行，结束后才能撤销。</p>}
      {session && data && (data.scoped
        ? <p>仅显示本轮开始后发生的改动。更早的改动请在工作台查看。</p>
        : <p role="status">本轮快照不可用或暂存区有变化，当前显示这些文件的全部未暂存差异，请逐段核对。</p>)}
      {isFetching && <p role="status">正在读取改动…</p>}
      {(error || failure) && <p role="alert">{failure || describeError(error)}</p>}
      {data?.files.map(file => <section key={file.path}>
        <strong>{file.path}</strong>
        {file.hunks.map((hunk, index) => {
          const key = hunkKey(file.path, index);
          return <label key={key}>
            <input type="checkbox" disabled={busy || isFetching} checked={selected.has(key)}
              aria-label={`${file.path} 第 ${index + 1} 处改动`}
              onChange={event => {
                const next = new Set(selected);
                if (event.target.checked) next.add(key);
                else next.delete(key);
                select(next);
              }} />
            <code>{hunk}</code>
          </label>;
        })}
      </section>)}
      {data && skipped.length > 0 && <p>以下文件没有可安全撤销的未暂存文本差异，已跳过<br />{skipped.join("、")}</p>}
    </Dialog>
  );
}
