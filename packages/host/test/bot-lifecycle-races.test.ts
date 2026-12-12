import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BotStateStore, McpOAuthTokenStore } from "@qianji/bot";
import { describe, expect, it, vi } from "vitest";
import { deferred, setup } from "./bot-feature-fixture.ts";

const connect = { connectorId: "lifecycle-test", pluginId: "bot-feed" };
const pendingTurn = () => new Promise<void>(done => setImmediate(done));

describe("Bot state initialization", () => {
  it("opens one main session and one state object for concurrent first reads", async () => {
    const h = await setup();
    const store = new BotStateStore(h.ctx.sessions, { dataDir: join(h.botDataDir, "cold-start") });
    try {
      const states = await Promise.all(Array.from({ length: 8 }, () => store.ensureLoaded()));
      expect(new Set(states.map(st => st.mainSessionId)).size).toBe(1);
      expect(new Set(states).size).toBe(1);
      expect(await store.ensureLoaded()).toBe(states[0]);
    } finally { await store.computer.dispose(); }
  });

  it("preserves an existing profile after a transient session read failure and retries the load", async () => {
    const h = await setup();
    const state = await h.store.ensureLoaded();
    await h.store.updateProfile({ displayName: "Existing profile" });
    const before = readFileSync(h.store.stateFile, "utf8");
    const store = new BotStateStore(h.ctx.sessions, { dataDir: h.botDataDir });
    try {
      vi.spyOn(h.ctx.sessions, "get").mockRejectedValueOnce(new Error("temporarily offline"));
      await expect(store.ensureLoaded()).rejects.toThrow("temporarily offline");
      expect(readFileSync(store.stateFile, "utf8")).toBe(before);
      expect((await store.ensureLoaded()).mainSessionId).toBe(state.mainSessionId);
      expect((await store.snapshot()).profile.displayName).toBe("Existing profile");
    } finally { await store.computer.dispose(); }
  });

  it("does not overwrite an unreadable file or a newer version during recovery", async () => {
    const h = await setup();
    const store = new BotStateStore(h.ctx.sessions, { dataDir: join(h.botDataDir, "upgrade") });
    try {
      for (const original of ['{"version":2,"profile":', '{"version":999,"profile":{"displayName":"saved"}}']) {
        writeFileSync(store.stateFile, original);
        await expect(store.ensureLoaded()).rejects.toThrow();
        expect(readFileSync(store.stateFile, "utf8")).toBe(original);
      }
    } finally { await store.computer.dispose(); }
  });
});

