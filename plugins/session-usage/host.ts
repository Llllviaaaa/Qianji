/**
 * Host entry for `session-usage` (`会话用量与上下文统计`).
 *
 * Captures real-time per-turn LLM telemetry (TTFT, generation TPS, active turn
 * duration, and exact system/tool schema token breakdown) via non-invasive
 * Cordis middleware (`llm/request`, `agent/before-start`, `agent/turn-start`,
 * `agent/turn-end`, `agent/settled`), persists compact per-turn telemetry in
 * append-only `custom` session events (`ns: "qianji-session-usage"`), and
 * exposes `sessionUsage.inspect` + `/usage`.
 */
import type { Context } from "@deepseek-ai/cordis";
import "@qianji/agent";
import "@qianji/commands";
import type { StreamChunk, Usage } from "@qianji/llm";
import "@qianji/rpc";
import "@qianji/session";
import "@qianji/system-prompt";
import "@qianji/tools";
import { createSessionUsageInspector } from "./inspector.ts";
import {
  USAGE_NAMESPACE,
  estimateMessagesTokens,
  estimateTextTokens,
  estimateToolsTokens,
  formatUsageMarkdown,
  inferContextWindow,
  isContentChunk,
  type ActiveCallState,
  type ActiveRunState,
  type PromptBreakdown,
  type SessionUsageHostConfig,
  type SessionUsageInspectResult,
  type TurnTelemetryRecord,
} from "./metrics.ts";

export const name = "session-usage";
export const inject = ["commands", "sessions", "agents", "llm", "tools", "systemPrompt", "rpc"];

export {
  USAGE_NAMESPACE,
  estimateMessagesTokens,
  estimateTextTokens,
  estimateToolsTokens,
  inferContextWindow,
};

export type {
  SessionUsageHostConfig,
  SessionUsageInspectResult,
  TurnTelemetryRecord,
};

