import { useMemo, useState } from "react";
import { BookmarkPlus, ChevronRight, Files } from "lucide-react";
import { showToast, useFrontendService, useSessionState, useWorkspaceState } from "@qianji/client";
import { Dialog } from "@qianji/client-primitives";
import type { ComposerSlotBaseProps, ConversationMessageActionSlotProps, SlotComponentProps, WorkbenchSlotBaseProps } from "@qianji/client-slots";
import { sameLocalPath } from "@qianji/protocol";
import { projectTasks, type ProjectTask } from "./recentProjectTask";
import { readResults, removeResult, saveResult, type SavedResult } from "./resultStorage";
import "./projectResults.css";

function report(error: unknown) {
  showToast(error instanceof Error ? error.message : "更新项目成果失败", "warning");
}

function SaveForm({ cwd, file, text, close }: { cwd: string; file: string; text: string; close: () => void }) {
  const sessions = useFrontendService("sessionService");
  const [title, setTitle] = useState(() => text.split("\n", 1)[0]?.replace(/^#+\s*/, "").slice(0, 60) ?? "");
  const [body, setBody] = useState(text);
  const [warning, setWarning] = useState("");
  function save() {
    const current = sessions?.getSnapshot();
    if (!current || current.sessionFile !== file || !sameLocalPath(current.cwd, cwd)) {
      setWarning("已切换对话，请回到原项目再保存");
      return;
    }
    try {
      const added = saveResult(cwd, {
        id: crypto.randomUUID(), file, title: title.trim(), text: body, savedAt: Date.now(),
      });
      close();
      showToast(added ? "已保存到当前项目首页的「项目成果」" : "这份成果已经保存", "info");
    } catch (error) {
      setWarning(error instanceof Error ? error.message : "保存失败，请先复制文字");
    }
  }
  return (
    <Dialog open containFocus title="保存为项目成果" className="qj-result-dialog"
      description="只保存下方文字。本机明文副本会保留到你手动移除，删除原对话不会清除副本。请勿保存隐私。"
      onOpenChange={value => { if (!value) close(); }}
      footer={<>
        <button type="button" className="secondary-button" onClick={close}>取消</button>
        <button type="button" className="primary-button" disabled={!title.trim() || !body.trim()} onClick={save}>保存到本机</button>
      </>}>
      <div className="qj-result-editor">
        <label>成果标题<input value={title} maxLength={120} onChange={e => setTitle(e.target.value)} /></label>
        <label>成果正文<textarea rows={7} value={body} onChange={e => setBody(e.target.value)} /></label>
        {warning && <div role="alert">{warning}</div>}
      </div>
    </Dialog>
  );
}

export function SaveResultAction({ cwd, sessionFile, message, contentText }: ConversationMessageActionSlotProps) {
  const [open, setOpen] = useState(false);
  const sessions = useFrontendService("sessionService");
  if (message.role !== "assistant" || message.isError || message.isAborted || message.isStreaming ||
      !cwd?.trim() || !sessionFile?.startsWith("harness:") || !contentText.trim()
      || sessions?.getSnapshot().sessionFile !== sessionFile) return null;
  return <>
    <button type="button" className="dshc-action" aria-label="保存为项目成果" title="保存为项目成果" onClick={() => setOpen(true)}>
      <BookmarkPlus size={15} strokeWidth={1.4} aria-hidden="true" />
    </button>
    {open && <SaveForm key={message.id} cwd={cwd} file={sessionFile} text={contentText} close={() => setOpen(false)} />}
  </>;
}

export function ComposerProjectResults(props: SlotComponentProps<ComposerSlotBaseProps, "session-maybe">) {
  return <ProjectResultsMenuAction {...props} inline />;
}

export function ProjectResultsMenuAction({ ctx, cwd = "", inline }: SlotComponentProps<WorkbenchSlotBaseProps, "session-maybe"> & { inline?: boolean }) {
  const session = useSessionState(ctx);
  const project = useWorkspaceState(ctx);
  const tasks = useMemo(() => projectTasks(session?.sessions ?? [], cwd), [session?.sessions, cwd]);
  if (!cwd.trim() || project?.projects.some(item => item.hidden && sameLocalPath(item.path, cwd))) return null;
  return <ProjectResults key={cwd} cwd={cwd} tasks={tasks} menu={!inline} />;
}

export function ProjectResults({ cwd, tasks, menu }: { cwd: string; tasks: readonly ProjectTask[]; menu?: boolean }) {
  const [rows, setRows] = useState<SavedResult[] | null>(null);
  const navigation = useFrontendService("navigationService");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<SavedResult>();
  const [deleting, setDeleting] = useState(false);
  const [limit, setLimit] = useState(12);
  const source = selected && tasks.find(t => t.file === selected.file && sameLocalPath(cwd, t.cwd));

  function open() {
    try {
      setRows(readResults(cwd));
      setSelected(undefined);
      setDeleting(false);
      setQuery("");
      setLimit(12);
    } catch (error) { report(error); }
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      showToast("已复制成果正文", "info");
    } catch { showToast("复制失败，请选中正文手动复制", "warning"); }
  }
  function remove(id: string) {
    try {
      setRows(removeResult(cwd, id));
      setSelected(undefined);
      setDeleting(false);
      showToast("已移除这份副本，原对话未改动", "info");
    } catch (error) { report(error); }
  }
  const needle = query.trim().toLowerCase();
  const matches = (rows ?? []).filter(r => !needle || r.title.toLowerCase().includes(needle) || r.text.toLowerCase().includes(needle));
  return <>
    <button type="button" className={menu ? undefined : "qj-home-action"} onClick={open}><Files size={15} aria-hidden="true" />项目成果{!menu && <ChevronRight size={12} aria-hidden="true" />}</button>
    {rows && <Dialog open containFocus className="qj-result-dialog" title="项目成果"
      description={cwd} onOpenChange={next => { if (!next) setRows(null); }}>
      {selected ? <>
        <div className="qj-result-controls">
          <button type="button" className="secondary-button" onClick={() => { setSelected(undefined); setDeleting(false); }}>返回列表</button>
          {source && <button type="button" className="secondary-button" onClick={() => {
            setRows(null);
            navigation?.navigate({ kind: "session", cwd: source.cwd, file: source.file });
          }}>打开原对话</button>}
          <button type="button" className="primary-button" onClick={() => void copy(selected.text)}>复制正文</button>
        </div>
        <h3 className="qj-result-title">{selected.title}</h3>
        <pre className="qj-result-text">{selected.text}</pre>
        <div className="qj-result-controls">
          {deleting ? <>
            <span>只移除本机副本，保留原对话。</span>
            <button type="button" className="secondary-button" onClick={() => setDeleting(false)}>取消</button>
            <button type="button" className="secondary-button" onClick={() => remove(selected.id)}>确认移除</button>
          </> : <button type="button" className="secondary-button" onClick={() => setDeleting(true)}>移除副本</button>}
        </div>
      </> : <div className="qj-result-editor">
        <input type="search" aria-label="查找项目成果" placeholder="搜索标题或正文" value={query}
          onChange={e => { setQuery(e.target.value); setLimit(12); }} />
        <div className="qj-result-list">
          {!matches.length && <p>{rows.length ? "没有匹配的成果，试试更短的关键词。" : "还没有保存的成果。在助理回复下方点「保存为项目成果」，即可在这里查看。"}</p>}
          {matches.slice(0, limit).map(row => (
            <button type="button" key={row.id} onClick={() => setSelected(row)}>
              <span>{row.title}</span><time>{new Date(row.savedAt).toLocaleDateString()}</time>
            </button>
          ))}
          {matches.length > limit && <button type="button" onClick={() => setLimit(limit + 12)}>显示更多成果</button>}
        </div>
      </div>}
    </Dialog>}
  </>;
}
