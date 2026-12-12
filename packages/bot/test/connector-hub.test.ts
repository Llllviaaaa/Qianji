import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import { setImmediate } from "node:timers/promises";
import type { BotConnectorPluginKey, PendingBotApproval } from "@qianji/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindConnectorSource, executeConnectorApproval } from "../src/approval-binding.ts";
import type { ConnectorSecrets } from "../src/connectors/connector-provider.ts";
import { BotSecretVault } from "../src/store-proactive.ts";
import { createConnectorHub } from "../src/connector-plugins.ts";
import { connectorFactories } from "../src/connectors/standard-providers.ts";
import * as email from "../src/connectors/email-connector.ts";
import { buildDefaultBotState } from "../src/defaults.ts";
import { McpOAuthTokenStore } from "../src/mcp-oauth-store.ts";
import type { NativeGoogle } from "../src/native-connector-plugins.ts";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function fixture(managed = true) {
  const hub = createConnectorHub(async () => [{ name: "Code", title: "fixture", pid: 1 }], managed);
  const state = buildDefaultBotState({ mainSessionId: "fixture", defaultCwd: "." });
  hub.ensureConfig(state);
  const cfg = state.connectorConfigs;
  if (!cfg) throw new Error("Missing defaults");
  cfg.processSensor.lateNightCareEnabled = false;
  function mount(key: BotConnectorPluginKey) {
    const owner = new AbortController();
    hub.mount(key, owner.signal, connectorFactories[key]);
    return owner;
  }
  const vault = new BotSecretVault();
  async function approve(item: PendingBotApproval, secrets: ConnectorSecrets) {
    const store = { connectorsHub: hub, vault, getConnectorSecrets: async () => secrets };
    const { sign } = await bindConnectorSource(store, state, item);
    if (!sign) throw new Error("Missing signer");
    item.connectorBinding = sign(item);
    state.pendingApprovals.push(item);
    return () => executeConnectorApproval(store, state, item);
  }
  return { state, hub, cfg, mount, approve };
}

function draft(kind: PendingBotApproval["kind"], connectorSource?: PendingBotApproval["connectorSource"]): PendingBotApproval {
  return {
    id: "fixture", kind, connectorSource, recipient: "fixture@example.invalid", title: "title", draftBody: "draft",
    commandSignature: "fixture", summary: "summary", createdAt: Date.now(), expiresAt: Date.now() + 10_000,
  };
}

const letter: email.FetchedEmail = {
  uid: "1", sender: "sender", replyTo: "author@example.invalid", dateHeader: "", subject: "hello",
  preview: "body", fullBody: "body", receivedAt: 1,
};

