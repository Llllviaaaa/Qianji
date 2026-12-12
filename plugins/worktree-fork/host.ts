import type { Context } from "@deepseek-ai/cordis";
import "@qianji/agent";
import { ErrorCode, errorMessage } from "@qianji/protocol";
import { asObject, reqSession, RpcError } from "@qianji/rpc";
import { currentBranch, forkEvents, settledSeq, type Session } from "@qianji/session";
import { CREATE_FORK, PREVIEW_FORK, type ForkResult } from "./shared.ts";
import { inspectWorktree, withWorktree } from "./worktree.ts";

export const name = "worktree-fork";
export const inject = ["rpc", "sessions", "agents", "hostInfo"];

function requireAnswer(ctx: Context, source: Session, seq: unknown): asserts seq is number {
  if (ctx.agents.status(source.id).running) {
    throw new RpcError(ErrorCode.SessionBusy, "请等待当前会话执行结束后再分叉。");
  }
  const event = currentBranch(source.events).find(item => item.seq === seq);
  if (
    source.header.parent || source.header.side || event?.type !== "assistant"
    || event.data.stop !== "stop" || event.data.content.some(block => block.type === "tool-call")
    || settledSeq(source.events, event.seq) !== event.seq
  ) {
    throw new RpcError(ErrorCode.InvalidParams, "请选择当前主会话中一条已完成的回复。");
  }
}

export function apply(ctx: Context): void {
  const pending = new Set<string>();
  ctx.effect(() => ctx.rpc.method(PREVIEW_FORK, async raw => {
    const params = asObject(raw);
    const source = await reqSession(params, ctx.sessions);
    requireAnswer(ctx, source, params.seq);
    try {
      return (await inspectWorktree(source.header.cwd)).preview;
    } catch (error) {
      throw new RpcError(ErrorCode.InvalidParams, errorMessage(error));
    }
  }), PREVIEW_FORK);

  ctx.effect(() => ctx.rpc.method(CREATE_FORK, async (raw, call): Promise<ForkResult> => {
    const params = asObject(raw);
    const source = await reqSession(params, ctx.sessions);
    const { seq, revision, copy } = params;
    requireAnswer(ctx, source, seq);
    if (typeof revision !== "string" || typeof copy !== "boolean") {
      throw new RpcError(ErrorCode.InvalidParams, "请先预览并选择新工作树的内容。");
    }
    if (pending.has(source.id)) throw new RpcError(ErrorCode.SessionBusy, "此会话正在创建工作树。");
    pending.add(source.id);
    const release = ctx.sessions.hold(source.id);
    try {
      const plan = await inspectWorktree(source.header.cwd);
      if (revision !== plan.preview.revision) throw new Error("当前提交或文件清单已变化，请重新预览。");
      call.signal.throwIfAborted();
      return await withWorktree(ctx.hostInfo.dataDir, plan, copy, async (cwd, branch) => {
        call.signal.throwIfAborted();
        if (ctx.sessions.peek(source.id) !== source) throw new Error("原会话已关闭或删除。");
        requireAnswer(ctx, source, seq);
        // Copy the transcript only. Plugin-private events include approval grants, active goals
        // and checkpoints tied to the original directory. Filter before renumbering compactions.
        const history = source.events.filter(event => event.type !== "custom" && event.type !== "label");
        const events = forkEvents(history, seq);
        const fork = ctx.sessions.create({ cwd, forkedFrom: { sessionId: source.id, seq }, events });
        try {
          const permissions = ctx.get("permissions");
          if (permissions?.modes(source).effective === "read-only") {
            permissions.set(fork, { permission: "read-only" });
          }
          const summary = source.summary();
          fork.append("label", { title: `分叉 · ${summary.title ?? summary.firstMessage ?? branch}` });
          await fork.flush();
          return { cwd, branch, sessionId: fork.id };
        } catch (error) {
          await ctx.sessions.delete(fork.id);
          throw error;
        }
      });
    } catch (error) {
      if (error instanceof RpcError) throw error;
      throw new RpcError(ErrorCode.InvalidParams, errorMessage(error));
    } finally {
      release();
      pending.delete(source.id);
    }
  }), CREATE_FORK);
}

export default { name, inject, apply };
