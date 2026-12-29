import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { agent } from "../lib/agent";
import { harnessRuntimes } from "../lib/harnessRuntime";
import { describeError } from "../lib/errors";
import { hunkKey, restorePatch, restorePreview, undoHunkView } from "../lib/restoreSelection";
import { useAppStore } from "../store";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";

function currentTurn() {
  const { sessionId, messages } = useAppStore.getState();
  const id = messages.findLast(message => message.role === "user")?.entryId;
  return sessionId && id && /^\d+$/.test(id) ? { sessionId, userSeq: Number(id) } : null;
}

const actions = { remove: "将移除", restore: "将恢复", context: "保留" };

function revealChange(input: HTMLInputElement) {
  const row = input.closest<HTMLElement>(".qj-undo-hunk");
  const body = row?.closest(".qj-dialog-body");
  if (!row || !body) return;
  // A long hunk cannot fit. Keep its checkbox and the start of the diff together.
  const block = row.offsetHeight > body.clientHeight ? "start" : "nearest";
  row.scrollIntoView({ block, inline: "nearest" });
}

function UndoLines({ view }: { view: ReturnType<typeof undoHunkView> }) {
  return <div className="qj-undo-lines">
    {view.parts.map((part, index) => {
      const text = part.lines.join("\n");
      const block = <span key={index} className="qj-undo-block" data-operation={part.kind}>
        <span className="qj-undo-verb">{actions[part.kind]}</span>
        <code>
          {part.lines.every(line => line === "") ? <small>{part.lines.length} 个空行</small> : text}
          {part.lineEnding && <small>换行格式 {part.lineEnding}</small>}
          {part.noNewline && <small>末行无换行</small>}
        </code>
      </span>;
      // Keep the change itself in view even when one unchanged line wraps for pages.
      if (part.kind !== "context" || (part.lines.length <= 5 && text.length <= 180)) return block;
      return <details key={index}>
        <summary>保留 {part.lines.length} 行原文</summary>
        {block}
      </details>;
    })}
  </div>;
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
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [failure, setFailure] = useState<{ message: string; needsRead: boolean } | null>(null);
  const read = async () => {
    const root = await agent.gitRepositoryRoot(cwd);
    if (session) {
      // A failed checkpoint read must never widen a conversation undo to personal edits.
      const unavailable = "无法单独确认本轮改动。请重试，或到工作台的变更面板逐段核对。";
      if (!turn || !root) throw new Error(unavailable);
      const result = await harnessRuntimes.call("checkpoint.diff", { ...turn, previewPaths: paths })
        .catch(() => { throw new Error(unavailable); });
      if (!result.preview || result.preview.root !== root || result.indexChanged) throw new Error(unavailable);
      return { root, files: restorePreview(result.preview.diff, paths) };
    }
    const snapshot = await agent.gitReviewSnapshot(cwd, "unstaged");
    return { root, files: restorePreview(snapshot.diff, paths) };
  };
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["restore-preview", id, cwd, paths, session, turn],
    queryFn: read,
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    networkMode: "always",
  });
  // React Query retains old data on a read error. Only display actionable, current previews.
  const needsRead = error !== null || failure?.needsRead;
  const preview = needsRead || isFetching ? undefined : data;
  const files = useMemo(() => preview?.files.map(file => ({
    path: file.path,
    deleting: file.header.includes("\ndeleted file mode "),
    hunks: file.hunks.map(undoHunkView),
  })) ?? [], [preview]);
  const skipped = paths.filter(path => !files.some(file => file.path === path));
  let fileCount = 0, remove = 0, restoreLines = 0;
  for (const file of files) {
    const chosen = file.hunks.filter((_, index) => selected.has(hunkKey(file.path, index)));
    if (chosen.length) fileCount++;
    for (const view of chosen) {
      remove += view.remove;
      restoreLines += view.restore;
    }
  }

  async function reload() {
    select(new Set());
    setFailure(null);
    await refetch();
  }

  async function restore() {
    if (!preview || busy || streaming || !selected.size) return;
    setBusy(true);
    setFailure(null);
    let submitted = false;
    try {
      const patch = restorePatch(preview.files, selected);
      const latest = await read();
      // Switching workspaces can unmount the dialog while the preflight read is pending.
      if (!mounted.current) return;
      const active = session ? currentTurn() : null;
      if (session && (active?.sessionId !== turn?.sessionId || active?.userSeq !== turn?.userSeq)) {
        select(new Set());
        close();
        useAppStore.getState().showToast("当前对话已变化，已停止撤销。请重新打开预览。", "warning");
        return;
      }
      if (!patch || useAppStore.getState().isStreaming || latest.root !== preview.root
        || patch !== restorePatch(latest.files, selected)) {
        select(new Set());
        setFailure({ message: "文件或任务有新变化，已停止撤销。请重新核对改动。", needsRead: false });
        await refetch();
        return;
      }
      submitted = true;
      await agent.gitApplyPatch(cwd, patch, { cached: false, reverse: true });
      if (mounted.current) close();
      useAppStore.getState().showToast(`已撤销 ${fileCount} 个文件中的 ${selected.size} 处改动`, "info");
      void refresh().catch(() => useAppStore.getState().showToast("撤销已完成，请手动刷新变更列表", "error"));
    } catch (err) {
      const reason = submitted ? "撤销结果未确认，请先核对文件。" : "无法核对最新改动，已停止撤销。";
      if (mounted.current) {
        select(new Set());
        setFailure({ message: reason + describeError(err), needsRead: true });
      } else if (submitted) {
        useAppStore.getState().showToast(reason + describeError(err), "warning");
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <Dialog open containFocus className="qj-restore" title="选择要撤销的改动"
      description="勾选后再确认。改动中可能有你手写的内容。未选中的段落和已暂存的内容都会保留。"
      onOpenChange={open => { if (!open && !busy) close(); }}
      hideCloseButton={busy}
      footer={<>
        {preview && files.length > 0 && <span className="qj-undo-impact" role="status">
          {selected.size ? `涉及 ${fileCount} 个文件，将移除 ${remove} 行，恢复 ${restoreLines} 行` : "尚未选择改动"}
        </span>}
        <Button disabled={busy} onClick={close}>取消</Button>
        <Button variant="danger" disabled={busy || !preview || streaming || !selected.size} onClick={() => void restore()}>
          {busy ? "正在撤销…" : `撤销选中的 ${selected.size} 处改动`}
        </Button>
      </>}>
      {streaming && <p role="status">任务仍在执行，结束后才能撤销。</p>}
      {session && preview && <p>仅显示本轮开始后发生的改动。更早的改动请在工作台查看。</p>}
      {isFetching && <p role="status">正在读取改动…</p>}
      {!isFetching && (error || failure) && <p role="alert">
        {error ? "读取改动失败。" + describeError(error) : failure?.message}
      </p>}
      {!isFetching && needsRead && <Button onClick={() => void reload()} disabled={busy}>重新读取改动</Button>}
      {files.map((file, fileIndex) => <section key={file.path}>
        <strong>{file.path}</strong>{file.deleting && <span> · 恢复已删除的文件</span>}
        {file.hunks.map((view, index) => {
          const key = hunkKey(file.path, index);
          const desc = `${id}-${fileIndex}-${index}`;
          return <div className="qj-undo-hunk" key={key}>
            <label className="qj-undo-choice">
              <input type="checkbox" disabled={busy} checked={selected.has(key)}
                aria-label={`${file.path} 第 ${index + 1} 处改动`}
                aria-describedby={desc}
                onFocus={event => {
                  if (event.currentTarget.matches(":focus-visible")) revealChange(event.currentTarget);
                }}
                onChange={event => {
                  setFailure(null);
                  const next = new Set(selected);
                  if (event.target.checked) {
                    next.add(key);
                    revealChange(event.currentTarget);
                  } else next.delete(key);
                  select(next);
                }} />
              <span id={desc}>第 {index + 1} 处{view.start > 0 && ` · 第 ${view.start} 行附近`}
                <span className="sr-only">，将移除 {view.remove} 行，恢复 {view.restore} 行</span>
              </span>
              <span className="qj-undo-plan">{selected.has(key) ? "已选，撤销此处" : "未选，保留现状"}</span>
            </label>
            <UndoLines view={view} />
          </div>;
        })}
      </section>)}
      {preview && skipped.length > 0 && <p>以下文件没有可安全撤销的未暂存文本差异，已跳过<br />{skipped.join("、")}</p>}
    </Dialog>
  );
}