export function apply(ctx: Context, rawConfig: SessionUsageHostConfig = {}): void {
  const activeRuns = new Map<string, ActiveRunState>();
  const latestPromptBreakdown = new Map<string, PromptBreakdown>();
  let uidCounter = 0;

  const inspectUsage = createSessionUsageInspector(ctx, {
    activeRuns,
    latestPromptBreakdown,
  });

  // 1. Measure TTFT, generation window, output tokens, and exact system/tool tokens per LLM call.
  ctx.on("llm/request", (request, next) => {
    const sessionId = request.sessionId;
    if (!sessionId) return next();

    const systemTokens = request.system ? estimateTextTokens(request.system) : 0;
    const toolTokens = request.tools ? estimateToolsTokens(request.tools) : 0;
    latestPromptBreakdown.set(sessionId, {
      provider: request.provider,
      model: request.model,
      systemTokens,
      toolTokens,
    });

    uidCounter += 1;
    const callState: ActiveCallState = {
      callUid: `${Date.now().toString(36)}-${uidCounter}`,
      startedAt: Date.now(),
      outputTokens: 0,
      systemTokens,
      toolTokens,
    };

    const runState = activeRuns.get(sessionId);
    if (runState !== undefined) {
      runState.currentCall = callState;
    }

    const inner = next();
    return (async function* (): AsyncGenerator<StreamChunk> {
      try {
        for await (const chunk of inner) {
          if (chunk.type === "retry") {
            callState.startedAt = Date.now();
            callState.firstTokenAt = undefined;
            callState.outputTokens = 0;
          } else if (chunk.type === "usage") {
            const out = (chunk.usage as Partial<Usage>).outputTokens;
            if (typeof out === "number" && out >= 0) {
              callState.outputTokens = out;
            }
          } else if (isContentChunk(chunk) && callState.firstTokenAt === undefined) {
            callState.firstTokenAt = Date.now();
          }
          yield chunk;
        }
      } finally {
        callState.finishedAt = Date.now();
      }
    })();
  });

  // 2. Track active turn boundaries and persist per-turn telemetry records.
  ctx.on("agent/before-start", (session) => {
    activeRuns.set(session.id, { runStartedAt: Date.now() });
  });

  ctx.on("agent/turn-start", (session) => {
    const now = Date.now();
    let run = activeRuns.get(session.id);
    if (run === undefined) {
      run = { runStartedAt: now };
      activeRuns.set(session.id, run);
    }
    run.turnStartedAt = now;
    const lastUser = session.events.findLast((ev) => ev.type === "user");
    run.currentTurnUserSeq = lastUser?.seq;
    run.currentCall = undefined;
  });

  ctx.on("agent/turn-end", (session, turn) => {
    const now = Date.now();
    const run = activeRuns.get(session.id);
    if (run === undefined) return;

    const turnStarted = run.turnStartedAt ?? run.runStartedAt;
    const turnDurationMs = Math.max(1, now - turnStarted);
    const call = run.currentCall;
    const lastAssistant = session.events.findLast((ev) => ev.type === "assistant");

    uidCounter += 1;
    const callUid = call?.callUid ?? `${now.toString(36)}-${uidCounter}`;
    const ttftMs = call?.firstTokenAt !== undefined
      ? Math.max(1, call.firstTokenAt - call.startedAt)
      : undefined;
    const callFinishedAt = call?.finishedAt ?? now;
    const llmCallDurationMs = call !== undefined ? Math.max(1, callFinishedAt - call.startedAt) : undefined;
    const genDurationMs = call !== undefined
      ? Math.max(1, callFinishedAt - (call.firstTokenAt ?? call.startedAt))
      : undefined;
    const outputTokens = lastAssistant?.type === "assistant"
      ? lastAssistant.data.usage.outputTokens
      : call?.outputTokens;

    const record: TurnTelemetryRecord = {
      v: 1,
      callUid,
      turn,
      ...(run.currentTurnUserSeq === undefined ? {} : { userSeq: run.currentTurnUserSeq }),
      ...(lastAssistant === undefined ? {} : { assistantSeq: lastAssistant.seq }),
      turnDurationMs,
      ...(llmCallDurationMs === undefined ? {} : { llmCallDurationMs }),
      ...(ttftMs === undefined ? {} : { ttftMs }),
      ...(genDurationMs === undefined ? {} : { genDurationMs }),
      ...(typeof outputTokens === "number" && outputTokens > 0 ? { outputTokens } : {}),
    };

    session.append("custom", { ns: USAGE_NAMESPACE, data: record });
    run.turnStartedAt = undefined;
    run.currentCall = undefined;
  });

  ctx.on("agent/settled", async (session) => {
    activeRuns.delete(session.id);
  });

  ctx.effect(
    () =>
      ctx.rpc.method("sessionUsage.inspect", async (rawParams) => {
        const p = (typeof rawParams === "object" && rawParams !== null ? rawParams : {}) as Record<string, unknown>;
        return inspectUsage({
          ...(typeof p.sessionId === "string" ? { sessionId: p.sessionId } : {}),
          ...(typeof p.cwd === "string" ? { cwd: p.cwd } : {}),
          ...(typeof p.provider === "string" ? { provider: p.provider } : {}),
          ...(typeof p.model === "string" ? { model: p.model } : {}),
          ...(typeof p.contextWindowHint === "number" ? { contextWindowHint: p.contextWindowHint } : {}),
        });
      }),
    "session-usage: sessionUsage.inspect",
  );

  const executeUsageCommand: Parameters<typeof ctx.commands.register>[0]["execute"] = async (_rawArgs, env) => {
    const currency: "CNY" | "USD" = rawConfig.currency === "USD" ? "USD" : "CNY";
    const rate = typeof rawConfig.usdToCnyRate === "number" && rawConfig.usdToCnyRate > 0
      ? rawConfig.usdToCnyRate
      : 7.25;
    const snap = await inspectUsage({
      ...(env.sessionId ? { sessionId: env.sessionId } : {}),
      cwd: env.cwd,
    });
    return { output: formatUsageMarkdown(snap, currency, rate) };
  };

  ctx.effect(() => {
    const desc = "查看当前会话上下文占比、Token 构成（系统提示词 / 工具 / 对话）、耗时、TTFT、TPS 与费用";
    try {
      return ctx.commands.register({
        name: "usage",
        argsHint: "[print]",
        description: desc,
        source: "plugin",
        execute: executeUsageCommand,
      });
    } catch {
      try {
        return ctx.commands.register({
          name: "session-usage",
          argsHint: "[print]",
          description: desc,
          source: "plugin",
          execute: executeUsageCommand,
        });
      } catch {
        return () => {};
      }
    }
  }, "session-usage: /usage command");
}