describe("Bot settings and connector lifetimes", () => {
  it("keeps a completed scheduled run final when its initial session lookup returns late", async () => {
    const h = await setup();
    const st = await h.store.ensureLoaded();
    const started = deferred<void>(), gate = deferred<void>();
    const run = {
      id: "late-start", taskId: "fixture", taskName: "Fixture", trigger: "manual", scope: "bot",
      sessionId: "delayed-session", status: "running", startedAt: Date.now(), output: "",
    } as const;
    const get = h.ctx.sessions.get.bind(h.ctx.sessions);
    let first = true;
    vi.spyOn(h.ctx.sessions, "get").mockImplementation(async id => {
      if (id !== run.sessionId) return get(id);
      if (first) { first = false; started.resolve(); await gate.promise; }
      return undefined;
    });
    const initial = h.store.recordScheduledRun(run);
    await started.promise;
    await h.store.recordScheduledRun({ ...run, status: "success", output: "completed!", finishedAt: run.startedAt + 1 });
    gate.resolve();
    expect(await initial).toBe(false);
    expect(st.sideThreads.find(t => t.scheduledTaskId === run.taskId)).toMatchObject({ status: "idle", snippet: "completed!" });
    expect(st.activityGroups.flatMap(g => g.items).find(i => i.sessionId === run.sessionId)?.status).toBe("completed");
  });

  it("stops a multi-account patch before sending another credential to a reloaded plugin", async () => {
    const h = await setup();
    const started = deferred<void>(), gate = deferred<void>();
    const writes: string[] = [];
    h.ctx.credentials.registerStore({
      resolve: async () => undefined,
      set: async key => {
        writes.push(key);
        if (key === "bot/telegram-token") { started.resolve(); await gate.promise; }
      },
      delete: () => false,
    });
    const original = h.store.configureProactive({
      meetingsIm: { telegramToken: "before", feishuWebhook: "https://fixture.invalid/obsolete" },
    }).then(() => true, () => false);
    await started.promise;
    await h.toggle("bot-feishu", false);
    await h.toggle("bot-feishu", true);
    await h.store.configureProactive({ meetingsIm: { feishuWebhook: "https://fixture.invalid/current" } });
    gate.resolve();
    expect(await original).toBe(false);
    expect(writes).toEqual(["bot/telegram-token", "bot/feishu-webhook"]);
  });

  it("does not transfer an in-flight settings change to a newly mounted patrol", async () => {
    const h = await setup();
    const st = await h.store.ensureLoaded();
    const old = st.pacing?.heartbeatIntervalMinutes;
    const gate = deferred<void>();
    vi.spyOn(h.store, "ensureLoaded").mockImplementationOnce(async () => { await gate.promise; return st; });
    const change = h.store.configureProactive({ pacing: { heartbeatIntervalMinutes: 787 } }).then(() => true, () => false);
    await h.toggle("bot-patrol", false);
    await h.toggle("bot-patrol", true);
    gate.resolve();
    expect(await change).toBe(false);
    expect(st.pacing?.heartbeatIntervalMinutes).toBe(old);
  });

  it("does not let a failed or unloaded plugin disconnect erase an account", async () => {
    const h = await setup();
    const state = await h.store.ensureLoaded();
    const started = deferred<void>(), done = deferred<void>();
    const remove = h.ctx.connectors.register({
      id: connect.connectorId, pluginId: connect.pluginId, connect: async () => ({ connected: true, accountLabel: "original" }),
      disconnect: vi.fn().mockRejectedValueOnce(new Error("cannot disconnect")).mockImplementationOnce(() => {
        started.resolve();
        return done.promise;
      }),
    });
    await h.call("bot.connector.pluginConnect", connect);
    const current = () => state.connectorConfigs?.appPolicies?.[connect.connectorId];
    await expect(h.call("bot.connector.pluginDisconnect", connect)).rejects.toThrow("cannot disconnect");
    expect(current()?.accountLabel).toBe("original");
    const disconnect = h.call("bot.connector.pluginDisconnect", connect).then(() => true, () => false);
    await started.promise;
    remove();
    h.ctx.connectors.register({ id: connect.connectorId, pluginId: connect.pluginId });
    expect(await disconnect).toBe(false);
    done.resolve();
    expect(current()?.accountLabel).toBe("original");
  });

  it("does not let a late connect overwrite a newer deliberate connection", async () => {
    const h = await setup();
    const started = deferred<void>(), old = deferred<{ connected: boolean; accountLabel: string }>();
    const first = vi.fn().mockImplementationOnce(() => { started.resolve(); return old.promise; })
      .mockResolvedValueOnce({ connected: true, accountLabel: "new" });
    h.ctx.connectors.register({ id: connect.connectorId, pluginId: connect.pluginId, connect: first });
    const stale = h.call("bot.connector.pluginConnect", connect).then(() => true, () => false);
    await started.promise;
    await h.call("bot.connector.pluginConnect", connect);
    old.resolve({ connected: true, accountLabel: "old" });
    expect(await stale).toBe(false);
    expect((await h.store.ensureLoaded()).connectorConfigs?.appPolicies?.[connect.connectorId]?.accountLabel).toBe("new");
  });

  it("cannot reconnect a Google account after its explicit disconnect supersedes a slow token read", async () => {
    const h = await setup();
    const state = await h.store.ensureLoaded();
    const vault = h.ctx.botConnectorRuntime.mcpOAuthStore;
    const started = deferred<void>(), gate = deferred<void>();
    vi.spyOn(vault, "load").mockImplementationOnce(async () => {
      started.resolve();
      await gate.promise;
      return { accessToken: "old", issuer: "test", tokenType: "Bearer", tokenEndpoint: "", clientId: "" };
    });
    const params = { connectorId: "google_drive" };
    const stale = h.call("bot.connector.googleOAuthConnect", params).then(() => true, () => false);
    await started.promise;
    await h.call("bot.connector.googleOAuthDisconnect", params);
    gate.resolve();
    expect(await stale).toBe(false);
    await pendingTurn();
    expect(state.connectorConfigs?.appPolicies?.google_drive).toBeUndefined();
  });

  it("reports a failed keychain write, then allows the next attempt on the same account", async () => {
    const h = await setup();
    const values = new Map<string, string>();
    h.ctx.credentials.registerStore({
      resolve: async key => values.get(key),
      set: vi.fn().mockRejectedValueOnce(new Error("keychain offline"))
        .mockImplementation((key: string, value: string) => { values.set(key, value); }),
      delete: key => values.delete(key),
    });
    const vault = h.ctx.botConnectorRuntime.mcpOAuthStore;
    await expect(vault.saveStaticBearer("client", "failed")).rejects.toThrow();
    expect(await vault.load("client")).toBeUndefined();
    await vault.saveStaticBearer("client", "saved");
    expect((await vault.load("client"))?.accessToken).toBe("saved");
  });

  it("does not clear a new Google grant when a stale MCP disconnect resolves on a different route", async () => {
    const h = await setup();
    const state = await h.store.ensureLoaded();
    const vault = h.ctx.botConnectorRuntime.mcpOAuthStore;
    const started = deferred<void>(), gate = deferred<void>();
    await vault.saveStaticBearer("google-oauth/google_drive", "local-fixture");
    vi.spyOn(vault, "delete").mockImplementationOnce(async () => { started.resolve(); await gate.promise; });
    const params = { connectorId: "google_drive" };
    const stale = h.call("bot.connector.oauthDisconnect", {
      ...params, serverId: "preset-mcp-google_drive",
    }).then(() => true, () => false);
    await started.promise;
    await h.call("bot.connector.googleOAuthConnect", params);
    gate.resolve();
    expect(await stale).toBe(false);
    await pendingTurn();
    expect(state.connectorConfigs?.appPolicies?.google_drive?.connected).toBe(true);
  });

  it("never resurrects a disconnected OAuth credential when an older write completes late", async () => {
    const h = await setup();
    const started = deferred<void>(), gate = deferred<void>();
    const values = new Map<string, string>();
    h.ctx.credentials.registerStore({
      resolve: async key => values.get(key),
      set: async (key, value) => {
        if (key.endsWith("/slow")) { started.resolve(); await gate.promise; }
        values.set(key, value);
      },
      delete: key => values.delete(key),
    });
    const vault = h.ctx.botConnectorRuntime.mcpOAuthStore;
    const saving = vault.saveStaticBearer("slow", "old");
    await started.promise;
    const deletion = vault.delete("slow");
    await vault.saveStaticBearer("separate", "unrelated");
    await pendingTurn();
    gate.resolve();
    await Promise.all([saving, deletion]);
    const fresh = new McpOAuthTokenStore(() => h.ctx.credentials);
    expect(await fresh.load("slow")).toBeUndefined();
    expect((await fresh.load("separate"))?.accessToken).toBe("unrelated");
  });

  it("does not recache a credential while its durable deletion is in flight", async () => {
    const h = await setup();
    const started = deferred<void>(), gate = deferred<void>();
    const values = new Map<string, string>();
    h.ctx.credentials.registerStore({
      resolve: async key => values.get(key),
      set(key, value) { values.set(key, value); },
      delete: async key => { started.resolve(); await gate.promise; return values.delete(key); },
    });
    const vault = h.ctx.botConnectorRuntime.mcpOAuthStore;
    await vault.saveStaticBearer("disconnecting", "old");
    const deletion = vault.delete("disconnecting");
    await started.promise;
    const pending = vault.headers("disconnecting", "https://fake.invalid");
    await pendingTurn();
    gate.resolve();
    await deletion;
    expect(await pending).toBeUndefined();
    expect(await vault.load("disconnecting")).toBeUndefined();
  });
});
