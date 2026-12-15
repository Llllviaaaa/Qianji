import type { Context } from "@deepseek-ai/cordis";
import { useEffect, useRef, useState } from "react";
import { openPluginPage } from "@qianji/client";
import { ArrowLeft, ArrowRight, BookOpen, FileText, Search, Trash2, X } from "lucide-react";
import { FILE_LIMIT_MB, handoverText, ImportIssue, previewTranscript, type Preview, type TranscriptLine } from "./parser.ts";
import { addArchive, DUPLICATE, fetchArchive, removeArchive, searchLibrary, type Archive, type Match } from "./library.ts";
import "./style.css";

export const name = "session-import";
export const inject = ["slots", "composerService"];
const PAGE_SIZE = 30;
const failureNote = (error: unknown) => error instanceof ImportIssue ? error.message : "无法处理本地记录，请检查应用存储权限和剩余空间。";

interface OpenEntry { archive: Archive; index: number }

function Library({ query, setQuery, open, busy }: {
  query: string; setQuery: (query: string) => void; open: (match: Match) => void; busy: boolean;
}) {
  const [listing, setListing] = useState<{ query: string; matches?: Match[]; error?: string }>();
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void searchLibrary(query).then(matches => {
        if (active) setListing({ query, matches });
      }).catch(error => {
        if (active) setListing({ query, error: failureNote(error) });
      });
    }, query ? 180 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query]);
  const matches = listing?.query === query ? listing.matches : undefined;
  return <>
    <label className="si-search"><Search size={16} />
      <input aria-label="搜索导入记录" type="search" value={query} placeholder="搜索来源或对话全文"
        maxLength={200} onChange={event => setQuery(event.target.value)} />
    </label>
    {listing?.query === query && listing.error
      ? <p role="alert">{listing.error}</p>
      : !matches ? <p role="status">正在查找…</p> : !matches.length
        ? <div className="si-empty">
          {query.trim() ? <p>没有匹配的记录</p> : <>
            <BookOpen size={28} />
            <h3>还没有导入记录</h3>
            <p>选择一份 Claude Code、Codex 或 Pi / OMP 的 JSONL 文件，核对脱敏预览后再保存。</p>
          </>}
        </div>
        : matches.map(match => (
          <button className="si-match" key={match.id} onClick={() => open(match)} disabled={busy}>
            <span className="si-meta">{match.source} · {match.count} 条 · {new Date(match.saved).toLocaleString()} 保存</span>
            <strong>{match.title}</strong>
            {match.excerpt && <span>{match.excerpt}</span>}
          </button>
        ))}
  </>;
}

export function TranscriptList({ messages, index = 0, omit }: {
  messages: TranscriptLine[]; index?: number; omit?: (index: number) => void;
}) {
  const [page, setPage] = useState(Math.floor(index / PAGE_SIZE));
  const pages = Math.ceil(messages.length / PAGE_SIZE);
  const current = Math.min(page, pages - 1);
  const offset = current * PAGE_SIZE;
  return <>
    {pages > 1 && <nav aria-label="记录翻页" className="si-row">
      <button disabled={!current} onClick={() => setPage(current - 1)}><ArrowLeft size={14} />上一页</button>
      <span>{current + 1} / {pages}</span>
      <button disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>下一页<ArrowRight size={14} /></button>
    </nav>}
    {messages.slice(offset, offset + PAGE_SIZE).map((item, i) => (
      <article key={offset + i}>
        <div className="si-row">
          <strong>{offset + i + 1} · {item.role === "user" ? "用户" : "助手"}</strong>
          {omit && <button className="si-quiet" disabled={messages.length < 2}
            onClick={() => omit(offset + i)}>排除此条</button>}
        </div>
        <div className="si-text" dir="auto">{item.text}</div>
      </article>
    ))}
  </>;
}

function Review({ preview, save, busy }: {
  preview: Preview; save: (messages: TranscriptLine[]) => void; busy: boolean;
}) {
  const [messages, setMessages] = useState(preview.messages);
  const [word, setWord] = useState("");
  const canMask = word.trim() && messages.some(item => item.text.includes(word));
  return <>
    <div className="si-row">
      <h3>脱敏预览</h3>
      <span>{preview.source} · 保留 {messages.length} / {preview.messages.length} 条</span>
      <button className="si-primary" disabled={busy} onClick={() => save(messages)}>确认保存</button>
    </div>
    <p>自动处理了 {preview.masked} 条可能含有密钥或个人信息的文本。请逐条检查遗漏，可排除整条消息或手动隐藏文字。</p>
    {preview.unreadable > 0 && <p role="alert">已跳过 {preview.unreadable} 行损坏或过长的记录，内容可能不完整。</p>}
    <fieldset className="si-row" disabled={busy}>
      <input type="text" aria-label="需要隐藏的文字" placeholder="输入要从全文隐藏的文字" autoComplete="off"
        value={word} maxLength={400} onChange={event => setWord(event.target.value)} />
      <button disabled={!canMask} onClick={() => {
        setMessages(messages.map(item => ({ ...item, text: item.text.replaceAll(word, "＊") })));
        setWord("");
      }}>全部隐藏</button>
    </fieldset>
    <TranscriptList messages={messages} omit={busy ? undefined : index => setMessages(messages.filter((_, i) => i !== index))} />
  </>;
}

