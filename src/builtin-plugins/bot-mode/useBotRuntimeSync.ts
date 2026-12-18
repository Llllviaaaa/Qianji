import { useEffect } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { useBotRpcService, useFrontendService, type BotRpcClient } from "@qianji/client";
import { applyScheduleRunNotification, applyScheduleTaskNotification } from "./botScheduleStore";
import { needsBotSnapshot, refreshBotSnapshot, suspendBotFeatures, withdrawAccount, withdrawBotFeature, withdrawConnector } from "./botFeatureRpc";
import { activeBotId } from "./botRoster";
import { providerForPlugin } from "./botAccountConnectors";
import { connectorKey } from "./botConnectorPlugins";
import { featureName, featuresOf } from "./botFeatures";
import { botDataStore, FALLBACK_BOT_SNAPSHOT, patchBotUi, useBotController } from "./botStore";
import { holdSharedSubscription } from "./sharedSubscription";

const seen = new Set<string>();

export function subscribeBotRuntime(
  rpc: BotRpcClient,
  refresh: () => Promise<void>,
  navigation: Pick<NonNullable<ReturnType<typeof useFrontendService<"navigationService">>>, "showToast"> | undefined,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let running = false;
  let queued = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let delay = 1000;
  const schedule = () => {
    if (stopped) return;
    if (running) { queued = true; return; }
    if (timer !== undefined) return;
    timer = setTimeout(async () => {
      timer = undefined;
      running = true;
      try {
        await refresh();
        clearTimeout(retry);
        if (needsBotSnapshot() && !stopped && rpc.getSnapshot?.().connected) {
          retry = setTimeout(schedule, delay);
          delay = Math.min(30000, delay * 2);
        } else delay = 1000;
      } finally {
        running = false;
        if (queued) { queued = false; schedule(); }
      }
    }, 50);
  };
  let offTasks: (() => void) | undefined;
  const syncTasks = () => {
    const enabled = featuresOf(botDataStore.get()).schedule;
    if (enabled === Boolean(offTasks)) return;
    if (!enabled) {
      offTasks?.();
      offTasks = undefined;
      return;
    }
    const task = rpc.onNotification("schedule/task", applyScheduleTaskNotification);
    const run = rpc.onNotification("schedule/run", applyScheduleRunNotification);
    offTasks = () => { task(); run(); };
  };
  const connectionChanged = () => {
    if (rpc.getSnapshot().connected) schedule();
    else suspendBotFeatures();
  };
  if (botDataStore.get() === FALLBACK_BOT_SNAPSHOT) suspendBotFeatures();
  syncTasks();
  schedule();
  const off = [
    botDataStore.subscribe(syncTasks),
    rpc.subscribe?.(connectionChanged) ?? (() => {}),
    () => offTasks?.(),
    rpc.onNotification("bot/updated", event => {
      if ((event?.reason === "feature-unmounted" || event?.reason === "connector-unmounted") && typeof event.pluginId === "string") {
        const key = featureName(event.pluginId);
        if (key) withdrawBotFeature(key);
        const connector = connectorKey(event.pluginId);
        if (connector) withdrawConnector(connector);
        const account = providerForPlugin(event.pluginId);
        if (account) withdrawAccount(account);
      }
      // Another Bot's news shows on its row in the sidebar.
      if (typeof event?.botId === "string" && event.botId !== activeBotId()) return;
      schedule();
    }),
    rpc.onNotification("plugin/changed", () => {
      if (running) void refreshBotSnapshot(rpc);
      schedule();
    }),
    rpc.onNotification("mcp/changed", (payload) => {
      if (Array.isArray(payload?.servers)) patchBotUi({ mcpStatus: payload.servers });
      else schedule();
    }),
    rpc.onNotification("bot/desktopNotification", (payload) => {
      if (!payload?.title || (payload.id && seen.has(payload.id))) return;
      if (payload.id) {
        seen.add(payload.id);
        if (seen.size > 128) seen.delete(seen.values().next().value ?? "");
      }
      schedule();
      navigation?.showToast(payload.title + "：" + payload.body, payload.urgency === "urgent" ? "warning" : "info");
      if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
        try {
          const note = new Notification(payload.title, { body: payload.body, tag: payload.id });
          note.onclick = () => window.focus?.();
        } catch {
          // An embedded webview may expose Notification without supporting the constructor.
        }
      }
    }),
  ];
  return () => {
    stopped = true;
    clearTimeout(timer);
    clearTimeout(retry);
    for (const dispose of off) dispose();
  };
}

// The stage and the Bot's Settings pages hold the global subscriptions. Child controllers expose actions only.
export function useBotRuntimeSync(ctx?: Context) {
  const rpc = useBotRpcService(ctx);
  const navigation = useFrontendService("navigationService", ctx);
  const { refresh } = useBotController(ctx);
  // The stage and the Bot pages in Settings share one subscription.
  useEffect(
    () => rpc && holdSharedSubscription(rpc, "bot-runtime", () => subscribeBotRuntime(rpc, refresh, navigation)),
    [rpc, refresh, navigation],
  );
}
