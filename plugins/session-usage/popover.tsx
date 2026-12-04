import { useEffect, useSyncExternalStore } from "react";
import { useActiveSession, type WorkbenchSlotContext } from "@qianji/client";
import {
  formatApproxTokens,
  formatContextCapacity,
  formatCurrencyAmount,
  formatDuration,
  formatTps,
  formatTtft,
  resolveDisplayData,
} from "./formatters.ts";
import type { SessionUsageUiStore } from "./store.ts";

export function CostToolbarPill({
  store,
  slotContext,
}: {
  store: SessionUsageUiStore;
  slotContext: WorkbenchSlotContext;
}) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const activeSession = useActiveSession();
  const appSessionId = activeSession.sessionId;
  const appModelWindow = activeSession.model?.contextWindow;
  const appStats = activeSession.stats;

  const variant = slotContext.variant ?? "follow-up";
  if (!snapshot.config.showCostInToolbar || variant === "task-start") {
    return null;
  }

  const data = resolveDisplayData(snapshot, variant, appSessionId, appModelWindow, appStats);
  const totalCostUsd = data.telemetry.totalCostUsd;
  if (totalCostUsd <= 0) {
    return null;
  }

  const currency = store.effectiveCurrency();
  const rate = snapshot.config.usdToCnyRate;
  const formattedTotal = formatCurrencyAmount(totalCostUsd, currency, rate);
  const formattedMain = formatCurrencyAmount(data.telemetry.costUsd, currency, rate);
  const isOpen = snapshot.hovered || snapshot.pinned;

  const title = data.telemetry.subagentCount > 0
    ? `会话总费用 ${formattedTotal}（主会话 ${formattedMain} + ${data.telemetry.subagentCount} 个子代理）`
    : `会话累计费用 ${formattedTotal}`;

  return (
    <button
      type="button"
      className={`su-cost-pill${isOpen ? " active" : ""}`}
      data-session-usage-root=""
      data-session-usage-cost=""
      title={title}
      onMouseEnter={store.onSurfaceEnter}
      onMouseLeave={store.onSurfaceLeave}
      onClick={store.togglePinned}
    >
      {formattedTotal}
    </button>
  );
}

