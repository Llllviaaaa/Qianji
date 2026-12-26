import type { Context } from "@deepseek-ai/cordis";
import type { Session } from "@qianji/session";
import { ErrorCode, isRecord } from "@qianji/protocol";
import "@qianji/agent";
import { RpcError } from "@qianji/rpc";
import "@qianji/tools";
import { createTicket, directoryIdentity, Journal, modelIdentity } from "./journal.ts";
import { describeRun, READ_TOOLS, recoveryPrompt, type Ticket } from "./model.ts";
import type { RecoveryItem } from "./shared.ts";

export const name = "task-recovery";
export const inject = ["hostInfo", "sessions", "agents", "tools", "rpc"];

type Config = { autoResumeReadOnly?: boolean };
const DAY = 86_400_000;
const STALE = "任务已改变或正在运行，请刷新后重试。";

function canAutoResume(item: RecoveryItem, ticket: Ticket, session: Session): boolean {
  if (!ticket.allowAuto || item.blocked || item.failed || item.unknown || item.writesPossible) return false;
  if (item.outcome !== "interrupted" || ticket.started < Date.now() - DAY || !ticket.model) return false;
  if (modelIdentity(session) !== ticket.model) return false;
  // No automated reply to goal-round reminders, pending questions, follow-ups, or terminal responses.
  const tail = session.events.filter((event) => event.seq >= ticket.startSeq);
  const first = tail[0];
  if (first?.type !== "user" || !first.data.content.some((b) => b.type === "text" && !b.meta)) return false;
  if (tail.slice(1).some((e) => e.type === "user" || e.type === "rewind" || e.type === "model" ||
    (e.type === "assistant" && e.data.stop !== "tool-use"))) return false;
  return tail.at(-1)?.type === "tool-result" && item.completed > 0;
}

export function apply(ctx: Context, config: Config = {}): void {
  const { dataDir } = (ctx as unknown as { hostInfo: { dataDir: string } }).hostInfo;
  const journal = new Journal(dataDir);
  const automatic = config.autoResumeReadOnly === true;
  const resuming = new Set<string>();
  let disposed = false;
  let storageProblem = false;
  const safeTool = (key: string): boolean =>
    READ_TOOLS.some((name) => name === key) && ctx.tools.get(key)?.readOnly === true;
  const tryWrite = (fn: () => void) => {
    try { fn(); } catch { storageProblem = true; }
  };

  // Delta start/end surround the entire run, including steering and any queued turns.
  ctx.on("session/delta", (session, _seq, event) => {
    if (session.header.parent || session.header.side) return;
    if (event.type === "agent-start") {
      // A recovery prompt continues the original ticket. Replacing it would
      // lose the original tool history if the read-only attempt also failed.
      if (resuming.has(session.id)) return;
      tryWrite(() => {
        const ticket = createTicket(session, automatic);
        if (ticket) journal.save(ticket);
      });
    } else if (event.type === "agent-end") {
      tryWrite(() => {
        const outcome = "outcome" in event ? event.outcome : undefined;
        if (outcome === "error" || outcome === "max-turns") {
          const old = journal.read(session.id);
          if (old) journal.save({ ...old, allowAuto: false, outcome });
        } else {
          journal.remove(session.id);
        }
      });
    }
  });
  ctx.on("session/deleted", (id) => tryWrite(() => journal.remove(id)));

  function describe(session: Session, ticket: Ticket): RecoveryItem | null {
    if (ctx.agents.status(session.id).running) return null;
    const item = describeRun(session, ticket, safeTool);
    if (!item) return null;
    if (!ticket.folder || ticket.folder !== directoryIdentity(session.header.cwd)) {
      item.blocked = "工作目录已移动、替换或不可用，请先检查原会话。";
    } else if (!ctx.agents.promptReadOnly) {
      item.blocked = "当前执行引擎不支持只读接续。";
    } else if (!modelIdentity(session)) {
      item.blocked = "请先在原会话中选择模型。";
    } else {
      const reason = ctx.agents.readOnlyBlockReason?.(session);
      if (reason) item.blocked = reason;
    }
    return item;
  }

  async function lookup(id: string) {
    const ticket = journal.read(id);
    if (!ticket || disposed || ctx.agents.status(id).running) return;
    const session = await ctx.sessions.get(id);
    if (disposed || !session || journal.read(id)?.runId !== ticket.runId) return;
    const item = describe(session, ticket);
    if (item) return { item, session, ticket };
  }

  function resume(session: Session, item: RecoveryItem, ticket: Ticket) {
    if (disposed || !ctx.agents.promptReadOnly || item.blocked || ctx.agents.status(session.id).running ||
        session.lastSeq !== item.version || journal.read(session.id)?.runId !== item.runId) throw new RpcError(ErrorCode.InvalidParams, STALE);
    // Claim before contacting the model. Another restart cannot automatically replay this attempt.
    journal.save({ ...ticket, allowAuto: false });
    resuming.add(session.id);
    try {
      const event = ctx.agents.promptReadOnly(session, [{ type: "text", text: recoveryPrompt(item), meta: true }], READ_TOOLS);
      return { seq: event.seq };
    } finally {
      resuming.delete(session.id);
    }
  }

  ctx.effect(() => ctx.rpc.method("taskRecovery.list", async () => {
    const items: RecoveryItem[] = [];
    let invalid = 0;
    for (const id of journal.listIds()) {
      try {
        const record = await lookup(id);
        if (record) items.push(record.item);
      } catch { invalid++; }
    }
    return { items: items.sort((a, b) => b.started - a.started), invalid, automatic, storageProblem };
  }), "task-recovery: list");

  for (const action of ["dismiss", "resume"] as const) {
    ctx.effect(() => ctx.rpc.method(`taskRecovery.${action}`, async (params) => {
      if (!isRecord(params) || typeof params.sessionId !== "string") throw new RpcError(ErrorCode.InvalidParams, "缺少会话编号");
      const record = await lookup(params.sessionId);
      if (!record || disposed) throw new RpcError(ErrorCode.InvalidParams, STALE);
      const { item, session, ticket } = record;
      if (params.runId !== item.runId || params.version !== item.version || session.lastSeq !== item.version ||
        journal.read(session.id)?.runId !== ticket.runId || ctx.agents.status(session.id).running) throw new RpcError(ErrorCode.InvalidParams, STALE);
      if (action === "dismiss") {
        journal.remove(session.id);
        return { dismissed: true };
      }
      if ((item.unknown || item.writesPossible) && params.reviewed !== true) {
        throw new RpcError(ErrorCode.InvalidParams, "请先核对可能已经执行的操作。");
      }
      return resume(session, item, ticket);
    }), "task-recovery: " + action);
  }

  async function restart() {
    // Plugin hot reload or enabling the option in a live process must not start work.
    const boot = Date.now() - process.uptime() * 1000;
    for (const id of journal.listIds()) {
      if (disposed) return;
      try {
        const record = await lookup(id);
        if (!record || record.ticket.started >= boot) continue;
        const { session, item, ticket } = record;
        if (!canAutoResume(item, ticket, session)) continue;
        resume(session, item, ticket);
        await ctx.agents.idle(id);
      } catch { storageProblem = true; }
    }
  }
  ctx.effect(() => {
    const timer = automatic ? setTimeout(() => { void restart().catch(() => { storageProblem = true; }); }, 2000) : undefined;
    return () => { disposed = true; clearTimeout(timer); };
  }, "task-recovery: startup");
}

export default { name, inject, apply };
