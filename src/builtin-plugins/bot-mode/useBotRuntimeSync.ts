import { useEffect } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { useBotRpcService, useFrontendService, type BotRpcClient } from "@qianji/client";
import { applyScheduleRunNotification, applyScheduleTaskNotification } from "./botScheduleStore";
import { patchBotUi, useBotController } from "./botStore";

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
  const schedule = () => {
    if (stopped) return;
    if (running) { queued = true; return; }
    if (timer !== undefined) return;
    timer = setTimeout(async () => {
      timer = undefined;
      running = true;
      try {
        await refresh();
      } finally {
        running = false;
        if (queued) { queued = false; schedule(); }
      }
    }, 50);
  };
  schedule();
  const off = [
    rpc.onNotification("bot/updated", schedule),
    rpc.onNotification("plugin/changed", schedule),
    rpc.onNotification("mcp/changed", (payload) => {
      if (Array.isArray(payload?.servers)) patchBotUi({ mcpStatus: payload.servers });
      else schedule();
    }),
    rpc.onNotification("schedule/task", applyScheduleTaskNotification),
    rpc.onNotification("schedule/run", applyScheduleRunNotification),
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
    for (const dispose of off) dispose();
  };
}

// Only BotStage owns the global subscriptions. Child controllers expose actions only.
export function useBotRuntimeSync(ctx?: Context) {
  const rpc = useBotRpcService(ctx);
  const navigation = useFrontendService("navigationService", ctx);
  const { refresh } = useBotController(ctx);
  useEffect(() => rpc && subscribeBotRuntime(rpc, refresh, navigation), [rpc, refresh, navigation]);
}