describe("connector lifetimes", () => {
  it("dispatches by the mounted provider, without looking up a default implementation for a known ID", async () => {
    const { hub, state } = fixture();
    const first = new AbortController();
    const read = vi.fn(() => ({ message: "adapter-A" }));
    hub.mount("slack", first.signal, () => ({ read }));
    expect(await hub.testConnector("slack", state, {})).toEqual({ ok: true, message: "adapter-A" });
    first.abort();
    expect((await hub.testConnector("slack", state, {})).ok).toBe(false);
    const next = new AbortController();
    hub.mount("slack", next.signal, () => ({ read: () => ({ message: "adapter-B" }) }));
    expect(await hub.testConnector("slack", state, {})).toEqual({ ok: true, message: "adapter-B" });
    next.abort();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("keeps standalone diagnostics and resets sensor data on managed unload", async () => {
    const direct = fixture(false);
    expect((await direct.hub.testConnector("processes", direct.state, {})).ok).toBe(true);
    expect(direct.state.awareness?.busyState).toBe("deep-focus");
    expect((await direct.hub.testConnector("slack", direct.state, { slackWebhook: "https://fixture.invalid" })).ok).toBe(true);
    const { hub, state, cfg, mount } = fixture();
    cfg.processSensor.watchedProcesses = ["Code"];
    const sensor = mount("processes");
    await hub.collectDelta(state, {});
    expect(state.awareness).toMatchObject({ busyState: "deep-focus", activeWindowTitle: "fixture", runningWatched: ["Code"] });
    sensor.abort();
    expect(state.awareness).toMatchObject({ busyState: "normal", runningWatched: [] });
    expect(state.awareness?.activeWindowTitle).toBeUndefined();
    expect((await hub.testConnector("processes", state, {})).ok).toBe(false);
  });

  it("discards a completed Telegram read if its plugin is reloaded while a sibling is pending", async () => {
    const { hub, state, cfg, mount } = fixture();
    const chat = mount("telegram");
    const calendar = mount("calendar");
    cfg.meetingsIm.telegramEnabled = true;
    cfg.meetingsIm.telegramApiBase = "https://fixture.invalid";
    cfg.calendar.enabled = true;
    cfg.calendar.icsUrl = "https://fixture.invalid/wait";
    const requests: string[] = [];
    let cancelled = false;
    const fetchMock = vi.fn(async (input: string, init: RequestInit) => {
      if (input.endsWith("/wait")) {
        init.signal?.addEventListener("abort", () => { cancelled = true; });
        return new Promise<Response>(() => {});
      }
      requests.push(input);
      return Response.json({ ok: true, result: [{ update_id: 77, message: { text: "test", chat: { id: 1 } } }] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const pending = hub.collectDelta(state, { telegramToken: "mock" });
    await setImmediate();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    chat.abort();
    const restored = mount("telegram");
    calendar.abort();
    const late = await pending;
    expect(cancelled).toBe(true);
    expect(late.newTelegramMsgs).toEqual([]);
    expect(late.owners).toBeUndefined();
    expect(late.observedMessages).toBeUndefined();
    expect(cfg.meetingsIm.lastSyncAt).toBeUndefined();
    expect(cfg.calendar.lastError).toBeUndefined();
    const fresh = await hub.collectDelta(state, { telegramToken: "mock" });
    expect(fresh.newTelegramMsgs).toHaveLength(1);
    expect(fresh.owners?.[0]).toBe(restored.signal);
    restored.abort();
    expect(fresh.owners?.[0].aborted).toBe(true);
    expect(requests[1]).not.toContain("offset=");
  });

  it("does not silently change mailbox or calendar and keeps explicit Google sync separate", async () => {
    const { hub, state, cfg, mount } = fixture();
    const imap = mount("email");
    const ics = mount("calendar");
    const oauthStore = new McpOAuthTokenStore(() => undefined);
    await oauthStore.saveStaticBearer("gmail", "synthetic");
    await oauthStore.saveStaticBearer("calendar", "synthetic");
    const google = {
      oauthStore, signal: new AbortController().signal, googleOAuthVaultServerId: (id) => id,
      syncGmailMessages: vi.fn(async () => [letter]),
      syncGoogleCalendarToday: vi.fn(async () => ({ freeBlocks: [], conflicts: [], todayEvents: [], upcomingSoon: [] })),
      sendGmailMessage: vi.fn(async () => ({ messageId: "unused" })),
      syncCalendarViaMcp: vi.fn(), syncGmailViaMcp: vi.fn(),
    } satisfies NativeGoogle;
    hub.native.google = google;
    const local = vi.spyOn(email, "fetchRecentEmails").mockResolvedValue([letter]);
    const smtp = vi.spyOn(email, "sendSmtpEmail").mockResolvedValue(undefined);
    cfg.email.enabled = cfg.calendar.enabled = true;
    expect((await hub.collectDelta(state, {}, Date.now(), undefined, "email")).emailSource).toBe("email");
    expect(local).toHaveBeenCalledOnce();
    imap.abort();
    ics.abort();
    expect((await hub.testConnector("email", state, {})).ok).toBe(false);
    expect((await hub.testConnector("calendar", state, {})).ok).toBe(false);
    expect((await hub.collectDelta(state, {})).newEmails).toEqual([]);
    expect(google.syncGmailMessages).not.toHaveBeenCalled();
    expect(google.syncGoogleCalendarToday).not.toHaveBeenCalled();
    const gmail = await hub.collectDelta(state, {}, Date.now(), undefined, "gmail");
    expect(gmail.emailSource).toBe("gmail");
    expect(gmail.observedMessages?.[0]?.id).toBe("mail-gmail-oauth:1");
    await hub.collectDelta(state, {}, Date.now(), undefined, "google_calendar");
    expect(google.syncGoogleCalendarToday).toHaveBeenCalledOnce();
    expect(local).toHaveBeenCalledOnce();
    const send = (source?: "email" | "gmail") => hub.executeApprovedOutbound(draft("send-email", source), state, {});
    await expect(send("email")).rejects.toThrow("未启用");
    cfg.email.enabled = false;
    await expect(send("email")).rejects.toThrow();
    await expect(send()).rejects.toThrow();
    const second = mount("email");
    expect((await hub.testConnector("email", state, {}, second.signal)).message).toContain("IMAP");
    expect(local).toHaveBeenCalledTimes(2);
    expect(google.syncGmailMessages).toHaveBeenCalledOnce();
    expect((await hub.testConnector("email", state, {})).message).toContain("Gmail");
    cfg.email.enabled = true;
    await expect(send("gmail")).rejects.toThrow();
    expect(google.sendGmailMessage).not.toHaveBeenCalled();
    expect(smtp).not.toHaveBeenCalled();
  });

  it("dispatches each approved write only to its own mounted provider", async () => {
    const { hub, state, cfg, mount, approve } = fixture();
    if (!cfg.notion || !cfg.slack || !cfg.customWebhook) throw new Error("Missing settings");
    Object.assign(cfg.meetingsIm, { telegramEnabled: true, telegramApiBase: "https://fixture.invalid", feishuEnabled: true });
    Object.assign(cfg.notion, { enabled: true, apiBase: "https://fixture.invalid", permission: "ask-write" });
    cfg.slack.enabled = true;
    Object.assign(cfg.customWebhook, { enabled: true, endpointUrl: "https://fixture.invalid/custom" });
    const credentials = {
      telegramToken: "fake", feishuWebhook: "https://fixture.invalid/feishu", slackWebhook: "https://fixture.invalid/slack",
      notionToken: "fake", customWebhookToken: "fake",
    };
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(new URL(url).pathname);
      return Response.json({ ok: true });
    }));
    const actions = [
      ["telegram", "send-telegram", "/botfake/sendMessage"], ["feishu", "send-feishu", "/feishu"],
      ["notion", "notion-page", "/pages"], ["slack", "send-slack", "/slack"],
      ["custom_webhook", "trigger-webhook", "/custom"],
    ] as const;
    for (const [source, kind, endpoint] of actions) {
      const owner = mount(source);
      const item = draft(kind, source);
      const attempt = await approve(item, credentials);
      await expect(hub.executeApprovedOutbound(item, state, credentials)).rejects.toThrow("未经验证");
      await attempt();
      expect(calls.splice(0)).toEqual([endpoint]);
      owner.abort();
      await expect(attempt()).rejects.toThrow("未启用");
      expect(calls).toEqual([]);
    }
  });

  it("closes a pending local SMTP connection when its owner unmounts", async () => {
    const { cfg, mount, approve } = fixture();
    const owner = mount("email");
    const server = createServer(); // The fixture never sends a greeting, so no credentials or message can be submitted.
    let client: Socket | undefined;
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("Expected a loopback port");
      Object.assign(cfg.email, {
        enabled: true, emailAddress: "sender@example.invalid", smtpHost: "127.0.0.1", smtpTls: false, smtpPort: addr.port,
      });
      const incoming = once(server, "connection");
      const send = await approve(draft("send-email", "email"), {});
      const result = expect(send()).rejects.toMatchObject({
        name: "AbortError",
      });
      const [socket] = await incoming;
      client = socket as Socket;
      const closed = once(client, "close");
      owner.abort();
      await result;
      await closed;
      expect(client.bytesRead).toBe(0);
    } finally {
      owner.abort();
      client?.destroy();
      server.close();
    }
  });

  it("cancels approved outbound work and rejects old attempts after unmount", async () => {
    const { cfg, mount, approve } = fixture();
    const slack = mount("slack");
    if (!cfg.slack) throw new Error("Missing Slack config");
    cfg.slack.enabled = true;
    const signals: AbortSignal[] = [];
    const outbound = vi.fn((_url: string, init: RequestInit) => {
      if (init.signal) signals.push(init.signal);
      return new Promise<Response>(() => {});
    });
    vi.stubGlobal("fetch", outbound);
    const send = await approve(draft("send-slack", "slack"), { slackWebhook: "https://fixture.invalid" });
    const stopped = expect(send()).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(outbound).toHaveBeenCalledOnce());
    slack.abort();
    await stopped;
    expect(signals[0].aborted).toBe(true);
    await expect(send()).rejects.toThrow("未启用");
    mount("slack");
    cfg.slack.permission = "read-only";
    await expect(send()).rejects.toThrow("read-only");
    expect(outbound).toHaveBeenCalledOnce();
  });
});