export function RingAndPopoverStatus({
  store,
  slotContext,
}: {
  store: SessionUsageUiStore;
  slotContext: WorkbenchSlotContext;
}) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const activeSession = useActiveSession();
  const appSessionId = activeSession.sessionId;
  const appModelWindow = activeSession.model?.contextWindow;
  const appStats = activeSession.stats;
  const isStreaming = activeSession.isStreaming;

  const variant = slotContext.variant ?? "follow-up";

  useEffect(() => {
    store.setSlotContext(variant, slotContext.cwd);
  }, [slotContext.cwd, store, variant]);

  const isOpen = snapshot.hovered || snapshot.pinned;

  useEffect(() => {
    if (!isOpen) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target !== null && target.closest("[data-session-usage-root]") !== null) return;
      store.closeAll();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        store.closeAll();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [isOpen, store]);

  const data = resolveDisplayData(snapshot, variant, appSessionId, appModelWindow, appStats);
  const { context, telemetry } = data;
  const percent = Math.min(100, Math.max(0, Math.round(context.percent)));
  const ratio = context.contextWindow > 0
    ? Math.min(1, Math.max(0, context.usedTokens / context.contextWindow))
    : percent / 100;

  const radius = 5.75;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - ratio);
  const ringStroke = percent >= 90 ? "#ef4444" : percent >= 75 ? "#f59e0b" : "#64748b";

  // Segment widths proportional to contextWindow (capped cleanly at 100% total)
  const denom = Math.max(context.contextWindow, context.usedTokens, 1);
  const sysWidthPct = context.systemTokens > 0 ? Math.max(0.6, (context.systemTokens / denom) * 100) : 0;
  const toolWidthPct = context.toolTokens > 0 ? Math.max(0.6, (context.toolTokens / denom) * 100) : 0;
  const msgWidthPct = context.messageTokens > 0 ? Math.max(0.6, (context.messageTokens / denom) * 100) : 0;

  // Live active duration calculation
  const liveTicking = isStreaming || telemetry.isRunning;
  const liveTurnExtraMs = liveTicking && telemetry.activeTurnStartedAt !== null
    ? Math.max(0, snapshot.nowMs - telemetry.activeTurnStartedAt)
    : 0;
  const totalActiveMs = telemetry.activeDurationMs + liveTurnExtraMs;

  const currency = store.effectiveCurrency();
  const rate = snapshot.config.usdToCnyRate;
  const mainCostLabel = data.hasSession || telemetry.costUsd > 0
    ? formatCurrencyAmount(telemetry.costUsd, currency, rate)
    : "—";
  const totalCostLabel = formatCurrencyAmount(telemetry.totalCostUsd, currency, rate);
  const costTooltip = telemetry.subagentCount > 0
    ? `主会话 ${mainCostLabel} · 含 ${telemetry.subagentCount} 个子代理合计 ${totalCostLabel}（点击切换 ¥ / $）`
    : `点击切换币种（¥ / $）· 输入 ${data.tokens.inputTokens.toLocaleString()} / 缓存读取 ${data.tokens.cacheReadTokens.toLocaleString()} / 输出 ${data.tokens.outputTokens.toLocaleString()}`;

  return (
    <span
      className="su-ring-anchor"
      data-session-usage-root=""
      onMouseEnter={store.onSurfaceEnter}
      onMouseLeave={store.onSurfaceLeave}
    >
      <button
        type="button"
        className={`su-ring-pill${isOpen ? " active" : ""}`}
        data-session-usage-ring=""
        aria-label={`上下文已用 ${percent}%`}
        aria-expanded={isOpen}
        onClick={store.togglePinned}
      >
        <svg className="su-ring-svg" viewBox="0 0 16 16" aria-hidden="true">
          <circle
            cx="8"
            cy="8"
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeOpacity={0.2}
            strokeWidth={2}
          />
          {ratio > 0 && (
            <circle
              cx="8"
              cy="8"
              r={radius}
              fill="none"
              stroke={ringStroke}
              strokeWidth={2}
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              transform="rotate(-90 8 8)"
            />
          )}
        </svg>
        <span>{percent}%</span>
      </button>

      {isOpen && (
        <div
          className={`su-popover${variant === "task-start" ? " su-popover-down" : ""}`}
          role="dialog"
          aria-label="会话用量与上下文统计"
          data-escape-layer=""
          data-session-usage-popover=""
        >
          <div className="su-ctx-header">
            <span className="su-ctx-title">
              <span>上下文已用</span>
              <strong>{percent}%</strong>
            </span>
            <span className="su-ctx-cap">
              {formatApproxTokens(context.usedTokens)} / {formatContextCapacity(context.contextWindow)}
            </span>
          </div>

          <div className="su-seg-bar" aria-hidden="true">
            {sysWidthPct > 0 && (
              <span className="su-seg-piece system" style={{ width: `${sysWidthPct.toFixed(2)}%` }} />
            )}
            {toolWidthPct > 0 && (
              <span className="su-seg-piece tools" style={{ width: `${toolWidthPct.toFixed(2)}%` }} />
            )}
            {msgWidthPct > 0 && (
              <span className="su-seg-piece messages" style={{ width: `${msgWidthPct.toFixed(2)}%` }} />
            )}
          </div>

          <div className="su-legend">
            <div className="su-legend-row">
              <span className="su-legend-label">
                <span className="su-legend-dot system" />
                <span>系统提示词</span>
              </span>
              <span className="su-legend-val">{formatApproxTokens(context.systemTokens)}</span>
            </div>
            <div className="su-legend-row">
              <span className="su-legend-label">
                <span className="su-legend-dot tools" />
                <span>工具定义</span>
              </span>
              <span className="su-legend-val">{formatApproxTokens(context.toolTokens)}</span>
            </div>
            <div className="su-legend-row">
              <span className="su-legend-label">
                <span className="su-legend-dot messages" />
                <span>对话消息</span>
              </span>
              <span className="su-legend-val">{formatApproxTokens(context.messageTokens)}</span>
            </div>
          </div>

          <div className="su-divider" />

          <div className="su-metrics-grid">
            <div className="su-metric-cell">
              <span className="su-metric-label">总用时</span>
              <span className="su-metric-value">
                {liveTicking && <span className="su-live-dot" title="正在执行" />}
                <span>{formatDuration(totalActiveMs, liveTicking)}</span>
              </span>
            </div>

            <div className="su-metric-cell">
              <span className="su-metric-label" title="首 token 平均 (TTFT)">
                首 token 平均 (TTFT)
              </span>
              <span className="su-metric-value">{formatTtft(telemetry.avgTtftMs)}</span>
            </div>

            <div className="su-metric-cell">
              <span className="su-metric-label" title="输出速度 (TPS)">
                输出速度 (TPS)
              </span>
              <span className="su-metric-value">{formatTps(telemetry.outputTps)}</span>
            </div>

            <div className="su-metric-cell">
              <span className="su-metric-label">费用</span>
              <button
                type="button"
                className="su-metric-cost-btn"
                title={costTooltip}
                onClick={() => store.toggleCurrency()}
              >
                <span>{mainCostLabel}</span>
                {telemetry.subagentCount > 0 && (
                  <span className="su-subagent-tag">+{telemetry.subagentCount}子代理</span>
                )}
              </button>
            </div>

            <div className="su-metric-cell">
              <span className="su-metric-label">缓存命中</span>
              <span className="su-metric-value">
                {telemetry.cacheHitPercent !== null ? `${telemetry.cacheHitPercent}%` : "—"}
              </span>
            </div>
          </div>
        </div>
      )}
    </span>
  );
}
