import type { Context } from "@deepseek-ai/cordis";
import { openWorkbenchTab, useSessionState } from "@qianji/client";
import { Copy, Lock, FileText } from "lucide-react";
import { useMemo, useState } from "react";
import { displayTime, renderDocument, speaker } from "./html.ts";
import { collectTranscript, lastCompleteReply, sameTranscript, selectTranscript, type Transcript } from "./transcript.ts";
import "./style.css";

export const name = "session-export";
export const inject = ["slots", "composerService", "menuService", "sessionService"];
const PAGE_SIZE = 12;

function htmlExportFileName(stamp: number) {
  return "qianji-session-" + new Date(stamp).toISOString().replace(/\D/g, "").slice(0, 14) + ".html";
}

interface SavePicker {
  showSaveFilePicker?: (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) =>
    Promise<{ createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }> }>;
}

// Only run downloads, file writes and clipboard writes directly from a matching user action.
function SaveActions({ document, disabled }: { document: Transcript; disabled: boolean }) {
  const [notice, setNotice] = useState("");
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState(false);
  const picker = typeof window === "undefined" ? undefined : window as SavePicker;


  async function saveAs() {
    if (!picker?.showSaveFilePicker) return;
    setBusy(true);
    setManual("");
    try {
      const stamp = Date.now();
      const handle = await picker.showSaveFilePicker({
        suggestedName: htmlExportFileName(stamp), types: [{ description: "HTML 网页", accept: { "text/html": [".html"] } }],
      });
      const writer = await handle.createWritable();
      await writer.write(renderDocument(document, stamp));
      await writer.close();
      setNotice("已保存，可离线打开或打印。");
    } catch (error) {
      setNotice(error instanceof Error && error.name === "AbortError" ? "已取消保存。" : "无法另存为，请尝试下载或复制源码。");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    const source = renderDocument(document, Date.now());
    setBusy(true);
    try {
      await navigator.clipboard.writeText(source);
      setManual("");
      setNotice("已复制 HTML 源码，粘贴到文本文件并以 .html 结尾保存。");
    } catch {
      setManual(source);
      setNotice("无法访问剪贴板。请手动复制下方源码，以 .html 结尾保存。");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <div className="se-actions">
      <button className="se-primary" disabled={disabled || busy} onClick={() => {
        try {
          const stamp = Date.now();
          const source = renderDocument(document, stamp);
          const url = URL.createObjectURL(new Blob([source], { type: "text/html;charset=utf-8" }));
          window.setTimeout(() => URL.revokeObjectURL(url), 60000);
          const anchor = window.document.createElement("a");
          anchor.download = htmlExportFileName(stamp);
          anchor.href = url;
          window.document.body.appendChild(anchor);
          try { anchor.click(); } finally { anchor.remove(); }
          setManual("");
          setNotice("已请求下载。若未收到文件，请复制源码。");
        } catch {
          setNotice("无法下载，请尝试复制源码。");
        }
      }}>下载 HTML</button>
      {picker?.showSaveFilePicker && <button disabled={disabled || busy} onClick={() => void saveAs()}>另存为…</button>}
      <button disabled={disabled || busy} onClick={() => void copy()}><Copy size={14} />复制源码</button>
    </div>
    {notice && !disabled && <p role="status">{notice}</p>}
    {manual && !disabled && <textarea readOnly rows={5} aria-label="HTML 源码" value={manual}
      onFocus={event => event.currentTarget.select()} />}
  </>;
}

export function Preview({ source, pending = false }: { source: Transcript; pending?: boolean }) {
  const [snapshot, setSnapshot] = useState(source);
  const [draft, setDraft] = useState(source);
  const [omitted, setOmitted] = useState<ReadonlySet<number>>(new Set());
  const [replyOnly, setReplyOnly] = useState(false);
  const [word, setWord] = useState("");
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState(0);
  const stale = !sameTranscript(snapshot, source);
  const rounds = useMemo(() => selectTranscript(draft, omitted, []), [draft, omitted]);
  const reply = useMemo(() => lastCompleteReply(rounds), [rounds]);
  const selected = replyOnly ? reply : rounds;
  const count = selected.turns.length;
  const pages = Math.ceil(draft.turns.length / PAGE_SIZE);
  const offset = PAGE_SIZE * page;

  function reset() {
    setSnapshot(source);
    setDraft(source);
    setReplyOnly(false);
    setOmitted(new Set());
    setWord("");
    setPage(0);
    setRevision(revision + 1);
  }
  function exclude(next: Set<number>) {
    setOmitted(next);
    setRevision(revision + 1);
  }
  const maskTarget = replyOnly ? reply : draft;
  const canHide = word.trim() !== "" && ((!replyOnly && draft.title.includes(word)) || maskTarget.turns.some(turn =>
    turn.passages.some(part => part.text.includes(word))));
  return <section aria-label="导出为独立 HTML" className="se-pane">
    <header>
      <div className="se-row">
        <h2>导出为独立 HTML</h2>
        <span>{replyOnly ? "仅 1 条回复" : "保留 " + count + " / " + draft.turns.length + " 轮"}</span>
      </div>
      {replyOnly ? <p role="status">只导出所选轮次中最后一条完整回复，不含提问和会话标题。回复可能引用内部信息，分享前请核对。</p>
        : <p>只在本机生成。仅保留提问和最终回复，省略推理、工具记录与附件。已遮盖常见密钥和个人信息，分享前请检查遗漏。</p>}
      {pending ? <p role="status">对话仍在更新，结束后可导出。</p>
        : stale ? <div className="se-row" role="alert">对话已变化。重新预览会重置选择，请再次检查隐藏范围。
          <button onClick={reset}>重新预览</button></div>
          : !draft.turns.length ? <p>当前会话还没有可导出的文字。</p>
            : <>
              <div className="se-actions">
                <button disabled={!reply.turns.length} onClick={() => {
                  setReplyOnly(!replyOnly);
                  setRevision(revision + 1);
                }}>{replyOnly ? "返回按轮选择" : "只导出最后一条回复"}</button>
                {!replyOnly && !reply.turns.length && <span>所选轮次没有完整回复</span>}
              </div>
              <div className="se-actions">
                <input aria-label="要隐藏的文字" placeholder="输入姓名、项目代号等" value={word} maxLength={500}
                  autoComplete="off" spellCheck={false} onChange={event => setWord(event.target.value)} />
                <button disabled={!canHide} onClick={() => {
                  setDraft(selectTranscript(draft, new Set(), [word]));
                  setWord("");
                  setRevision(revision + 1);
                }}><Lock size={14} />全文隐藏</button>
              </div>
              {!replyOnly && <div className="se-actions">
                <button disabled={!omitted.size} onClick={() => exclude(new Set())}>全部保留</button>
                <button disabled={!count} onClick={() => exclude(new Set(draft.turns.map(turn => turn.number)))}>全部排除</button>
                <button disabled={draft === snapshot && !omitted.size && !word} onClick={reset}>重置预览</button>
              </div>}
              {word && <p role="status">{canHide ? "先点击全文隐藏，或清空输入再导出。" : "没有完全匹配的文字，请检查或清空输入。"}</p>}
              <SaveActions key={revision} document={selected} disabled={!count || !!word} />
            </>}
    </header>
    {!pending && !stale && replyOnly && <div className="se-preview">
      <h3>{selected.title}</h3>
      <div className="se-text" dir="auto">{selected.turns[0]?.passages[0]?.text}</div>
    </div>}
    {!pending && !stale && !replyOnly && draft.turns.length > 0 && <div className="se-preview">
      <h3 dir="auto">{selected.title}</h3>
      {omitted.size > 0 && <p>已排除部分轮次，文件将用通用标题并重新编号。</p>}
      {pages > 1 && <nav className="se-row" aria-label="预览翻页">
        <button disabled={!page} onClick={() => setPage(page - 1)}>上一页</button>
        <span>{page + 1} / {pages}</span>
        <button disabled={page + 1 === pages} onClick={() => setPage(page + 1)}>下一页</button>
      </nav>}
      {draft.turns.slice(offset, offset + PAGE_SIZE).map(turn => {
        const removed = omitted.has(turn.number);
        const label = "第 " + turn.number + " 轮";
        return <article key={turn.number}>
          <div className="se-row">
            <strong>{label}{removed && " · 已排除"}</strong>
            <button aria-label={(removed ? "保留" : "排除") + label} onClick={() => {
              const next = new Set(omitted);
              if (removed) next.delete(turn.number);
              else next.add(turn.number);
              exclude(next);
            }}>{removed ? "重新保留" : "排除此轮"}</button>
          </div>
          {!removed && turn.passages.map(part => <div className="se-part" key={part.role}>
            <strong>{speaker(part)}</strong>
            <time>{displayTime(part.timestamp)}</time>
            <div className="se-text" dir="auto">{part.text}</div>
          </div>)}
        </article>;
      })}
    </div>}
  </section>;
}

function CurrentSession({ ctx, file }: { ctx: Context; file?: string | null }) {
  const session = useSessionState(ctx);
  const pending = session?.isStreaming === true || session?.isCompacting === true;
  const title = typeof session?.sessionName === "string" ? session.sessionName : "";
  const rows = pending ? undefined : session?.messages;
  const source = useMemo(() => collectTranscript(title, Array.isArray(rows) ? rows : []), [title, rows]);
  if (!session?.sessionFile || (file && file !== session.sessionFile)) {
    return <p className="se-pane">打开一段对话后即可预览并导出。</p>;
  }
  return <Preview key={String(session.sessionFile)} source={source} pending={pending} />;
}

export function apply(ctx: Context) {
  const open = () => { openWorkbenchTab(name); };
  ctx.slots.register("workbench.panes", {
    id: name, key: name, meta: { label: "导出 HTML", icon: <FileText size={13} /> },
    component: ({ sessionFile }) => <CurrentSession ctx={ctx} file={sessionFile} />,
  });
  for (const location of ["menubar.file", "thread.more"] as const) {
    ctx.menuService.register({
      id: name + ":" + location, location, label: "导出为独立 HTML", order: 41,
      when: ({ sessionFile }) => Boolean(sessionFile), onSelect: open,
    });
  }
  ctx.composerService.registerSlashInterceptor({
    id: name + ":slash", order: 26,
    onSlashCommand: (cmd, rawArgs) => {
      if (cmd.toLowerCase() !== "export" || !["", "html"].includes(rawArgs.trim().toLowerCase())) return false;
      open();
      return true;
    },
  });
}

export default { name, inject, apply };
