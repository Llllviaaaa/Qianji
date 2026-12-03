import type { SessionStats } from "@qianji/client";

export type UsageCurrency = "CNY" | "USD";

export interface SessionUsageClientConfig {
  currency?: UsageCurrency;
  usdToCnyRate?: number;
  showCostInToolbar?: boolean;
  triggerMode?: "hover" | "click";
}

export interface SessionUsageInspectResult {
  hasSession: boolean;
  sessionId: string | null;
  model: { provider: string; model: string } | null;
  context: {
    usedTokens: number;
    contextWindow: number;
    percent: number;
    systemTokens: number;
    toolTokens: number;
    messageTokens: number;
  };
  tokens: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    reasoningTokens: number;
  };
  telemetry: {
    turnCount: number;
    activeDurationMs: number;
    isRunning: boolean;
    activeTurnStartedAt: number | null;
    avgTtftMs: number | null;
    outputTps: number | null;
    cacheHitPercent: number | null;
    costUsd: number;
    subagentCostUsd: number;
    totalCostUsd: number;
    subagentCount: number;
  };
}

export interface NormalizedClientConfig {
  currency: UsageCurrency;
  usdToCnyRate: number;
  showCostInToolbar: boolean;
  triggerMode: "hover" | "click";
}

export interface SessionUsageStoreState {
  config: NormalizedClientConfig;
  currencyOverride: UsageCurrency | null;
  variant: "task-start" | "follow-up";
  slotCwd: string;
  hovered: boolean;
  pinned: boolean;
  nowMs: number;
  data: SessionUsageInspectResult | null;
  lastFetchedAt: number;
}

export function formatApproxTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return `~${Number(m.toFixed(1))}M`;
  }
  if (tokens >= 99_950) {
    return `~${Math.round(tokens / 1_000)}K`;
  }
  if (tokens >= 1_000) {
    return `~${(tokens / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  }
  return `~${Math.round(tokens)}`;
}

export function formatContextCapacity(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "128K";
  if (tokens >= 990_000 && tokens <= 1_060_000) return "1M";
  if (tokens >= 1_980_000 && tokens <= 2_120_000) return "2M";
  if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(1))}M`;
  if (tokens >= 128_000 && tokens <= 132_000) return "128K";
  if (tokens >= 196_000 && tokens <= 205_000) return "200K";
  if (tokens >= 256_000 && tokens <= 263_000) return "256K";
  return `${Math.round(tokens / 1_000)}K`;
}

export function formatDuration(ms: number, liveTicking: boolean): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  const totalSec = ms / 1_000;
  if (totalSec < 60) {
    if (liveTicking) {
      return `${Math.max(1, Math.floor(totalSec))}秒`;
    }
    return totalSec < 10 ? `${totalSec.toFixed(1)}秒` : `${Math.round(totalSec)}秒`;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = liveTicking ? Math.floor(totalSec % 60) : Math.round(totalSec % 60);
  if (secs === 60) {
    return `${mins + 1}分0秒`;
  }
  return `${mins}分${secs}秒`;
}

export function formatTtft(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms <= 0) return "—";
  if (ms < 100) return `${Math.max(1, Math.round(ms))}ms`;
  return `${(ms / 1_000).toFixed(1)}秒`;
}

export function formatTps(tps: number | null): string {
  if (tps === null || !Number.isFinite(tps) || tps <= 0) return "—";
  return tps >= 10 ? `${Math.round(tps)} tok/s` : `${tps.toFixed(1)} tok/s`;
}

export function formatCurrencyAmount(costUsd: number, currency: UsageCurrency, usdToCnyRate: number): string {
  const symbol = currency === "CNY" ? "¥" : "$";
  const amount = currency === "CNY" ? costUsd * usdToCnyRate : costUsd;
  if (!Number.isFinite(amount) || amount <= 0) return `${symbol}0.00`;
  if (amount >= 10) return `${symbol}${amount.toFixed(1)}`;
  if (amount >= 0.1) return `${symbol}${amount.toFixed(2)}`;
  if (amount >= 0.001) return `${symbol}${amount.toFixed(3)}`;
  return `<${symbol}0.001`;
}

export function resolveDisplayData(
  snapshot: SessionUsageStoreState,
  variant: "task-start" | "follow-up",
  appSessionId: string | null,
  appModelContextWindow: number | undefined,
  appStats: SessionStats | null,
): SessionUsageInspectResult {
  const inspected = snapshot.data;
  const matchesContext = variant === "task-start"
    ? inspected !== null && !inspected.hasSession
    : inspected !== null && (appSessionId === null ? !inspected.hasSession : inspected.sessionId === appSessionId);

  if (matchesContext && inspected !== null) {
    return inspected;
  }

  // Instant zero-latency fallback from active session snapshot while RPC is in-flight
  const contextWindow = (variant === "follow-up" && appStats?.contextUsage?.contextWindow)
    || appModelContextWindow
    || inspected?.context.contextWindow
    || 128_000;
  const usedTokens = variant === "follow-up"
    ? Math.max(0, appStats?.contextUsage?.tokens ?? 0)
    : 0;
  const percent = variant === "follow-up" && typeof appStats?.contextUsage?.percent === "number"
    ? Math.min(100, Math.max(0, Math.round(appStats.contextUsage.percent)))
    : (contextWindow > 0 ? Math.min(100, Math.max(0, Math.round((usedTokens / contextWindow) * 100))) : 0);
  const fallbackCost = variant === "follow-up" ? Math.max(0, appStats?.cost ?? 0) : 0;

  return {
    hasSession: variant === "follow-up" && Boolean(appSessionId),
    sessionId: variant === "follow-up" ? appSessionId : null,
    model: null,
    context: {
      usedTokens,
      contextWindow,
      percent,
      systemTokens: 0,
      toolTokens: 0,
      messageTokens: usedTokens,
    },
    tokens: {
      inputTokens: variant === "follow-up" ? (appStats?.tokens.input ?? 0) : 0,
      outputTokens: variant === "follow-up" ? (appStats?.tokens.output ?? 0) : 0,
      cacheReadTokens: variant === "follow-up" ? (appStats?.tokens.cacheRead ?? 0) : 0,
      cacheWriteTokens: variant === "follow-up" ? (appStats?.tokens.cacheWrite ?? 0) : 0,
      reasoningTokens: variant === "follow-up" ? (appStats?.tokens.reasoning ?? 0) : 0,
    },
    telemetry: {
      turnCount: 0,
      activeDurationMs: 0,
      isRunning: false,
      activeTurnStartedAt: null,
      avgTtftMs: null,
      outputTps: null,
      cacheHitPercent: null,
      costUsd: fallbackCost,
      subagentCostUsd: 0,
      totalCostUsd: fallbackCost,
      subagentCount: 0,
    },
  };
}
