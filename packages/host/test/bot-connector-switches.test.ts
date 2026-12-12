import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LlmRequest, StreamChunk } from "@qianji/llm";
import {
  BOT_CONNECTOR_PLUGIN_IDS as ids, errorMessage,
  type BotConnectorPluginKey, type BotSnapshotResult, type McpServerConfig,
} from "@qianji/protocol";
import { describe, expect, it, vi } from "vitest";
import { ProcessSensor, type ProcessSampleResult } from "../../bot/src/connectors/process-sensor.ts";
import { deferred, setup } from "./bot-feature-fixture.ts";

type Fixture = Awaited<ReturnType<typeof setup>>;
type Diagnostic = { ok: boolean; message: string };
const keys = Object.keys(ids) as BotConnectorPluginKey[];
const method = (key: BotConnectorPluginKey) => "bot.connector." + key + ".test";
const snapshot = (h: Fixture) => h.call("bot.getSnapshot") as Promise<BotSnapshotResult>;
const diagnostic = (h: Fixture, key: BotConnectorPluginKey) => h.call(method(key)) as Promise<Diagnostic>;
const legacy = (h: Fixture, kind: BotConnectorPluginKey | "meetings_im") =>
  h.call("bot.connector.test", { kind }) as Promise<Diagnostic>;
const disabled = /未启用|已停用|已禁用|已关闭/;
const server = (id: string): McpServerConfig => ({
  id, name: id, enabled: false, transport: "http", url: "https://fixture.invalid/mcp",
  command: "", args: [], cwd: "", env: {}, headers: {}, trustedReadOnly: true, inheritEnvironment: false,
});

// Real Cordis Host, real persistence and RPC handlers. The only external boundary here is stubbed.
// Credentials, transcripts, server configs and approvals are synthetic and scoped to the fixture.
async function isolatedBot() {
  const network = vi.fn(async (_url: string, _options?: RequestInit): Promise<Response> => {
    throw new Error("Unexpected network request");
  });
  vi.stubGlobal("fetch", network);
  const h = await setup();
  await h.call("bot.configure", { pacing: { heartbeatEnabled: false }, processSensor: { enabled: false } });
  return { h, network };
}

