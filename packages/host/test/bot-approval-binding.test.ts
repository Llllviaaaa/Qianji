import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import * as email from "../../bot/src/connectors/email-connector.ts";
import { deferred, setup } from "./bot-feature-fixture.ts";

const draft = { title: "Test", summary: "Synthetic", draftBody: "first", recipient: "test@example.invalid" };

async function fixture() {
  const h = await setup();
  const network = vi.fn(async () => Response.json({ id: "event", ok: true, result: [] }));
  vi.stubGlobal("fetch", network);
  const smtp = vi.spyOn(email, "sendSmtpEmail").mockResolvedValue(undefined);
  await h.store.configureProactive({
    processSensor: { enabled: false },
    email: {
      enabled: true, emailAddress: "one@example.invalid", smtpHost: "smtp.example.invalid",
      password: "private-password", permission: "ask-write",
    },
    meetingsIm: {
      telegramEnabled: true, telegramToken: "private-bot", telegramApiBase: "https://fixture.invalid/api",
      telegramChatId: "7", feishuEnabled: true, feishuWebhook: "https://fixture.invalid/private-feishu",
    },
    notion: { enabled: true, apiBase: "https://fixture.invalid/notion", token: "private-notion", parentPageId: "1", permission: "ask-write" },
    github: { enabled: true, token: "private-github", apiBase: "https://fixture.invalid/gh", permission: "ask-write" },
    slack: { enabled: true, webhookUrl: "https://fixture.invalid/private-slack", permission: "ask-write" },
    customWebhook: {
      enabled: true, endpointUrl: "https://fixture.invalid/events", bearerToken: "private-webhook", permission: "ask-write",
    },
  });
  const host = h.ctx.botFeatureRuntime.harnessHost;
  const approve = (id: string) => h.store.resolveApproval(id, "approved");
  return { h, host, network, smtp, approve };
}

