import type { BotConnectorPluginKey, BotConnectorTestKind, BotSnapshotResult } from "@qianji/protocol";
import { untilUnmount } from "./bot-features.ts";
import { buildDefaultConnectorsConfig } from "./defaults.ts";
import type { BotStateStore } from "./store.ts";

export async function testBotConnector(
  store: BotStateStore, kind: BotConnectorTestKind | "gmail" | "google_calendar", dedicated?: AbortSignal,
): Promise<{ ok: boolean; message: string; snapshot: BotSnapshotResult }> {
  dedicated?.throwIfAborted();
  const patrol = kind === "processes" ? store.features.require("patrol") : undefined;
  const hub = store.connectorsHub;
  const st = await store.ensureLoaded();
  const cfg = st.connectorConfigs ?? buildDefaultConnectorsConfig();
  const google = kind === "gmail" || kind === "google_calendar";
  const owner = google ? hub.native.google?.signal : dedicated ?? hub.native.diagnosticSignal(kind, cfg);
  if (!owner && kind !== "meetings_im" && kind !== "github") {
    return { ok: false, message: "连接器插件未启用", snapshot: await store.snapshot() };
  }
  const signal = owner && patrol ? AbortSignal.any([owner, patrol]) : owner ?? patrol;
  signal?.throwIfAborted();
  const result = await untilUnmount(signal, hub.testConnector(kind, st, (source) => store.getConnectorSecrets(source), dedicated, signal));
  signal?.throwIfAborted();
  store.persist();
  return { ...result, snapshot: await store.snapshot() };
}

export async function syncGoogleAccount(store: BotStateStore, id: "gmail" | "calendar"): Promise<void> {
  const hub = store.connectorsHub;
  const signal = hub.native.google?.signal;
  if (!signal) throw new Error("Google Workspace 插件未启用");
  const st = await store.ensureLoaded();
  signal.throwIfAborted();
  await untilUnmount(signal, hub.collectDelta(st, {}, Date.now(), signal, id === "gmail" ? "gmail" : "google_calendar"));
  signal.throwIfAborted();
  store.persist();
}

export async function toggleBotConnector(store: BotStateStore, id: string): Promise<void> {
  const st = await store.ensureLoaded();
  const key = id === "custom-webhook" ? "custom_webhook" : id;
  const native = store.connectorsHub.native;
  if (Object.hasOwn(native.availability(), key) && !native.active(key as BotConnectorPluginKey)) {
    throw new Error("连接器插件未启用");
  }
  const target = st.connectors.find(item => item.id === id);
  if (target) { target.enabled = !target.enabled; store.persist(); }
}