describe("Bot connector lifecycle in the companion Host", () => {
  it("owns nine independent Bot-only diagnostics and keeps switches and settings across a full restart", async () => {
    const { h, network } = await isolatedBot();
    expect(keys).toHaveLength(9);
    const plugins = await h.manager.list();
    const expected = Object.fromEntries(keys.map(key => [key, true]));
    const assertSwitches = async () => {
      expect((await snapshot(h)).connectorPlugins).toEqual(expected);
      const methods = new Set(h.ctx.rpc.methods());
      for (const key of keys) expect(methods.has(method(key)), key).toBe(expected[key]);
      expect(methods.has("bot.connector.test")).toBe(true);
    };
    await h.call("bot.configure", {
      email: { enabled: true, emailAddress: "local@example.invalid", imapHost: "" },
      calendar: { enabled: true, leadMinutes: 37 },
      meetingsIm: { meetingNotesEnabled: true, telegramEnabled: true, telegramChatId: "fixture-id", feishuEnabled: true },
      notion: { enabled: true, parentPageId: "parent-id" },
      slack: { enabled: true, channelLabel: "fixture-channel" },
      customWebhook: { enabled: true, label: "fixture", endpointUrl: "https://fixture.invalid/events" },
      processSensor: { enabled: false, watchedProcesses: ["fixture-process"] },
    });
    const saved = {
      email: { enabled: true, emailAddress: "local@example.invalid" },
      calendar: { enabled: true, leadMinutes: 37 },
      meetingsIm: { meetingNotesEnabled: true, telegramEnabled: true, telegramChatId: "fixture-id", feishuEnabled: true },
      notion: { enabled: true, parentPageId: "parent-id" },
      slack: { enabled: true, channelLabel: "fixture-channel" },
      customWebhook: { enabled: true, label: "fixture" },
      processSensor: { watchedProcesses: ["fixture-process"] },
    };
    await assertSwitches();
    for (const key of keys) {
      expect(plugins.find(p => p.id === ids[key])).toMatchObject({
        tier: "builtin", status: "active", scopes: { bot: true, agent: false },
      });
      const owner = h.store.connectorsHub.native.signal(key);
      expect(owner?.aborted).toBe(false);
      await h.toggle(ids[key], false);
      expected[key] = false;
      expect(owner?.aborted, key).toBe(true);
      await assertSwitches();
      const result = await legacy(h, key);
      expect(result.ok, key).toBe(false);
      expect(result.message, key).toMatch(disabled);
      const card = key === "custom_webhook" ? "custom-webhook" : key;
      await expect(h.call("bot.connector.toggle", { id: card })).rejects.toThrow(disabled);
    }
    expect((await h.store.ensureLoaded()).connectorConfigs).toMatchObject(saved);
    await h.restart();
    await assertSwitches();
    expect((await h.store.ensureLoaded()).connectorConfigs).toMatchObject(saved);
    for (const key of keys.toReversed()) {
      await h.toggle(ids[key], true);
      expected[key] = true;
      await assertSwitches();
    }
    const restored = await snapshot(h);
    expect(restored.connectorConfigs).toMatchObject(saved);
    expect(restored.connectors.map(row => row.id)).toEqual(expect.arrayContaining([
      "meeting_notes", "telegram", "feishu", "custom-webhook",
    ]));
    expect((await diagnostic(h, "custom_webhook")).ok).toBe(true);
    expect(network).not.toHaveBeenCalled();
  }, 30000);

  it("does not let the old mixed diagnostic or patrol poll Telegram when only notes and Feishu remain", async () => {
    const { h, network } = await isolatedBot();
    const notes = join(h.botDataDir, "transcripts");
    mkdirSync(notes);
    writeFileSync(join(notes, "design.md"), "A synthetic meeting transcript for the fixture.");
    vi.spyOn(h.store, "getConnectorSecrets").mockResolvedValue({
      telegramToken: "synthetic", feishuWebhook: "https://fixture.invalid/feishu",
    });
    await h.call("bot.configure", {
      meetingsIm: {
        meetingNotesEnabled: true, meetingNotesDir: notes, telegramEnabled: true,
        telegramApiBase: "https://fixture.invalid", feishuEnabled: true, feishuPermission: "ask-write",
      },
    });
    await h.toggle(ids.telegram, false);
    await expect(h.call("bot.configure", {
      meetingsIm: { telegramChatId: "replaced", feishuEnabled: false },
    })).rejects.toThrow(disabled);
    expect((await h.store.ensureLoaded()).connectorConfigs?.meetingsIm).toMatchObject({
      telegramEnabled: true, feishuEnabled: true,
    });
    expect((await diagnostic(h, "meeting_notes")).ok).toBe(true);
    expect((await diagnostic(h, "feishu")).ok).toBe(true);
    expect((await legacy(h, "meetings_im")).ok).toBe(true);
    const host = h.ctx.botFeatureRuntime.harnessHost;
    const draft = { title: "Draft", summary: "Synthetic", draftBody: "fixture" };
    await expect(host.stageOutboundApproval({ ...draft, kind: "send-telegram" })).rejects.toThrow(disabled);
    const feishu = await host.stageOutboundApproval({ ...draft, kind: "send-feishu" });
    expect(feishu.connectorSource).toBe("feishu");
    expect((await snapshot(h)).pendingApprovals.map(item => item.id)).toContain(feishu.id);
    const delta = await h.store.collectConnectorDelta();
    expect(delta.newTelegramMsgs).toEqual([]);
    expect(delta.newMeetingNotes.map(item => item.fileName)).toEqual(["design.md"]);
    await h.toggle(ids.meeting_notes, false);
    writeFileSync(join(notes, "late.txt"), "This should not be polled");
    expect((await h.store.collectConnectorDelta()).newMeetingNotes).toEqual([]);
    expect((await snapshot(h)).connectors.map(item => item.id)).toContain("feishu");
    expect((await snapshot(h)).connectors.map(item => item.id)).not.toContain("telegram");
    await h.toggle(ids.feishu, false);
    expect((await snapshot(h)).pendingApprovals.map(item => item.id)).not.toContain(feishu.id);
    expect((await legacy(h, "meetings_im")).ok).toBe(false);
    expect(network).not.toHaveBeenCalled();
  }, 30000);

  it("blocks stale approvals without switching from IMAP to Gmail or consuming pending requests", async () => {
    const { h, network } = await isolatedBot();
    await h.call("bot.configure", {
      email: { enabled: true, permission: "ask-write", imapHost: "", smtpHost: "" },
      slack: { enabled: true, permission: "ask-write" },
      customWebhook: { enabled: true, permission: "ask-write", endpointUrl: "https://fixture.invalid/events" },
    });
    const host = h.ctx.botFeatureRuntime.harnessHost;
    const google = h.store.connectorsHub.native.google;
    if (!google) throw new Error("Google connector is required for this routing test");
    const gmail = vi.spyOn(google, "sendGmailMessage").mockRejectedValue(new Error("Unexpected Gmail request"));
    const draft = { title: "Draft", summary: "Synthetic", recipient: "bot@example.invalid", draftBody: "fixture" };
    const mail = await host.stageOutboundApproval({ ...draft, kind: "send-email" });
    const slack = await host.stageOutboundApproval({ ...draft, kind: "send-slack" });
    const hook = await host.stageOutboundApproval({ ...draft, kind: "trigger-webhook" });
    expect(mail.connectorSource).toBe("email");
    // Simulate an older profile containing a draft without a trustworthy transport identity.
    const oldMail = { ...mail, id: "legacy-draft" };
    delete oldMail.connectorSource;
    (await h.store.ensureLoaded()).pendingApprovals.push(oldMail);
    h.store.persist();
    const pending = async () => (await snapshot(h)).pendingApprovals.map(item => item.id);
    const approve = (id: string) => h.call("bot.approvals.resolve", { id, decision: "approved" });
    await h.toggle(ids.email, false);
    await h.toggle(ids.slack, false);
    expect(await pending()).toContain(hook.id);
    expect(await pending()).not.toContain(mail.id);
    expect(await pending()).not.toContain(slack.id);
    await expect(approve(mail.id)).rejects.toThrow(disabled);
    await expect(approve(slack.id)).rejects.toThrow(disabled);
    await expect(host.stageOutboundApproval({ ...draft, kind: "send-slack" })).rejects.toThrow(disabled);
    await h.toggle(ids.custom_webhook, false);
    await expect(approve(hook.id)).rejects.toThrow(disabled);
    expect(gmail).not.toHaveBeenCalled();
    await h.restart();
    expect(await pending()).not.toContain(slack.id);
    await h.toggle(ids.slack, true);
    expect(await pending()).toContain(slack.id);
    await h.call("bot.approvals.resolve", { id: slack.id, decision: "denied" });
    expect(await pending()).not.toContain(slack.id);
    await h.toggle(ids.email, true);
    await h.call("bot.configure", { email: { enabled: false } });
    await expect(approve(mail.id)).rejects.toThrow(/渠道已变更|重新创建/);
    await expect(approve(oldMail.id)).rejects.toThrow(/未记录发送渠道|重新创建/);
    await h.call("bot.approvals.resolve", { id: oldMail.id, decision: "denied" });
    expect(await pending()).not.toContain(oldMail.id);
    expect(network).not.toHaveBeenCalled();
  }, 30000);

  it("removes native methods while an unrelated user override owns the same ID, and restores them on removal", async () => {
    const { h, network } = await isolatedBot();
    const dir = join(h.botDataDir, "plugins", ids.telegram);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({
      name: "fixture-channel", version: "1.0.0",
      qianji: { id: ids.telegram, name: "Fixture", targets: ["bot"], host: "./host.ts", inject: ["rpc"] },
    }));
    writeFileSync(join(dir, "host.ts"), `
      export function apply(ctx) { ctx.rpc.method("bot.fixture.probe", async () => ({ synthetic: true })); }
    `);
    await h.manager.sync({ reason: "reloaded" });
    expect(await h.call("bot.fixture.probe")).toEqual({ synthetic: true });
    expect((await snapshot(h)).connectorPlugins).toMatchObject({ telegram: false, feishu: true });
    expect(h.ctx.rpc.methods()).not.toContain(method("telegram"));
    expect((await legacy(h, "telegram")).message).toMatch(disabled);
    await h.manager.remove(ids.telegram);
    expect(h.ctx.rpc.methods()).not.toContain("bot.fixture.probe");
    expect(h.ctx.rpc.methods()).toContain(method("telegram"));
    expect((await snapshot(h)).connectorPlugins?.telegram).toBe(true);
    expect(network).not.toHaveBeenCalled();
  }, 30000);

  it("does not apply a late Telegram response or advance a re-enabled adapter's update offset", async () => {
    const { h, network } = await isolatedBot();
    vi.spyOn(h.store, "getConnectorSecrets").mockResolvedValue({ telegramToken: "synthetic" });
    await h.call("bot.configure", {
      meetingsIm: { telegramEnabled: true, telegramApiBase: "https://fixture.invalid", telegramChatId: "7" },
    });
    const response = deferred<Response>();
    network.mockImplementationOnce(() => response.promise);
    const state = await h.store.ensureLoaded();
    const before = { ...state.connectorConfigs?.meetingsIm };
    // Deliberately ignore cancellation at the transport boundary to model an already-buffered response.
    const late = diagnostic(h, "telegram").catch(error => ({ ok: false, message: errorMessage(error) }));
    await vi.waitFor(() => expect(network).toHaveBeenCalledTimes(1));
    const signal = network.mock.calls[0]?.[1]?.signal;
    await h.toggle(ids.telegram, false);
    expect(signal?.aborted).toBe(true);
    await h.toggle(ids.telegram, true);
    response.resolve(Response.json({ ok: true, result: [{ update_id: 51, message: { text: "late-message" } }] }));
    expect((await late).ok).toBe(false);
    await new Promise<void>(done => setImmediate(done));
    expect(state.connectorConfigs?.meetingsIm).toEqual(before);
    expect(JSON.stringify(await snapshot(h))).not.toContain("late-message");
    network.mockResolvedValue(Response.json({ ok: true, result: [] }));
    expect((await diagnostic(h, "telegram")).ok).toBe(true);
    expect(network).toHaveBeenCalledTimes(2);
    expect(network.mock.calls[1]?.[0]).not.toContain("offset=");
  }, 30000);

  it("discards process observations from before patrol was disabled, even when the adapter itself stays mounted", async () => {
    const { h, network } = await isolatedBot();
    const pending = deferred<ProcessSampleResult>();
    const sensor = vi.spyOn(ProcessSensor.prototype, "sample").mockImplementation(() => pending.promise);
    await h.call("bot.configure", { processSensor: { enabled: true, watchedProcesses: ["synthetic"] } });
    const state = await h.store.ensureLoaded();
    const check = diagnostic(h, "processes").catch(error => ({ ok: false, message: errorMessage(error) }));
    await vi.waitFor(() => expect(sensor).toHaveBeenCalledTimes(1));
    await h.toggle("bot-patrol", false);
    await h.toggle("bot-patrol", true);
    pending.resolve({
      busyState: "in-meeting", activeWindowTitle: "stale-window", runningWatched: ["synthetic"], completedProcesses: [],
    });
    expect((await check).ok).toBe(false);
    await new Promise<void>(done => setImmediate(done));
    expect(state.awareness?.activeWindowTitle).not.toBe("stale-window");
    expect(state.awareness?.runningWatched).not.toContain("synthetic");
    expect(network).not.toHaveBeenCalled();
  }, 30000);

  it("rejects a previously approved operation when its adapter was replaced while loading secrets", async () => {
    const { h, network } = await isolatedBot();
    await h.call("bot.configure", {
      customWebhook: { enabled: true, permission: "ask-write", endpointUrl: "https://fixture.invalid/events" },
    });
    const draft = await h.ctx.botFeatureRuntime.harnessHost.stageOutboundApproval({
      kind: "trigger-webhook", title: "Draft", summary: "Synthetic", draftBody: "fixture",
    });
    const pending = deferred<Record<string, string>>();
    const secrets = vi.spyOn(h.store, "getConnectorSecrets").mockImplementationOnce(() => pending.promise);
    const resolve = h.call("bot.approvals.resolve", { id: draft.id, decision: "approved" }).then(() => true, () => false);
    await vi.waitFor(() => expect(secrets).toHaveBeenCalledTimes(1));
    await h.toggle(ids.custom_webhook, false);
    await h.toggle(ids.custom_webhook, true);
    pending.resolve({});
    expect(await resolve).toBe(false);
    expect((await snapshot(h)).pendingApprovals.map(item => item.id)).toContain(draft.id);
    expect(network).not.toHaveBeenCalled();
  }, 30000);

  it("keeps dedicated mail and ICS diagnostics local, while legacy diagnostics can still use Google MCP", async () => {
    const { h, network } = await isolatedBot();
    const google = h.store.connectorsHub.native.google;
    if (!google || !h.ctx.mcp) throw new Error("Missing Google or MCP runtime");
    const manual = server("bot-mcp-independent");
    await h.call("bot.mcp.save", { server: manual });
    const gmail = vi.spyOn(google, "syncGmailViaMcp").mockResolvedValue([]);
    const gcal = vi.spyOn(google, "syncCalendarViaMcp").mockResolvedValue({
      todayEvents: [], conflicts: [], upcomingSoon: [], freeBlocks: [],
    });
    const statuses = vi.spyOn(h.ctx.mcp, "statuses").mockReturnValue(["gmail", "calendar"].map(id => ({
      config: { ...server("preset-mcp-" + id), enabled: true }, connected: true, toolCount: 1,
    })));
    await h.call("bot.configure", {
      email: { enabled: false, imapHost: "", emailAddress: "" },
      calendar: { enabled: false, localIcsPath: "", icsUrl: "" },
    });
    await diagnostic(h, "email");
    await diagnostic(h, "calendar");
    expect(gmail).not.toHaveBeenCalled();
    expect(gcal).not.toHaveBeenCalled();
    await h.toggle(ids.email, false);
    await h.toggle(ids.calendar, false);
    expect((await legacy(h, "email")).ok).toBe(true);
    expect((await legacy(h, "calendar")).ok).toBe(true);
    expect(gmail).toHaveBeenCalled();
    expect(gcal).toHaveBeenCalled();
    // Saved IMAP / ICS preferences are independent of the Google account's manual sync.
    await h.toggle(ids.email, true);
    await h.toggle(ids.calendar, true);
    await h.call("bot.configure", { email: { enabled: true }, calendar: { enabled: true } });
    await h.toggle(ids.email, false);
    await h.toggle(ids.calendar, false);
    gmail.mockClear();
    gcal.mockClear();
    for (const kind of ["email", "calendar"] as const) {
      expect((await legacy(h, kind)).ok).toBe(false);
      expect(await h.call("bot.connector.test", { kind, provider: "google" })).toMatchObject({ ok: true });
    }
    expect(gmail).toHaveBeenCalledTimes(1);
    expect(gcal).toHaveBeenCalledTimes(1);
    await expect(h.call("bot.connector.test", { kind: "slack", provider: "google" })).rejects.toThrow("不匹配");
    statuses.mockRestore();
    await h.toggle("bot-google-workspace", false);
    expect(await h.call("bot.connector.test", { kind: "email", provider: "google" })).toMatchObject({ ok: false });
    expect(gmail).toHaveBeenCalledTimes(1);
    await expect(h.call("bot.mcp.save", { server: server("preset-mcp-calendar") })).rejects.toThrow(disabled);
    expect((await snapshot(h)).connectorConfigs.mcpServers?.map(item => item.id)).toContain(manual.id);
    await h.call("bot.mcp.remove", { serverId: manual.id });
    expect((await snapshot(h)).connectorConfigs.mcpServers ?? []).toEqual([]);
    expect(network).not.toHaveBeenCalled();
  }, 30000);

  it("offers process watching only when both owners are mounted and leaves other sensors usable", async () => {
    const { h, network } = await isolatedBot();
    const state = await h.store.ensureLoaded();
    const session = await h.ctx.sessions.get(state.mainSessionId);
    const harness = h.ctx.botHarness;
    if (!session || !harness) throw new Error("Missing Bot runtime");
    await h.toggle("bot-reflection", false);
    const requests: LlmRequest[] = [];
    h.ctx.llm.registerAdapter({ id: "fixture", name: "Test", api: "fixture", baseUrl: "https://fixture.invalid" }, {
      async *stream(request: LlmRequest): AsyncIterable<StreamChunk> {
        requests.push(request);
        yield { type: "text-delta", index: 0, text: "OK" };
        yield { type: "finish", reason: "stop" };
      },
    });
    session.setModel({ provider: "fixture", model: "test" });
    const checkTools = async (patrol: boolean, sensor: boolean, telegram: boolean) => {
      const prior = requests.length;
      harness.prompt(session, [{ type: "text", text: "Show me a summary." }]);
      await harness.idle(session.id);
      expect(requests.length).toBeGreaterThan(prior);
      const tools = requests.at(-1)?.tools ?? [];
      expect(tools.some(tool => tool.name === "bot_watch_process")).toBe(patrol && sensor);
      expect(Boolean(h.ctx.tools.get("bot_watch_process"))).toBe(patrol && sensor);
      const sense = tools.find(tool => tool.name === "bot_sense_apps");
      expect(Boolean(sense)).toBe(patrol);
      if (sense) {
        const { source } = sense.parameters.properties as { source: { enum: string[] } };
        expect(source.enum).toContain("calendar");
        expect(source.enum.includes("processes")).toBe(sensor);
      }
      const stage = tools.find(tool => tool.name === "bot_stage_outbound_approval");
      if (!stage) throw new Error("Missing outbound approval tool");
      const { kind } = stage.parameters.properties as { kind: { enum: string[] } };
      expect(kind.enum.includes("send-telegram")).toBe(telegram);
      expect(kind.enum).toContain("send-feishu");
    };
    await checkTools(true, true, true);
    await h.toggle(ids.processes, false);
    await h.toggle(ids.telegram, false);
    await checkTools(true, false, false);
    expect((await h.invoke("bot_watch_process", { processName: "forbidden-process" })).isError).toBe(true);
    expect(state.connectorConfigs?.processSensor.watchedProcesses).not.toContain("forbidden-process");
    await h.toggle("bot-patrol", false);
    await h.toggle(ids.processes, true);
    await checkTools(false, true, false);
    await h.toggle("bot-patrol", true);
    await h.toggle(ids.telegram, true);
    await checkTools(true, true, true);
    expect(network).not.toHaveBeenCalled();
  }, 30000);
});
