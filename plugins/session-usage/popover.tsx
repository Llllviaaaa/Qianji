import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { ArrowUpDown, Settings2 } from "lucide-react";
import { openSettingsPage, useActiveSession, useNavigationState, type WorkbenchSlotContext } from "@qianji/client";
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

  const currency = snapshot.config.currency;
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
      aria-label={title}
      aria-haspopup="dialog"
      aria-expanded={isOpen}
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

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const settingsOpen = useNavigationState()?.settingsOpen === true;
  const isOpen = !settingsOpen && (snapshot.hovered || snapshot.pinned);

  useEffect(() => {
    if (settingsOpen) store.closeAll();
  }, [settingsOpen, store]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const trigger = triggerRef.current;
    if (!isOpen || !panel || !trigger) return;
    // The toolbar and its siblings clip or paint over absolutely positioned children.
    // Keep the panel inside the plugin scope and put it in the browser's top layer.
    panel.showPopover?.();
    const place = () => {
      const anchor = trigger.getBoundingClientRect();
      const scale = panel.getBoundingClientRect().width / panel.offsetWidth || 1;
      const margin = 8 * scale;
      panel.style.maxWidth = `${Math.max(0, window.innerWidth - 2 * margin) / scale}px`;
      const below = window.innerHeight - anchor.bottom - margin - 26 * scale;
      const above = anchor.top - margin - 38 * scale;
      const height = (panel.scrollHeight + 2) * scale;
      const placeAbove = variant === "task-start" ? below < height && above > below : above >= height || above > below;
      panel.style.maxHeight = `${Math.max(0, placeAbove ? above : below) / scale}px`;
      const box = panel.getBoundingClientRect();
      const left = Math.max(margin, Math.min(anchor.right - box.width, window.innerWidth - box.width - margin));
      const top = placeAbove ? anchor.top - margin - box.height : anchor.bottom + margin;
      panel.style.left = `${left / scale}px`;
      panel.style.top = `${top / scale}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    observer.observe(trigger);
    const outside = (event: Event) => {
      if (event.target instanceof Element && event.target.closest("[data-session-usage-root]")) return;
      store.closeAll();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        if (panel.contains(document.activeElement)) trigger.focus({ preventScroll: true });
        store.closeAll();
      }
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("focusin", outside, true);
    window.addEventListener("scroll", outside, true);
    window.addEventListener("resize", place);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("focusin", outside, true);
      window.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("keydown", onKeyDown, true);
      panel.hidePopover?.();
    };
  }, [isOpen, store, variant]);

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

  const currency = snapshot.currencyOverride ?? snapshot.config.currency;
  const currencyName = currency === "CNY" ? "人民币" : "美元";
  const swapCurrency = currency === "CNY" ? "临时查看美元" : "临时查看人民币";
  const rate = snapshot.config.usdToCnyRate;
  const mainCostLabel = data.hasSession || telemetry.costUsd > 0
    ? formatCurrencyAmount(telemetry.costUsd, currency, rate)
    : "—";
  const totalCostLabel = formatCurrencyAmount(telemetry.totalCostUsd, currency, rate);
  const displayCost = telemetry.subagentCount > 0 ? totalCostLabel : mainCostLabel;
  const costTooltip = telemetry.subagentCount > 0
    ? `主会话 ${mainCostLabel} · 含 ${telemetry.subagentCount} 个子代理合计 ${totalCostLabel}`
    : `输入 ${data.tokens.inputTokens.toLocaleString()} / 缓存读取 ${data.tokens.cacheReadTokens.toLocaleString()} / 输出 ${data.tokens.outputTokens.toLocaleString()}`;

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
        ref={triggerRef}
        data-session-usage-ring=""
        aria-haspopup="dialog"
        title="查看用量与费用"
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
          className="su-popover"
          ref={panelRef}
          popover="manual"
          onFocus={() => { if (!snapshot.pinned) store.pinOpen(); }}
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
              <span className="su-metric-label" title="从发送到开始回复的平均等待时间 (TTFT)">
                首字等待
              </span>
              <span className="su-metric-value">{formatTtft(telemetry.avgTtftMs)}</span>
            </div>

            <div className="su-metric-cell">
              <span className="su-metric-label" title="平均每秒生成的 token 数 (TPS)">
                输出速度
              </span>
              <span className="su-metric-value">{formatTps(telemetry.outputTps)}</span>
            </div>

            <div className="su-metric-cell">
              <span className="su-metric-label">费用 · {currencyName}</span>
              <button
                type="button"
                className="su-metric-cost-btn"
                title={swapCurrency + "，关闭面板后恢复 · " + costTooltip}
                aria-label={swapCurrency + "，当前" + displayCost}
                onClick={() => store.toggleCurrency()}
              >
                <span>{displayCost}</span>
                <ArrowUpDown size={12} aria-hidden="true" />
              </button>
            </div>

            <div className="su-metric-cell">
              <span className="su-metric-label">缓存命中</span>
              <span className="su-metric-value">
                {telemetry.cacheHitPercent !== null ? `${telemetry.cacheHitPercent}%` : "—"}
              </span>
            </div>
            <button
              className="su-settings"
              type="button"
              onClick={() => {
                store.closeAll();
                openSettingsPage("plugin:feature:active:session-usage");
              }}
            >
              <Settings2 size={14} aria-hidden="true" />
              费用设置
            </button>
          </div>
        </div>
      )}
    </span>
  );
}
