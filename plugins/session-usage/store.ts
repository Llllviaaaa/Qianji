import { callHostRpc, getActiveSessionSnapshot } from "@qianji/client";
import type {
  NormalizedClientConfig,
  SessionUsageClientConfig,
  SessionUsageInspectResult,
  SessionUsageStoreState,
  UsageCurrency,
} from "./formatters.ts";

const CURRENCY_OVERRIDE_KEY = "qianji-plugin:session-usage:currency";
const HOVER_LEAVE_DELAY_MS = 180;

function readCurrencyOverride(): UsageCurrency | null {
  try {
    const raw = window.localStorage.getItem(CURRENCY_OVERRIDE_KEY);
    if (raw === "CNY" || raw === "USD") return raw;
    return null;
  } catch {
    return null;
  }
}

function writeCurrencyOverride(next: UsageCurrency | null): void {
  try {
    if (next === null) {
      window.localStorage.removeItem(CURRENCY_OVERRIDE_KEY);
    } else {
      window.localStorage.setItem(CURRENCY_OVERRIDE_KEY, next);
    }
  } catch {
    // Ignore restricted webview storage errors.
  }
}

function normalizeConfig(raw: SessionUsageClientConfig = {}): NormalizedClientConfig {
  const rate = typeof raw.usdToCnyRate === "number" && Number.isFinite(raw.usdToCnyRate) && raw.usdToCnyRate > 0
    ? raw.usdToCnyRate
    : 7.25;
  return {
    currency: raw.currency === "USD" ? "USD" : "CNY",
    usdToCnyRate: rate,
    showCostInToolbar: raw.showCostInToolbar !== false,
    triggerMode: raw.triggerMode === "click" ? "click" : "hover",
  };
}

export class SessionUsageUiStore {
  private state: SessionUsageStoreState;
  private readonly listeners = new Set<() => void>();
  private hoverCloseTimer: number | null = null;
  private refreshTimer: number | null = null;
  private tickTimer: number | null = null;
  private fetchSeq = 0;
  private disposed = false;

  constructor(initialConfig: SessionUsageClientConfig) {
    this.state = {
      config: normalizeConfig(initialConfig),
      currencyOverride: readCurrencyOverride(),
      variant: "follow-up",
      slotCwd: "",
      hovered: false,
      pinned: false,
      nowMs: Date.now(),
      data: null,
      lastFetchedAt: 0,
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): SessionUsageStoreState => this.state;

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  effectiveCurrency(): UsageCurrency {
    return this.state.currencyOverride ?? this.state.config.currency;
  }

  toggleCurrency(): void {
    const current = this.effectiveCurrency();
    const next: UsageCurrency = current === "CNY" ? "USD" : "CNY";
    const nextOverride = next === this.state.config.currency ? null : next;
    writeCurrencyOverride(nextOverride);
    this.state = { ...this.state, currencyOverride: nextOverride };
    this.emit();
  }

  setSlotContext(variant: "task-start" | "follow-up", cwd: string): void {
    if (this.state.variant === variant && this.state.slotCwd === cwd) return;
    this.state = {
      ...this.state,
      variant,
      slotCwd: cwd,
    };
    this.emit();
    this.scheduleRefresh(20);
  }

  onSurfaceEnter = (): void => {
    if (this.hoverCloseTimer !== null) {
      window.clearTimeout(this.hoverCloseTimer);
      this.hoverCloseTimer = null;
    }
    if (this.state.config.triggerMode !== "hover") return;
    if (!this.state.hovered) {
      this.state = { ...this.state, hovered: true, nowMs: Date.now() };
      this.emit();
    }
    if (Date.now() - this.state.lastFetchedAt > 1_500) {
      this.scheduleRefresh(0);
    }
  };

  onSurfaceLeave = (): void => {
    if (this.hoverCloseTimer !== null) {
      window.clearTimeout(this.hoverCloseTimer);
    }
    this.hoverCloseTimer = window.setTimeout(() => {
      this.hoverCloseTimer = null;
      if (this.state.hovered) {
        this.state = { ...this.state, hovered: false };
        this.emit();
      }
    }, HOVER_LEAVE_DELAY_MS);
  };

  togglePinned = (): void => {
    const nextPinned = !this.state.pinned;
    this.state = {
      ...this.state,
      pinned: nextPinned,
      hovered: nextPinned ? this.state.hovered : false,
      nowMs: Date.now(),
    };
    this.emit();
    if (nextPinned) {
      this.scheduleRefresh(0);
    }
  };

  pinOpen = (): void => {
    this.state = {
      ...this.state,
      pinned: true,
      nowMs: Date.now(),
    };
    this.emit();
    this.scheduleRefresh(0);
  };

  closeAll = (): void => {
    if (!this.state.pinned && !this.state.hovered) return;
    this.state = {
      ...this.state,
      pinned: false,
      hovered: false,
    };
    this.emit();
  };

  syncLiveTicker(appStreaming: boolean): void {
    const shouldTick = appStreaming || Boolean(this.state.data?.telemetry.isRunning);
    if (shouldTick && this.tickTimer === null && !this.disposed) {
      this.tickTimer = window.setInterval(() => {
        this.state = { ...this.state, nowMs: Date.now() };
        this.emit();
      }, 1_000);
    } else if (!shouldTick && this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  scheduleRefresh(delayMs = 80): void {
    if (this.disposed) return;
    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      void this.refreshNow();
    }, Math.max(0, delayMs));
  }

  async refreshNow(): Promise<void> {
    if (this.disposed) return;
    const seq = ++this.fetchSeq;
    const app = getActiveSessionSnapshot();
    const isTaskStart = this.state.variant === "task-start";
    const effectiveSessionId = isTaskStart ? undefined : (app.sessionId ?? undefined);
    const effectiveCwd = (isTaskStart ? (this.state.slotCwd || app.cwd) : (app.cwd || this.state.slotCwd)) || undefined;
    const model = app.model;

    try {
      const result = await callHostRpc<SessionUsageInspectResult>("sessionUsage.inspect", {
        ...(effectiveSessionId ? { sessionId: effectiveSessionId } : {}),
        ...(effectiveCwd ? { cwd: effectiveCwd } : {}),
        ...(model?.provider ? { provider: model.provider } : {}),
        ...(model?.id ? { model: model.id } : {}),
        ...(typeof model?.contextWindow === "number" && model.contextWindow > 0
          ? { contextWindowHint: model.contextWindow }
          : {}),
      });
      if (this.disposed || seq !== this.fetchSeq) return;
      this.state = {
        ...this.state,
        data: result,
        nowMs: Date.now(),
        lastFetchedAt: Date.now(),
      };
      this.syncLiveTicker(getActiveSessionSnapshot().isStreaming);
      this.emit();
    } catch {
      // Host may still be booting or reconnecting; keep existing snapshot gracefully.
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.hoverCloseTimer !== null) {
      window.clearTimeout(this.hoverCloseTimer);
      this.hoverCloseTimer = null;
    }
    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.listeners.clear();
  }
}
