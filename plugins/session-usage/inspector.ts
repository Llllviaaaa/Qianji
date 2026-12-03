import type { Context } from "@deepseek-ai/cordis";
import "@qianji/agent";
import type { ModelInfo } from "@qianji/llm";
import { currentBranch, type ModelRef, type Session } from "@qianji/session";
import "@qianji/system-prompt";
import "@qianji/tools";
import {
  USAGE_NAMESPACE,
  estimateEventContentTokens,
  estimateMessagesTokens,
  estimateSessionCostWithFallback,
  estimateSingleAssistantReplyTokens,
  estimateTextTokens,
  estimateToolsTokens,
  inferContextWindow,
  isTurnTelemetryRecord,
  type ActiveRunState,
  type PromptBreakdown,
  type SessionUsageInspectResult,
} from "./metrics.ts";

export interface InspectUsageParams {
  sessionId?: string;
  cwd?: string;
  provider?: string;
  model?: string;
  contextWindowHint?: number;
}

export function createSessionUsageInspector(
  ctx: Context,
  deps: {
    activeRuns: Map<string, ActiveRunState>;
    latestPromptBreakdown: Map<string, PromptBreakdown>;
  },
): (params: InspectUsageParams) => Promise<SessionUsageInspectResult> {
  const { activeRuns, latestPromptBreakdown } = deps;
  const modelCatalogCache = new Map<string, { at: number; models: ModelInfo[] }>();

  const resolveModelInfo = async (provider: string, modelId: string): Promise<ModelInfo | undefined> => {
    const cached = modelCatalogCache.get(provider);
    if (cached !== undefined && Date.now() - cached.at < 60_000) {
      return cached.models.find((item) => item.id === modelId);
    }
    try {
      const models = await ctx.llm.listModels(provider);
      modelCatalogCache.set(provider, { at: Date.now(), models });
      return models.find((item) => item.id === modelId);
    } catch {
      return cached?.models.find((item) => item.id === modelId);
    }
  };

  return async (params: InspectUsageParams): Promise<SessionUsageInspectResult> => {
    const sessionId = typeof params.sessionId === "string" && params.sessionId.trim() !== ""
      ? params.sessionId.trim()
      : undefined;
    const targetSession: Session | undefined = sessionId !== undefined
      ? await ctx.sessions.get(sessionId)
      : undefined;

    const sessionState = targetSession?.state();
    const resolvedModel: ModelRef | null = sessionState?.model
      ?? (params.provider && params.model ? { provider: params.provider, model: params.model } : null);
    const effectiveCwd = targetSession?.header.cwd ?? params.cwd ?? process.cwd();

    // Context window capacity
    let contextWindow = 0;
    if (resolvedModel !== null) {
      const discovered = await resolveModelInfo(resolvedModel.provider, resolvedModel.model);
      if (discovered?.contextWindow && discovered.contextWindow > 0) {
        contextWindow = discovered.contextWindow;
      }
    }
    if (contextWindow <= 0 && typeof params.contextWindowHint === "number" && params.contextWindowHint > 0) {
      contextWindow = params.contextWindowHint;
    }
    if (contextWindow <= 0) {
      contextWindow = inferContextWindow(resolvedModel?.model);
    }

    // System prompt & Tool definitions token breakdown
    const effectiveSessionKey = targetSession?.id ?? "";
    const tools = ctx.tools.schemas(effectiveSessionKey);
    let toolTokens = estimateToolsTokens(tools);
    let systemTokens = 0;

    const cachedPrompt = targetSession ? latestPromptBreakdown.get(targetSession.id) : undefined;
    if (
      cachedPrompt !== undefined
      && resolvedModel !== null
      && cachedPrompt.provider === resolvedModel.provider
      && cachedPrompt.model === resolvedModel.model
    ) {
      systemTokens = cachedPrompt.systemTokens;
      toolTokens = cachedPrompt.toolTokens;
    } else if (resolvedModel !== null) {
      try {
        const systemText = await ctx.systemPrompt.build({
          sessionId: effectiveSessionKey,
          cwd: effectiveCwd,
          model: resolvedModel,
          tools,
        });
        systemTokens = estimateTextTokens(systemText);
      } catch {
        systemTokens = 0;
      }
    }

    if (!targetSession || !sessionState) {
      const usedTokens = systemTokens + toolTokens;
      const percent = contextWindow > 0
        ? Math.min(100, Math.max(0, Math.round((usedTokens / contextWindow) * 100)))
        : 0;
      return {
        hasSession: false,
        sessionId: null,
        model: resolvedModel,
        context: {
          usedTokens,
          contextWindow,
          percent,
          systemTokens,
          toolTokens,
          messageTokens: 0,
        },
        tokens: {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          reasoningTokens: 0,
        },
        telemetry: {
          turnCount: 0,
          activeDurationMs: 0,
          isRunning: false,
          activeTurnStartedAt: null,
          avgTtftMs: null,
          outputTps: null,
          cacheHitPercent: null,
          costUsd: 0,
          subagentCostUsd: 0,
          totalCostUsd: 0,
          subagentCount: 0,
        },
      };
    }

    // Calibrate active branch context usage
    const branch = currentBranch(targetSession.events);
    const compactedSeq = sessionState.compactedThrough ?? 0;
    const activeBranchAfterCompaction = branch.filter((ev) => ev.seq > compactedSeq);
    const lastAssistantIdx = activeBranchAfterCompaction.findLastIndex(
      (ev) =>
        ev.type === "assistant"
        && (ev.data.usage.inputTokens + ev.data.usage.cacheReadTokens + ev.data.usage.cacheWriteTokens) > 0,
    );

    const estimatedMsgTokens = estimateMessagesTokens(sessionState.messages);
    let messageTokens = estimatedMsgTokens;
    let usedTokens = systemTokens + toolTokens + messageTokens;

    if (lastAssistantIdx >= 0) {
      const lastAssistant = activeBranchAfterCompaction[lastAssistantIdx];
      if (lastAssistant && lastAssistant.type === "assistant") {
        const u = lastAssistant.data.usage;
        const reportedPromptTokens = u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;
        let postAssistantTokens = estimateSingleAssistantReplyTokens(lastAssistant);
        for (let i = lastAssistantIdx + 1; i < activeBranchAfterCompaction.length; i += 1) {
          const ev = activeBranchAfterCompaction[i];
          if (ev) postAssistantTokens += estimateEventContentTokens(ev);
        }
        const calibratedTotal = reportedPromptTokens + postAssistantTokens;
        const baseOverhead = systemTokens + toolTokens;
        if (calibratedTotal >= baseOverhead) {
          usedTokens = calibratedTotal;
          messageTokens = calibratedTotal - baseOverhead;
        } else if (calibratedTotal > 0 && baseOverhead > 0) {
          // Small mock/synthetic responses where reported prompt is smaller than estimated overhead:
          // preserve calibrated total and scale components proportionally so sum === usedTokens.
          usedTokens = calibratedTotal;
          const totalEst = baseOverhead + Math.max(1, estimatedMsgTokens);
          systemTokens = Math.round((systemTokens / totalEst) * calibratedTotal);
          toolTokens = Math.round((toolTokens / totalEst) * calibratedTotal);
          messageTokens = Math.max(0, calibratedTotal - systemTokens - toolTokens);
        }
      }
    }

    const percent = contextWindow > 0
      ? Math.min(100, Math.max(0, Math.round((usedTokens / contextWindow) * 100)))
      : 0;

    // Cumulative session usage & cost + subagents
    const summary = targetSession.summary();
    const costUsd = estimateSessionCostWithFallback(ctx, summary);

    let subagentCostUsd = 0;
    let subagentCount = 0;
    try {
      const allSessions = await ctx.sessions.list();
      for (const item of allSessions) {
        if (item.parent?.sessionId === targetSession.id) {
          subagentCount += 1;
          subagentCostUsd += estimateSessionCostWithFallback(ctx, item);
        }
      }
    } catch {
      // Ignore transient list errors.
    }
    const totalCostUsd = costUsd + subagentCostUsd;

    const totalPromptTokens =
      summary.usage.inputTokens
      + summary.usage.cacheReadTokens
      + summary.usage.cacheWriteTokens;
    const cacheHitPercent = totalPromptTokens > 0
      ? Math.min(100, Math.max(0, Math.round((summary.usage.cacheReadTokens / totalPromptTokens) * 100)))
      : null;

    // Aggregate persisted per-turn telemetry + fallback historical spans
    const seenCallUids = new Set<string>();
    const recordedUserSeqs = new Set<number>();
    let activeDurationMs = 0;
    let ttftSumMs = 0;
    let ttftCount = 0;
    let timedOutputTokens = 0;
    let timedGenDurationMs = 0;
    let assistantTurnCount = 0;

    for (const ev of targetSession.events) {
      if (ev.type === "assistant") {
        assistantTurnCount += 1;
      } else if (ev.type === "custom" && ev.data.ns === USAGE_NAMESPACE && isTurnTelemetryRecord(ev.data.data)) {
        const rec = ev.data.data;
        if (seenCallUids.has(rec.callUid)) continue;
        seenCallUids.add(rec.callUid);
        if (rec.userSeq !== undefined) recordedUserSeqs.add(rec.userSeq);
        activeDurationMs += Math.max(0, rec.turnDurationMs);
        if (typeof rec.ttftMs === "number" && rec.ttftMs > 0) {
          ttftSumMs += rec.ttftMs;
          ttftCount += 1;
        }
        if (
          typeof rec.outputTokens === "number"
          && rec.outputTokens > 0
          && typeof rec.genDurationMs === "number"
          && rec.genDurationMs > 0
        ) {
          timedOutputTokens += rec.outputTokens;
          timedGenDurationMs += rec.genDurationMs;
        }
      }
    }

    // Fallback active duration from event timestamps for historical turns predating this plugin
    const liveRun = activeRuns.get(targetSession.id);
    let spanUserSeq: number | undefined;
    let spanStartMs: number | undefined;
    let spanEndMs: number | undefined;
    const flushHistoricalSpan = () => {
      if (
        spanUserSeq !== undefined
        && !recordedUserSeqs.has(spanUserSeq)
        && spanUserSeq !== liveRun?.currentTurnUserSeq
        && spanStartMs !== undefined
        && spanEndMs !== undefined
        && spanEndMs > spanStartMs
      ) {
        activeDurationMs += spanEndMs - spanStartMs;
      }
      spanUserSeq = undefined;
      spanStartMs = undefined;
      spanEndMs = undefined;
    };

    for (const ev of targetSession.events) {
      if (ev.type === "user") {
        flushHistoricalSpan();
        const parsed = Date.parse(ev.ts);
        if (Number.isFinite(parsed)) {
          spanUserSeq = ev.seq;
          spanStartMs = parsed;
        }
      } else if (ev.type === "assistant" || ev.type === "tool-result") {
        const parsed = Date.parse(ev.ts);
        if (Number.isFinite(parsed)) {
          spanEndMs = parsed;
        }
      }
    }
    flushHistoricalSpan();

    // Include live in-flight TTFT if the current LLM stream already received its first token
    if (liveRun?.currentCall?.firstTokenAt !== undefined) {
      ttftSumMs += Math.max(1, liveRun.currentCall.firstTokenAt - liveRun.currentCall.startedAt);
      ttftCount += 1;
    }

    const isRunning = ctx.agents.status(targetSession.id).running || liveRun !== undefined;
    const activeTurnStartedAt = isRunning
      ? (liveRun?.turnStartedAt ?? liveRun?.runStartedAt ?? null)
      : null;

    const avgTtftMs = ttftCount > 0 ? Math.round(ttftSumMs / ttftCount) : null;
    const outputTps = timedGenDurationMs > 0 && timedOutputTokens > 0
      ? Math.round((timedOutputTokens / (timedGenDurationMs / 1_000)) * 10) / 10
      : null;

    return {
      hasSession: true,
      sessionId: targetSession.id,
      model: resolvedModel,
      context: {
        usedTokens,
        contextWindow,
        percent,
        systemTokens,
        toolTokens,
        messageTokens,
      },
      tokens: {
        inputTokens: summary.usage.inputTokens,
        outputTokens: summary.usage.outputTokens,
        cacheReadTokens: summary.usage.cacheReadTokens,
        cacheWriteTokens: summary.usage.cacheWriteTokens,
        reasoningTokens: summary.usage.reasoningTokens ?? 0,
      },
      telemetry: {
        turnCount: assistantTurnCount,
        activeDurationMs,
        isRunning,
        activeTurnStartedAt,
        avgTtftMs,
        outputTps,
        cacheHitPercent,
        costUsd,
        subagentCostUsd,
        totalCostUsd,
        subagentCount,
      },
    };
  };
}
