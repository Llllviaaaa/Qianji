/** How full a session's context window is. */
export interface ContextUsage {
  tokens: number | null;
  contextWindow: number;
  percent: number | null;
}

export interface ContextUsageMetrics {
  normalizedContextPercent: number | null;
  contextUsedThousands: number | null;
  contextWindowThousands: number | null;
  remainingContextPercent: number | null;
}

export function computeContextUsageMetrics(
  contextUsage: ContextUsage | undefined,
): ContextUsageMetrics {
  const normalizedContextPercent = typeof contextUsage?.percent === "number" && Number.isFinite(contextUsage.percent)
    ? Math.min(100, Math.max(0, Math.round(contextUsage.percent)))
    : null;
  const contextUsedTokens = typeof contextUsage?.tokens === "number" && Number.isFinite(contextUsage.tokens)
    ? Math.max(0, contextUsage.tokens)
    : null;
  const contextWindow = typeof contextUsage?.contextWindow === "number"
    && Number.isFinite(contextUsage.contextWindow)
    && contextUsage.contextWindow > 0
    ? contextUsage.contextWindow
    : null;
  return {
    normalizedContextPercent,
    contextUsedThousands: contextUsedTokens === null ? null : Math.round(contextUsedTokens / 1_000),
    contextWindowThousands: contextWindow === null ? null : Math.round(contextWindow / 1_000),
    remainingContextPercent: normalizedContextPercent === null ? null : Math.max(0, 100 - normalizedContextPercent),
  };
}
