import type { Context } from "@deepseek-ai/cordis";
import { useState } from "react";
import { Terminal, X } from "lucide-react";
import { errorMessage } from "@qianji/protocol";
import {
  callHostRpc, openPluginPage, openWorkspaceFile, sendChatPrompt, showToast, useComposerState, useFrontendService,
} from "@qianji/client";
import { compareFrames, debugDraft, parseFrames, traceKey, TRACE_LIMIT, type Frame } from "./locations.ts";
import "./style.css";

export const name = "debug-trace";
export const inject = ["slots", "sessionService", "composerService"];
interface Resolved { frames: Frame[]; skipped: number; truncated?: boolean }
type History = { before: Resolved; after?: Resolved };
type Cache = Map<string, History>;

function TracePanel({ cache, sessionFile, close }: { cache: Cache; sessionFile: string; close: () => void }) {
  const sessionId = sessionFile.slice(8);
  const service = useFrontendService("sessionService");
  const composer = useComposerState();
  const [history, setHistory] = useState(() => cache.get(sessionFile));
  const [log, setLog] = useState("");
  const [steps, setSteps] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [baseline, setBaseline] = useState(!history);
  const before = history?.before;
  const after = history?.after;
  const diff = before && after ? compareFrames(before.frames, after.frames) : undefined;
  const groups: [string, Frame[]][] = diff ? [
    ["再次出现", diff.repeated], ["新增位置", diff.newFrames], ["本次没看到", diff.missing],
  ] : before ? [["初次复现", before.frames]] : [];
  const selected = groups.flatMap(([, rows]) => rows).filter(row => checked.includes(traceKey(row)));
  const live = () => service?.getSnapshot().sessionFile === sessionFile;
  const resolve = (frames: Frame[]) => callHostRpc<Resolved>("debugTrace.resolve", { sessionId, frames });
  const parse = async () => {
    setBusy(true);
    setProblem("");
    try {
      const parsed = parseFrames(log);
      if (!parsed.frames.length) throw new Error("未识别到文件和行号。请粘贴包含源码位置的报错行。");
      const result = await resolve(parsed.frames);
      if (!live()) return;
      if (!result.frames.length) throw new Error("没有匹配当前项目的文件。请检查路径，项目外、链接和不存在的文件会跳过。");
      result.truncated = parsed.truncated;
      const next = baseline || !before ? { before: result } : { before, after: result };
      setHistory(next);
      cache.delete(sessionFile);
      if (cache.size >= 10) cache.delete(cache.keys().next().value ?? "");
      cache.set(sessionFile, next);
      setChecked([]);
      setBaseline(false);
      setLog("");
    } catch (error) { setProblem(errorMessage(error)); }
    finally { setBusy(false); }
  };
  const openFrame = async (frame: Frame) => {
    try {
      const current = await resolve([frame]);
      if (!live()) return;
      if (!current.frames.length) throw new Error("文件已经移动或不可用，请重新定位。");
      close();
      await openWorkspaceFile(frame.path, frame.line);
    } catch (error) { showToast(errorMessage(error), "warning"); }
  };
  const prefill = async () => {
    if (!live() || !selected.length) return;
    const draft = debugDraft(steps, selected);
    const existing = String(composer?.prefill ?? composer?.draft ?? "");
    if (!existing.includes(draft)) {
      await sendChatPrompt(existing ? existing + "\n\n" + draft : draft, { prefillOnly: true });
    }
    close();
    showToast("已准备只读排查草稿，请核对后发送。", "success");
  };
  return <>
    <p>日志在本机解析。只把识别出的位置交给本地服务核对，定位后清空原文。支持 JavaScript 调用栈、Python 回溯、TypeScript、Rust 等常见文件行号格式。</p>
    <label>{baseline ? "初次报错" : "复测日志"}
      <textarea rows={5} disabled={busy} maxLength={TRACE_LIMIT} value={log} onChange={e => setLog(e.target.value)}
        placeholder="例如 at load (src/main.ts:18:7)" />
    </label>
    <div className="trace-actions">
      <button className="trace-primary" disabled={!log.trim() || busy} onClick={() => void parse()}>
        {baseline ? "定位报错" : "对比复测"}
      </button>
      {history && <button disabled={busy} onClick={() => {
        cache.delete(sessionFile); setBaseline(true); setChecked([]); setHistory(undefined); setSteps(""); setLog(""); setProblem("");
      }}>清空本次记录</button>}
    </div>
    {problem && <p role="alert">{problem}</p>}
    {log.length === TRACE_LIMIT && <p role="alert">已达输入上限，后续内容可能被截断。</p>}
    {history && <>
      <p>按路径、行号和列号匹配。位置消失或移动不能证明修复成功。仅在本次运行中保留最近 10 个会话的位置。</p>
      {[before, after].map((item, i) => item && (item.skipped > 0 || item.truncated) && <p role="alert" key={i}>
        {i ? "复测" : "初次"}跳过 {item.skipped} 个不可用位置。{item.truncated && "仅检查前 60 个位置。"}
      </p>)}
      {groups.map(([title, rows]) => <article key={title}>
        <strong>{title} · {rows.length}</strong>
        {rows.map(frame => {
          const id = traceKey(frame);
          const label = id.replace(/:0$/, "");
          return <div className="trace-row" key={id}>
            <input type="checkbox" aria-label={"选入草稿 " + label} checked={checked.includes(id)}
              onChange={e => setChecked(e.target.checked ? [...checked, id] : checked.filter(key => key !== id))} />
            <button onClick={() => void openFrame(frame)}>{label}</button>
          </div>;
        })}
      </article>)}
      <label>复现步骤和预期结果（可选）
        <textarea maxLength={2000} value={steps} rows={3} onChange={e => setSteps(e.target.value)} />
      </label>
      <p>只将勾选的位置和你填写的步骤追加到输入框。不会自动发给模型或执行日志里的命令。</p>
      <button disabled={busy || !selected.length} className="trace-primary" onClick={() => void prefill()}>准备排查草稿</button>
    </>}
  </>;
}

export function apply(ctx: Context) {
  const cache: Cache = new Map();
  ctx.effect(() => () => cache.clear(), "debug-trace: clear locations");
  ctx.slots.register("hub.pages", {
    id: "debug-trace:page", key: name, meta: { label: "报错定位", icon: <Terminal size={16} /> },
    component: ({ sessionFile, cwd, onClose }) => <section aria-label="报错定位" className="trace-page">
      <main>
        <header><h2>报错定位</h2><button aria-label="返回会话" onClick={onClose}><X size={16} /></button></header>
        {sessionFile?.startsWith("harness:") ? <>
          <code>{cwd}</code>
          <TracePanel key={sessionFile} sessionFile={sessionFile} cache={cache} close={() => onClose?.()} />
        </> : <p>请先打开项目会话，或在新会话中发送一条消息。</p>}
      </main>
    </section>,
  });
  ctx.composerService.registerSlashInterceptor({
    id: "debug-trace:open", order: 17,
    onSlashCommand(command, args) {
      return command.toLowerCase() === "debug-trace" && !args.trim() && openPluginPage(name);
    },
  });
}
export default { name, inject, apply };