function Detail({ entry, remove, busy }: {
  entry: OpenEntry; remove: () => void; busy: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copying" | "copied" | "manual">("idle");
  const { archive, index } = entry;
  // Some WebViews cancel <a download> without a native download handler. Never copy automatically.
  const copyHandover = async () => {
    setCopyState("copying");
    try {
      await navigator.clipboard.writeText(handoverText(archive));
      setCopyState("copied");
    } catch {
      setCopyState("manual");
    }
  };
  return <>
    <div className="si-row">
      <h3>{archive.source} · {archive.messages.length} 条</h3>
      <a download={`qianji-handover-${archive.id.slice(0, 10)}.txt`} href="#" onClick={event => {
        const blob = new Blob([handoverText(archive)], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        event.currentTarget.href = url;
        window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }}><FileText size={15} />导出交接记录</a>
      <button disabled={busy || copyState === "copying"} onClick={() => void copyHandover()}>复制交接文本</button>
      <button disabled={busy} onClick={() => setConfirming(true)}><Trash2 size={15} />删除</button>
    </div>
    {copyState === "copied" && <p role="status">已复制交接文本。</p>}
    {copyState === "manual" && <>
      <p role="status">无法写入剪贴板，请手动复制下方交接文本。</p>
      <textarea className="si-handover" aria-label="交接文本" readOnly spellCheck={false} autoFocus
        onFocus={event => event.currentTarget.select()} value={handoverText(archive)} rows={8} />
    </>}
    {confirming && <div className="si-row si-confirm" role="group" aria-label="确认删除记录">
      <span>仅删除本机导入记录，原文件和已导出的文本都会保留。</span>
      <button disabled={busy} onClick={() => setConfirming(false)}>取消</button>
      <button disabled={busy} onClick={remove}>确认删除</button>
    </div>}
    <TranscriptList messages={archive.messages} index={index} />
  </>;
}

function ImportPage({ onClose }: { onClose?: () => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [entry, setEntry] = useState<OpenEntry>();
  const run = async (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await operation(); }
    catch (problem) { setError(failureNote(problem)); }
    finally { setBusy(false); }
  };
  const back = () => { setEntry(undefined); setPreview(undefined); setError(""); };
  return (
    <section className="si-page" aria-label="会话导入">
      <main>
        <header className="si-row">
          <h2>会话导入</h2>
          {entry || preview
            ? <button disabled={busy} onClick={back}><ArrowLeft size={15} />{preview ? "取消预览" : "返回列表"}</button>
            : <button className="si-primary" disabled={busy} onClick={() => picker.current?.click()}>
              <FileText size={16} />选择 JSONL 文件
            </button>}
          <input ref={picker} type="file" hidden accept=".jsonl" disabled={busy || !!entry || !!preview}
            onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (!file) return;
              void run(async () => {
                const next = await previewTranscript(file);
                if (await fetchArchive(next.id)) throw new ImportIssue(DUPLICATE);
                setPreview(next);
              });
            }} />
          {onClose && <button aria-label="返回会话" title="返回会话" className="si-quiet" onClick={onClose}><X size={17} /></button>}
        </header>
        <p>仅在本机处理，保存为本机明文。只保留用户和助手的对话文本，不运行工具或调用模型。</p>
        {!entry && !preview && <p>支持 Claude Code、Codex、Pi / OMP 的 UTF-8 JSONL 文件，每份最多 {FILE_LIMIT_MB} MB。</p>}
        {busy && <p role="status">正在处理本地记录…</p>}
        {error && <p role="alert">{error}</p>}
        {preview ? <Review preview={preview} busy={busy} save={messages => void run(async () => {
          const archive = await addArchive({ ...preview, messages });
          setPreview(undefined);
          setQuery("");
          setEntry({ archive, index: 0 });
        })} /> : entry ? <Detail entry={entry} busy={busy} remove={() => void run(async () => {
          await removeArchive(entry.archive.id);
          back();
        })} /> : <Library query={query} setQuery={setQuery} busy={busy} open={match => void run(async () => {
          const archive = await fetchArchive(match.id);
          if (!archive) throw new ImportIssue("这条记录已删除，请重新打开列表。");
          setEntry({ archive, index: match.index });
        })} />}
      </main>
    </section>
  );
}

export function apply(ctx: Context) {
  ctx.slots.register("hub.pages", {
    id: "session-import:page", key: name,
    component: ({ onClose }) => <ImportPage onClose={onClose} />,
  });
  ctx.composerService.registerSlashInterceptor({
    id: "session-import:open", order: 18,
    onSlashCommand(command, args) {
      return command.toLowerCase() === "import-session" && !args.trim() && openPluginPage(name);
    },
  });
}
export default { name, inject, apply };
