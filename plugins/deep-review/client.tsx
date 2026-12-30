import type { Context } from "@deepseek-ai/cordis";
import { errorMessage } from "@qianji/protocol";
import { useState } from "react";
import { X } from "lucide-react";
import { callHostRpc, openPluginPage, useFrontendService, useHostRpcQuery, useNavigationState } from "@qianji/client";
import { SessionArea, SlotHost } from "@qianji/client-slots";
import { busy, scopes, states, verdicts, type Preview, type Review, type State } from "./shared.ts";
import "./style.css";

export const name = "deep-review";
export const inject = ["slots", "composerService", "navigationService"];

function Coverage({ preview }: { preview: Preview }) {
  return <div>
    <strong>{scopes[preview.mode]} · {preview.count} 个文件</strong> · {preview.lines} 行可核对
    <details>
      <summary>查看文件清单 · 差异指纹 {preview.key.slice(0, 10)}</summary>
      {preview.files.map(file => <code key={file}>{file}</code>)}
      {preview.count > preview.files.length && <p>仅列出前 {preview.files.length} 个文件。</p>}
    </details>
    {preview.skipped > 0 && <details open role="alert">
      <summary>{preview.skipped} 项未完整覆盖，建议缩小范围</summary>
      {preview.omitted.map((file, i) => <code key={i}>{file}</code>)}
      {preview.skipped > preview.omitted.length && <p>仅列出前 {preview.omitted.length} 项。</p>}
    </details>}
  </div>;
}

function Results({ item }: { item: Review }) {
  const supported = item.issues.filter(issue => issue.verdict === "confirmed").length;
  return <article>
    <header><h3>{states[item.status]}</h3><time>{new Date(item.at).toLocaleString()}</time></header>
    <Coverage preview={item.preview} />
    {item.status === "stale" && <p role="alert">差异在审查中发生变化，结论已失效。请重新预览。</p>}
    {item.warnings.map((message, i) => <p role="alert" key={i}>{message}</p>)}
    {item.status === "done" && !item.issues.length && <p>两路审查均未提出问题。仍需运行测试。</p>}
    {item.issues.length > 0 && <h4>{item.issues.length} 条发现 · {supported} 条得到复核支持</h4>}
    {item.issues.map((issue, i) => <section key={i}>
      <strong data-verdict={issue.verdict}>{verdicts[issue.verdict]}</strong> · {issue.file} 第 {issue.line} 行（{issue.side === "old" ? "删除" : "新增"}）
      <code>{({ staged: "已暂存", unstaged: "未暂存", untracked: "未跟踪" })[issue.channel]}</code>
      <pre>{issue.quote}</pre>
      {issue.reports.map(report => <p key={report.by}>{report.by} · {report.reason}</p>)}
      {issue.evidence && <p>复核记录 · {issue.evidence}</p>}
    </section>)}
    <details>
      <summary>子会话记录 · {item.children.length} 个</summary>
      {item.children.map(child => <p key={child.id}>{child.label} · {child.turns} 轮 · {child.reads} 次读取匹配<code>{child.id}</code></p>)}
    </details>
  </article>;
}

function ReviewPanel({ sessionId, cwd }: { sessionId: string; cwd?: string }) {
  const navigation = useFrontendService("navigationService");
  const request = useNavigationState()?.extensionRequest;
  const { data, error, refetch } = useHostRpcQuery<State>("deepReview.get", { sessionId }, { refreshIntervalMs: 1800 });
  const [mode, setMode] = useState("staged");
  const [filePath, setFile] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [problem, setProblem] = useState("");
  const [pending, setPending] = useState(false);
  const last = data?.last;
  const running = busy(last);
  const send = async (action: "preview" | "start" | "cancel") => {
    setPending(true);
    setProblem("");
    try {
      if (action === "preview") setPreview(await callHostRpc<Preview>("deepReview.preview", { sessionId, mode, filePath }));
      else {
        await callHostRpc("deepReview." + action, {
          sessionId, mode, filePath, key: preview?.key, previous: last?.id ?? null, id: last?.id,
        });
        setPreview(undefined);
      }
    } catch (err) {
      setPreview(undefined);
      setProblem(errorMessage(err));
    } finally {
      await refetch();
      setPending(false);
    }
  };
  return <>
    <code>{cwd}</code>
    <p>两名子代理分别查回归和边界问题。有发现时，第三名独立核对。每名最多 5 轮，只能读取所选 Git 差异。静态审查不会运行测试。</p>
    {!running && <div>
      <div className="dr-form">
        <select aria-label="审查范围" value={mode} disabled={pending} onChange={e => { setMode(e.target.value); setPreview(undefined); }}>
          {Object.entries(scopes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <input aria-label="仅审某个文件" value={filePath} disabled={pending} placeholder="可选，填仓库相对路径"
          onChange={e => { setFile(e.target.value); setPreview(undefined); }} />
        <button disabled={pending || !data || !!data.problem || !!error} onClick={() => void send("preview")}>预览范围</button>
      </div>
      {preview && <>
        <Coverage preview={preview} />
        {preview.lines ? <>
          <p>启动后会把上述范围内的差异发送到配置的模型，可能产生费用。请确认文件中没有敏感信息。</p>
          <button className="dr-start" disabled={pending || !!data?.problem || !!error} onClick={() => void send("start")}>开始只读审查</button>
        </> : <p>没有可核对的文本变动行。</p>}
      </>}
    </div>}
    {running && <button disabled={pending} onClick={() => void send("cancel")}>停止审查</button>}
    {(error || data?.problem || problem) && <p role="alert">{error || data?.problem || problem}</p>}
    {!error && data?.missingFeature && (
      <button type="button" onClick={() => navigation?.openSettings("plugin:feature:active:" + data.missingFeature)}>
        {data.missingFeature === "code-review" ? "查看代码审查设置" : "查看子智能体设置"}
      </button>
    )}
    {preview && last && preview.key !== last.preview.key && <p role="alert">下方是上一次的记录，与当前预览不同。</p>}
    {last && <Results item={last} />}
    {request && <SessionArea sessionId={sessionId}>
      <SlotHost slotKey="conversation.approvalDialog" scope="session" kind="chain" props={{
        cwd, sessionFile: "harness:" + sessionId, request,
        onAnswer: (id: string, response: unknown) => {
          if (typeof response === "object" && response !== null) void navigation?.answerExtension(response, id);
        },
      }} />
    </SessionArea>}
  </>;
}

export function apply(ctx: Context) {
  ctx.slots.register("hub.pages", {
    id: "deep-review:page", key: name,
    component: ({ sessionFile, cwd, onClose }) => <section aria-label="深度审查" className="dr-page">
      <main>
        <header><h2>深度审查</h2><button aria-label="返回会话" onClick={onClose}><X size={16} /></button></header>
        {sessionFile?.startsWith("harness:")
          ? <ReviewPanel key={sessionFile} sessionId={sessionFile.slice(8)} cwd={cwd} />
          : <p>请先打开项目会话，或在新会话中发送一条消息。</p>}
      </main>
    </section>,
  });
  ctx.composerService.registerSlashInterceptor({
    id: "deep-review:open", order: 16,
    onSlashCommand(command, args) {
      return command.toLowerCase() === "deep-review" && !args.trim() && openPluginPage(name);
    },
  });
}
export default { name, inject, apply };