describe("native connector approval identity", () => {
  it("fails closed for account, endpoint, credential and default destination changes in all native senders", async () => {
    const { h, host, smtp, network, approve } = await fixture();
    const items = await Promise.all([
      host.stageOutboundApproval({ ...draft, kind: "send-email" }),
      host.stageOutboundApproval({ ...draft, kind: "send-telegram", recipient: undefined }),
      host.stageOutboundApproval({ ...draft, kind: "send-feishu" }),
      host.stageOutboundApproval({ ...draft, kind: "send-slack" }),
      host.stageOutboundApproval({ ...draft, kind: "trigger-webhook" }),
      host.stageOutboundApproval({ ...draft, kind: "github-comment", recipient: "org/project#1" }),
      host.stageOutboundApproval({ ...draft, kind: "notion-page", recipient: undefined }),
    ]);
    expect(items.every((item) => item.connectorBinding?.startsWith("v1."))).toBe(true);
    const contents = readFileSync(h.store.stateFile, "utf8");
    expect(contents).not.toContain("private-");
    await h.store.configureProactive({
      email: { emailAddress: "second@example.invalid" },
      meetingsIm: { telegramChatId: "8", feishuWebhook: "https://fixture.invalid/new-hook" },
      slack: { webhookUrl: "https://fixture.invalid/new-workspace" },
      customWebhook: { endpointUrl: "https://fixture.invalid/new-target" },
      github: { token: "new-credential" }, notion: { parentPageId: "2" },
    });
    for (const item of items) {
      await expect(approve(item.id)).rejects.toThrow(/变更|失效/);
      expect((await h.store.resolveApproval(item.id, "denied")).decision).toBe("denied");
    }
    expect(network).not.toHaveBeenCalled();
    expect(smtp).not.toHaveBeenCalled();
    expect((await h.store.ensureLoaded()).pendingApprovals).toEqual([]);
  });

  it("does not replace a displayed draft, authorize a copied binding, or auto-upgrade old requests", async () => {
    const { h, host, smtp, approve } = await fixture();
    const first = await host.stageOutboundApproval({ ...draft, kind: "send-email" });
    const duplicate = await host.stageOutboundApproval({ ...draft, kind: "send-email" });
    expect(duplicate.id).toBe(first.id);
    const next = await host.stageOutboundApproval({ ...draft, kind: "send-email", draftBody: "another body" });
    expect(next.id).not.toBe(first.id);
    const queued = (await h.store.ensureLoaded()).pendingApprovals;
    const edited = queued.find((entry) => entry.id === first.id);
    if (!edited) throw new Error("Missing queued draft");
    const legacy = { ...edited, id: "legacy", connectorBinding: undefined };
    const copied = { ...edited, id: "copy" };
    queued.push(legacy, copied);
    edited.recipient = "changed@example.invalid";
    for (const id of [legacy.id, copied.id, edited.id]) {
      await expect(approve(id)).rejects.toThrow(/重新创建/);
      await h.store.resolveApproval(id, "denied");
    }
    expect(smtp).not.toHaveBeenCalled();
    await approve(next.id);
    expect(smtp).toHaveBeenCalledTimes(1);
    expect(smtp.mock.calls[0]?.[2]).toMatchObject({ to: draft.recipient, body: "another body" });
  });

  it("pins the Gmail grant on queue and on the final HTTP request, allowing normal token rotation", async () => {
    const { h, host, network, smtp, approve } = await fixture();
    await h.store.configureProactive({ email: { enabled: false } });
    const google = h.store.connectorsHub.native.google;
    if (!google) throw new Error("Missing Google plugin");
    const key = google.googleOAuthVaultServerId("gmail");
    const token = {
      tokenType: "Bearer", issuer: "fixture", clientId: "client", tokenEndpoint: "",
      accessToken: "first-token", refreshToken: "first-account",
    };
    await google.oauthStore.save(key, token);
    const first = await host.stageOutboundApproval({ ...draft, kind: "send-email" });
    await google.oauthStore.save(key, { ...token, refreshToken: "next-account" });
    await expect(approve(first.id)).rejects.toThrow(/变更/);
    const second = await host.stageOutboundApproval({ ...draft, kind: "send-email" });
    const headers = vi.spyOn(google.oauthStore, "headers").mockImplementationOnce(async () => {
      await google.oauthStore.save(key, token);
      return { Authorization: "Bearer " + token.accessToken };
    });
    await expect(approve(second.id)).rejects.toThrow(/变更/);
    expect(headers).toHaveBeenCalledOnce();
    expect(network).not.toHaveBeenCalled();
    await google.oauthStore.save(key, { ...token, accessToken: "refreshed" });
    await approve(first.id);
    expect(network).toHaveBeenCalledOnce();
    expect(smtp).not.toHaveBeenCalled();
  });

  it("preserves a verified request across restarts only with the original vault and account", async () => {
    const h = await setup();
    const values = new Map<string, string>();
    const install = () => h.ctx.credentials.registerStore({
      resolve: async (id) => values.get(id),
      set(id, value) { values.set(id, value); },
      delete: (id) => values.delete(id),
    });
    install();
    const network = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal("fetch", network);
    await h.store.configureProactive({
      slack: { enabled: true, webhookUrl: "https://fixture.invalid/private-slack", permission: "ask-write" },
    });
    const stage = () => h.ctx.botFeatureRuntime.harnessHost.stageOutboundApproval({ ...draft, kind: "send-slack" });
    const first = await stage();
    const key = values.get("bot/approval-signing-key-v1");
    if (!key) throw new Error("Expected the signing key in the credential store");
    expect(readFileSync(h.store.stateFile, "utf8")).not.toContain(key);
    await h.restart();
    install();
    await h.store.resolveApproval(first.id, "approved");
    expect(network).toHaveBeenCalledOnce();
    const second = await stage();
    values.set("bot/slack-webhook", "https://fixture.invalid/other");
    await expect(h.store.resolveApproval(second.id, "approved")).rejects.toThrow(/变更/);
    await h.restart();
    values.delete("bot/approval-signing-key-v1");
    install();
    await expect(h.store.resolveApproval(second.id, "approved")).rejects.toThrow("重新创建");
    expect(values.has("bot/approval-signing-key-v1")).toBe(false);
    await h.store.resolveApproval(second.id, "denied");
    expect(network).toHaveBeenCalledOnce();
  });

  it("cancels a credential read when its account changes and retires mail work from a prior account", async () => {
    const { h, host, network } = await fixture();
    const item = await host.stageOutboundApproval({ ...draft, kind: "send-slack" });
    const started = deferred<void>();
    const waiting = deferred<{ slackWebhook: string }>();
    vi.spyOn(h.store, "getConnectorSecrets").mockImplementationOnce(() => {
      started.resolve();
      return waiting.promise;
    });
    const cancelled = expect(h.store.resolveApproval(item.id, "approved")).rejects.toMatchObject({ name: "AbortError" });
    await started.promise;
    await h.store.configureProactive({ slack: { webhookUrl: "https://fixture.invalid/new-target" } });
    await cancelled;
    waiting.resolve({ slackWebhook: "https://fixture.invalid/private-slack" });
    expect(network).not.toHaveBeenCalled();
    vi.spyOn(email, "fetchRecentEmails").mockResolvedValue([{
      uid: "1", sender: "sender", replyTo: "author@example.invalid", dateHeader: "", subject: "hello",
      preview: "body", fullBody: "body", receivedAt: 1,
    }]);
    const received = await h.store.collectConnectorDelta(Date.now(), undefined, "email");
    expect(received.newEmails).toHaveLength(1);
    expect(received.owners?.every((signal) => !signal.aborted)).toBe(true);
    await h.store.configureProactive({ email: { emailAddress: "next@example.invalid" } });
    expect(received.owners?.some((signal) => signal.aborted)).toBe(true);
  });

  it("opens credentials only for the chosen provider and never decrypts the others for snapshots", async () => {
    const { h, host, approve } = await fixture();
    const read = vi.spyOn(h.store.vault, "get");
    const connectorReads = () => read.mock.calls.map(([id]) => id).filter((id) => id !== "bot/approval-signing-key-v1");
    const current = await h.store.snapshot();
    expect(current.connectorConfigs.email.hasPassword).toBe(true);
    expect(current.connectorConfigs.meetingsIm.hasFeishuWebhook).toBe(true);
    expect(connectorReads()).toEqual([]);
    await h.call("bot.connector.calendar.test");
    expect(connectorReads()).toEqual([]);
    await h.call("bot.connector.slack.test");
    expect(connectorReads()).toEqual(["bot/slack-webhook"]);
    read.mockClear();
    await h.store.collectConnectorDelta(Date.now(), undefined, "telegram");
    expect(connectorReads()).toEqual(["bot/telegram-token"]);
    read.mockClear();
    const pending = await host.stageOutboundApproval({ ...draft, kind: "trigger-webhook" });
    await approve(pending.id);
    expect(connectorReads()).toEqual(["bot/custom-webhook-token", "bot/custom-webhook-token"]);
    read.mockClear();
    await h.store.configureProactive({ meetingsIm: { telegramToken: "" } });
    expect((await h.store.snapshot()).connectorConfigs.meetingsIm.hasTelegramToken).toBe(false);
    expect(connectorReads()).toEqual([]);
  });
});
