import { useState, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { useBotRpcService, useFrontendService } from "@qianji/client";
import { Button, Dialog } from "@qianji/client-primitives";
import { errorMessage, type BotTaskHandoffPayload } from "@qianji/protocol";

interface Draft {
  text: string;
  requestId?: string;
}

export function returnKey(task: BotTaskHandoffPayload): string {
  return "qianji:return:v1:" + JSON.stringify([task.botId, task.mainSessionId, task.returnSessionId, task.id]);
}

function readDraft(key: string): Draft {
  try {
    const saved = window.sessionStorage.getItem(key);
    if (saved) {
      const { text, requestId } = JSON.parse(saved);
      if (typeof text === "string" && (requestId === undefined || typeof requestId === "string")) {
        return { text, ...(requestId ? { requestId } : {}) };
      }
    }
  } catch { /* A window without storage can still submit. */ }
  return { text: "" };
}

function writeDraft(key: string, draft: Draft | null): void {
  try {
    if (draft?.text) window.sessionStorage.setItem(key, JSON.stringify(draft));
    else window.sessionStorage.removeItem(key);
  } catch {
    try { window.sessionStorage.removeItem(key); } catch { /* storage unavailable */ }
  }
}

export function HandoffReturn({ ctx, task }: {
  readonly ctx: Context | undefined;
  readonly task: BotTaskHandoffPayload;
}): ReactElement {
  const navigation = useFrontendService("navigationService", ctx);
  const rpc = useBotRpcService(ctx);
  const key = returnKey(task);
  const [draft, setDraft] = useState(() => readDraft(key));
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  function update(next: Draft) {
    setDraft(next);
    writeDraft(key, next);
  }

  function finish(message: string) {
    writeDraft(key, null);
    // Do not dismiss a different task opened while a response was in flight.
    if (navigation?.getSnapshot().activeBotHandoff === task) navigation.finishBotHandoff(message);
  }

  async function submit() {
    const summary = draft.text.trim();
    if (pending || !summary) return;
    setPending(true);
    setError("");
    try {
      if (!rpc || !navigation) throw new Error("分身服务暂不可用");
      const requestId = draft.requestId ?? crypto.randomUUID();
      update({ text: draft.text, requestId });
      const result = await rpc.call("bot.handoff.complete", {
        ...(task.botId ? { botId: task.botId } : {}),
        ...(task.mainSessionId ? { mainSessionId: task.mainSessionId } : {}),
        ...(task.returnSessionId ? { returnSessionId: task.returnSessionId } : {}),
        requestId, handoffId: task.id, title: task.title, summary,
      }, { timeoutMs: 15_000 });
      if (result?.ok !== true) throw new Error("未收到保存确认");
      finish("已回传任务摘要 · " + task.title);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="qj-handoff-return-bar" data-testid="bot-handoff-return">
      <button type="button" className="qj-handoff-return-btn" onClick={() => setOpen(true)}>
        ← 完成并回传 Bot
      </button>
      <span className="qj-handoff-task-badge" title={task.summary}>来自 Bot · {task.title}</span>
      <Dialog open={open} onOpenChange={next => { if (!pending) setOpen(next); }}
        hideCloseButton={pending} title={task.returnSessionId ? "回传到原会话" : "回传到分身主聊天"} description={task.title}
        className="qj-return-dialog"
        footer={<>
          <Button variant="ghost" disabled={pending} onClick={() => finish(draft.requestId ? "已停止重试，请核对原会话" : "已返回分身，未发送摘要")}>
            {draft.requestId ? "放弃重试" : "仅返回，不发送"}
          </Button>
          <Button disabled={pending} onClick={() => setOpen(false)}>继续工作</Button>
          <Button variant="primary" disabled={pending || !draft.text.trim()} onClick={() => void submit()}>
            {pending ? "等待确认…" : draft.requestId ? "重试回传" : "确认回传"}
          </Button>
        </>}>
        <label className="qj-return-label">任务摘要
          <textarea autoFocus rows={5} value={draft.text} disabled={pending} readOnly={Boolean(draft.requestId)}
            placeholder="写下实际完成的工作、验证结果和待办事项"
            onChange={event => update({ text: event.target.value })} />
        </label>
        {!pending && (error || draft.requestId) && (
          <p role="alert" className="qj-return-error">
            尚未确认回传成功。{error && <span>{error}</span>}
            <span>可以重试同一份摘要，或返回分身核对记录。</span>
          </p>
        )}
      </Dialog>
    </div>
  );
}
