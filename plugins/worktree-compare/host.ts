import type { Context } from "@deepseek-ai/cordis";
import { ErrorCode, errorMessage } from "@qianji/protocol";
import { RpcError, asObject, reqSession } from "@qianji/rpc";
import { currentBranch, type Session } from "@qianji/session";
import "@qianji/agent";
import { compareDirectories } from "./gitStats.ts";
import type { Comparison, Metrics } from "./shared.ts";

export const name = "worktree-compare";
export const inject = ["rpc", "sessions", "agents"];

function checkType(command: string) {
  if (/[;&|<>`\r\n]/.test(command)) return;
  const match = command.trim().match(/^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(test|lint|typecheck)|(?:npx\s+)?(pytest|vitest|jest)|((?:go|cargo)\s+test))(?:\s|$)/);
  return match?.[1] ?? match?.[2] ?? match?.[3];
}

export function sessionMetrics(ctx: Context, session: Session, since: string): Metrics {
  const pricing = ctx.get("pricing");
  const result: Metrics = { input: 0, output: 0, turns: 0, cost: 0, checks: [] };
  const pending = new Map<string, Metrics["checks"][number]>();
  for (const event of currentBranch(session.events)) {
    if (event.ts < since) continue;
    if (event.type === "assistant") {
      const { usage, model } = event.data;
      result.turns++;
      result.input += usage.inputTokens;
      result.output += usage.outputTokens;
      if (result.cost !== null && pricing?.resolvePricing(model.provider, model.model)) {
        result.cost += pricing.estimateCallCost(model.provider, model.model, usage);
      } else result.cost = null;
    }
    if (event.type === "tool-call") {
      const { callId, args, name } = event.data;
      pending.delete(callId);
      if ((name !== "bash" && name !== "powershell") || typeof args.command !== "string") continue;
      const type = checkType(args.command);
      if (type) {
        const item: Metrics["checks"][number] = { type, result: "pending", ts: event.ts };
        pending.set(callId, item);
        result.checks.push(item);
      }
    }
    if (event.type === "tool-result") {
      const item = pending.get(event.data.callId);
      if (item) item.result = event.data.isError ? "error" : "ok";
      pending.delete(event.data.callId);
    }
  }
  result.checks = result.checks.slice(-5).reverse();
  return result;
}

export function apply(ctx: Context) {
  const lifetime = new AbortController();
  ctx.effect(() => () => lifetime.abort(), "worktree-compare: stop");
  ctx.effect(() => ctx.rpc.method("worktreeCompare.get", async (raw, call): Promise<Comparison> => {
    const fork = await reqSession(asObject(raw), ctx.sessions);
    const id = fork.header.forkedFrom?.sessionId;
    const source = id && await ctx.sessions.get(id);
    if (!source || fork.header.side || fork.header.parent || source.header.side || source.header.parent) {
      throw new RpcError(ErrorCode.InvalidParams, "请从独立工作树的分叉会话打开。原会话和工作树都需要保留。");
    }
    const running = () => ctx.agents.status(source.id).running || ctx.agents.status(fork.id).running;
    try {
      if (running()) throw new Error("请等待两边的会话都结束运行后再对比。");
      const startSeq = [source.lastSeq, fork.lastSeq];
      const signal = AbortSignal.any([lifetime.signal, call.signal]);
      const data = await compareDirectories(source.header.cwd, fork.header.cwd, signal);
      if (running() || ctx.sessions.peek(source.id) !== source || ctx.sessions.peek(fork.id) !== fork ||
          source.lastSeq !== startSeq[0] || fork.lastSeq !== startSeq[1]) {
        throw new Error("会话状态发生变化，请刷新后重试。");
      }
      const createdAt = fork.header.createdAt;
      const meta = (s: Session) => ({ id: s.id, cwd: s.header.cwd, metrics: sessionMetrics(ctx, s, createdAt) });
      return {
        ...data, at: new Date().toISOString(), createdAt,
        source: { ...data.source, ...meta(source) }, fork: { ...data.fork, ...meta(fork) },
      };
    } catch (error) {
      throw new RpcError(ErrorCode.InvalidParams, errorMessage(error));
    }
  }), "worktree-compare: get");
}
export default { name, inject, apply };
