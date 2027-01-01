import type { Context } from "@deepseek-ai/cordis";
import { errorMessage } from "@qianji/protocol";
import { useState } from "react";
import { X } from "lucide-react";
import { callHostRpc, openPluginPage, useFrontendService, useHostRpcQuery, useNavigationState } from "@qianji/client";
import { SessionArea, SlotHost } from "@qianji/client-slots";
import { costOf, flowPath, nextStage, pathLabels, stages, type Listing, type Flow } from "./shared.ts";
import { TemplateEditor } from "./TemplateEditor.tsx";
import "./style.css";

export const name = "workflow-runner";
export const inject = ["slots", "composerService", "navigationService"];
const outcomes = { running: "正在执行", failed: "未通过", cancelled: "已停止", interrupted: "中断", passed: "通过" };

function Report({ flow }: { flow: Flow }) {
  const cost = costOf(flow);
  return (
    <div>
      <h3>{flow.goal}</h3>
      <p>{flow.sourceName && "基于「" + flow.sourceName + "」 · "}{pathLabels[flowPath(flow)]}</p>
      <p>验收标准 · {flow.criteria}</p>
      <p>估算费用 {cost === null ? "未知" : "$" + cost.toFixed(5)}{flow.budget !== null && ` / $${flow.budget}`}</p>
      {flow.attempts.map((item, index) => (
        <article key={item.callId}>
          <strong>{index + 1} · {stages[item.stage]} · {outcomes[item.status]}</strong>
          {flow.focus?.[item.stage] && <p>关注点 · {flow.focus[item.stage]}</p>}
          <p>{item.note}</p>
          <details>
            <summary>执行记录 · {item.turns} 轮 · {item.tools.length} 次工具成功</summary>
            <p>{item.tools.join(" → ") || "暂无已完成工具"}</p>
            <code>子会话 {item.child ?? "未创建"}</code>
          </details>
        </article>
      ))}
    </div>
  );
}

function Runner({ sessionId, cwd }: { sessionId: string; cwd?: string }) {
  const request = useNavigationState()?.extensionRequest;
  const navigation = useFrontendService("navigationService");
  const onAnswer = (id: string, response: unknown) => {
    if (typeof response === "object" && response !== null) {
      void navigation?.answerExtension(response as { value?: string; confirmed?: boolean; cancelled?: true }, id);
    }
  };
  const { data, error, refetch } = useHostRpcQuery<Listing>("workflow.get", { sessionId }, { refreshIntervalMs: 2500 });
  const [draft, setDraft] = useState<"reuse" | "blank" | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const flow = data?.flow;
  const editing = !flow || draft !== null;
  const stage = flow && !editing ? nextStage(flow) : undefined;
  const last = flow?.attempts.at(-1);
  const running = last?.status === "running";
  const retry = !editing && last?.stage === stage;
  const send = async (action: "run" | "cancel") => {
    setBusy(true);
    setProblem("");
    try {
      await callHostRpc("workflow." + action, {
        sessionId, revision: flow?.revision ?? null, stage, confirmChange: stage === "change",
      });
      setDraft(null);
    } catch (err) {
      setProblem(errorMessage(err));
    } finally {
      await refetch();
      setBusy(false);
    }
  };

  return (
    <>
      {!data && !error && <p>正在读取会话记录…</p>}
      {data && editing && !running && <TemplateEditor
        sessionId={sessionId} flow={flow} reuse={draft === "reuse"} unavailable={!!error || !!data.problem}
        onClose={() => setDraft(null)} onStarted={async () => { await refetch(); setDraft(null); }}
      />}
      {flow && (!editing || running) && <Report flow={flow} />}
      {!running && !editing && !stage && <p>流程已完成，检查结果仅供参考。不会自动提交或合并。</p>}
      {!running && stage === "change" && <p role="alert">确认后子代理可直接修改当前工作区文件。请先核对审查结论和已有改动。</p>}
      {(error || data?.problem || problem) && <p role="alert">{error || data?.problem || problem}</p>}
      {!error && data?.missingFeature && (
        <button type="button" onClick={() => navigation?.openSettings("plugin:feature:active:" + data.missingFeature)}>
          查看子智能体设置
        </button>
      )}
      {!!request && (
        <SessionArea sessionId={sessionId}>
          <SlotHost slotKey="conversation.approvalDialog" scope="session" kind="chain"
            props={{ cwd, sessionFile: "harness:" + sessionId, request, onAnswer }} />
        </SessionArea>
      )}
      {(!editing || running) && <footer>
        {running && <button disabled={busy} onClick={() => void send("cancel")}>停止本步</button>}
        {!running && data && stage && (
          <button className="flow-primary" onClick={() => void send("run")}
            disabled={busy || !!error || !!data.problem}>
            {stage === "change" ? retry ? "确认重试修改" : "确认修改工作区" : (retry ? "只重试" : "开始") + stages[stage]}
          </button>
        )}
        {flow && !running && !editing && <>
          <button disabled={busy} onClick={() => { setProblem(""); setDraft("reuse"); }}>用相同输入新建</button>
          <button disabled={busy} onClick={() => { setProblem(""); setDraft("blank"); }}>项目模板与新流程</button>
        </>}
      </footer>}
    </>
  );
}

export function apply(ctx: Context) {
  ctx.slots.register("hub.pages", {
    id: "workflow-runner:page", key: name,
    component: ({ sessionFile, cwd, onClose }) => (
      <section className="flow-page" aria-label="开发工作流">
        <main>
          <header><h2>开发工作流</h2><button aria-label="返回会话" onClick={onClose}><X size={16} /></button></header>
          <p>每一步使用独立的子会话。复核只读取文件，不执行测试命令。每步完成后由你决定是否继续。</p>
          {sessionFile?.startsWith("harness:")
            ? <><code>{cwd}</code><Runner key={sessionFile} sessionId={sessionFile.slice(8)} cwd={cwd} /></>
            : <p>请先打开要处理的项目会话，或在新会话中发送一条消息。</p>}
        </main>
      </section>
    ),
  });
  ctx.composerService.registerSlashInterceptor({
    id: "workflow-runner:open", order: 15,
    onSlashCommand(command, args) {
      return command.toLowerCase() === "workflow" && !args.trim() && openPluginPage(name);
    },
  });
}
export default { name, inject, apply };
