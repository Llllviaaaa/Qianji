/**
 * Client entry for `session-usage` (`会话用量与上下文统计`).
 *
 * Renders the DSH-style live session & context usage status cluster in the
 * Composer bottom-right toolbar + floating telemetry popover card:
 * - Toolbar left of ModelPicker (`before-model`): Session cumulative cost pill
 *   (e.g. `¥190.2`, including child subagents when present).
 * - Toolbar right of ModelPicker (`after-model`): Circular progress arc + context
 *   window percentage pill (e.g. `[ring] 15%`).
 * - Floating popover card + `/usage` slash interceptor.
 */
import type { Context } from "@deepseek-ai/cordis";
import { getActiveSessionSnapshot, subscribeSessionActivity } from "@qianji/client";
import {
  formatApproxTokens,
  formatContextCapacity,
  formatCurrencyAmount,
  formatDuration,
  formatTps,
  formatTtft,
  type SessionUsageClientConfig,
  type SessionUsageInspectResult,
  type UsageCurrency,
} from "./formatters.ts";
import { CostToolbarPill, RingAndPopoverStatus } from "./popover.tsx";
import { SessionUsageUiStore } from "./store.ts";
import { SESSION_USAGE_CSS } from "./styles.ts";

export const name = "session-usage-client";
export const inject = ["slots", "composerService", "styles"];

export {
  formatApproxTokens,
  formatContextCapacity,
  formatCurrencyAmount,
  formatDuration,
  formatTps,
  formatTtft,
};

export type {
  SessionUsageClientConfig,
  SessionUsageInspectResult,
  UsageCurrency,
};

export function apply(ctx: Context, rawConfig: SessionUsageClientConfig = {}): void {
  const uiStore = new SessionUsageUiStore(rawConfig);
  ctx.styles.inject(SESSION_USAGE_CSS, "session-usage");

  ctx.effect(() => {
    const offActivity = subscribeSessionActivity((session) => {
      uiStore.syncLiveTicker(session.isStreaming);
      uiStore.scheduleRefresh(session.isStreaming ? 140 : 50);
    });

    uiStore.syncLiveTicker(getActiveSessionSnapshot().isStreaming);
    uiStore.scheduleRefresh(30);

    return () => {
      offActivity();
      uiStore.dispose();
    };
  });

  ctx.slots.register("composer.status", {
    id: "session-usage:cost",
    order: 20,
    component: ({ position, isolated, cwd = "", sessionFile = null, variant }) =>
      position === "before-model" && !isolated ? (
        <CostToolbarPill store={uiStore} slotContext={{ cwd, sessionFile, variant }} />
      ) : null,
  });

  ctx.slots.register("composer.status", {
    id: "session-usage:ring",
    order: 20,
    component: ({ position, isolated, cwd = "", sessionFile = null, variant }) =>
      position !== "before-model" && !isolated ? (
        <RingAndPopoverStatus store={uiStore} slotContext={{ cwd, sessionFile, variant }} />
      ) : null,
  });

  ctx.composerService.registerSlashInterceptor({
    id: "session-usage:slash",
    order: 20,
    onSlashCommand: (cmdName, rawArgs) => {
      const lower = cmdName.toLowerCase();
      if (lower !== "usage" && lower !== "session-usage") return false;
      if (rawArgs.trim().toLowerCase() === "print") {
        // Fall through to Host `/usage` command so it prints Markdown into the chat transcript.
        return false;
      }
      uiStore.pinOpen();
      return true;
    },
  });
}

export default {
  name,
  inject,
  apply,
};
