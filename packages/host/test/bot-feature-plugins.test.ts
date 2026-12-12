import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LlmRequest, StreamChunk } from "@qianji/llm";
import { BOT_FEATURE_IDS, type BotFeatureAvailability } from "@qianji/protocol";
import { describe, expect, it, vi } from "vitest";
import { resolveTargetsAndScopes } from "../src/plugin-scopes.ts";
import { deferred, setup } from "./bot-feature-fixture.ts";

const all: BotFeatureAvailability = {
  soul: true, memory: true, inbox: true, liveView: true,
  patrol: true, files: true, feed: true, ideas: true, goals: true, spaces: true, reflection: true, schedule: true,
};

describe("independent Bot feature plugins", () => {
  it("disconnects personalization from prompts, manual edits, preference tools, likes and reflection without erasing either file", async () => {
    const h = await setup();
    const state = await h.store.ensureLoaded();
    const session = await h.ctx.sessions.get(state.mainSessionId);
    const harness = h.ctx.botHarness;
    if (!session || !harness) throw new Error("Missing Bot runtime");
    const marker = "fixture-persona-text";
    const note = "fixture-remembered-note";
    const memory = "- " + note + "\n";
    await h.call("bot.soul.save", { content: marker });
    await h.call("bot.memory.save", { content: memory });
    await h.call("bot.feed.create", { title: "A topic", body: "Read it" });
    const requests: LlmRequest[] = [];
    const reflection = deferred<void>();
    h.ctx.llm.registerAdapter({ id: "fixture", name: "Bot fixture", api: "fixture", baseUrl: "http://mock.local" }, {
      async *stream(req: LlmRequest): AsyncIterable<StreamChunk> {
        if (req.sessionId?.endsWith(":reflect")) {
          yield { type: "text-delta", index: 0, text: JSON.stringify({ preferences: ["disabled-preference"] }) };
          reflection.resolve(undefined);
        } else {
          requests.push(req);
          yield { type: "text-delta", index: 0, text: "Here is a plan to organize this week." };
        }
        yield { type: "finish", reason: "stop" };
      },
    });
    session.setModel({ provider: "fixture", model: "test" });
    const prompt = async () => {
      harness.prompt(session, [{ type: "text", text: "Build a plan to summarize recent progress." }]);
      await harness.idle(session.id);
    };
    await h.toggle("memory", false);
    expect((await h.store.snapshot()).soulContent).toContain(marker);
    expect(h.ctx.tools.get("desktop_memory")).toBeUndefined();
    expect(h.ctx.tools.get("bot_remember_preference")).toBeUndefined();
    expect(h.ctx.rpc.methods()).not.toContain("memory.set");
    expect(() => h.store.saveMemory("bad")).toThrow("memory");
    await h.toggle("bot-soul", false);
    expect(() => h.store.saveSoul("bad")).toThrow("bot-soul");
    await h.store.toggleFeedLike({ id: state.feed[0].id, liked: true });
    expect(state.feed[0].liked).toBe(true);
    expect(await h.store.snapshot()).toMatchObject({ learnedPreferences: [], memoryUpdatedAt: "", soulContent: "", soulUpdatedAt: "" });
    await prompt();
    await reflection.promise;
    expect(requests[0].system).not.toContain(marker);
    expect(requests[0].system).not.toContain(note);
    await h.toggle("memory", true);
    expect(h.store.readMemory()).toBe(memory);
    expect(state.learnedPreferences).toEqual([]);
    await h.toggle("bot-reflection", false);
    await prompt();
    expect(requests[1].system).toContain(note);
    expect(requests[1].system).not.toContain(marker);
    await h.toggle("bot-soul", true);
    await prompt();
    expect(requests[2].system).toContain(marker);
    expect(h.store.readMemory()).toBe(memory);
  }, 20000);

  it("cancels an outstanding memory confirmation before a replacement can mount", async () => {
    const h = await setup();
    await h.store.ensureLoaded();
    h.store.saveMemory("initial");
    const pending = deferred<string>();
    const ui = h.ctx.ui;
    ui.attach({
      request({ requestId }) { pending.resolve(requestId); },
      cancel() {}, notify() {},
    });
    const write = h.invoke("desktop_memory", { action: "replace", content: "stale" });
    const id = await pending.promise;
    await h.toggle("memory", false);
    await h.toggle("memory", true);
    ui.respond(id, true);
    expect((await write).isError).toBe(true);
    expect(h.store.readMemory()).toBe("initial");
  }, 10000);

  it("registers, unloads, persists and restores methods, tools, preferences and data", async () => {
    const h = await setup();
    const owned = [
      ["inbox", "bot.inbox.enable", ""],
      ["liveView", "bot.liveView.snapshot", ""],
      ["soul", "bot.soul.get", ""],
      ["memory", "bot.memory.get", "bot_remember_preference"],
      ["patrol", "bot.patrol.runNow", "bot_sense_apps"],
      ["files", "bot.files.read", "bot_present_file"],
      ["feed", "bot.feed.create", "bot_publish_briefing"],
      ["ideas", "bot.ideas.launch", "bot_propose_idea"],
      ["goals", "bot.goals.create", "bot_manage_goal"],
      ["spaces", "bot.spaces.create", "bot_manage_space"],
      ["reflection", "", ""],
      ["schedule", "", "bot_manage_schedule"],
    ] as const;
    const features = { ...all };
    const initial = await h.store.snapshot();
    expect(initial.features).toEqual(all);
    await h.call("bot.configure", { pacing: { heartbeatEnabled: true, heartbeatIntervalMinutes: 43 } });
    await h.call("bot.feed.saveInstructions", { instructions: "Only relevant items" });
    await h.call("bot.feed.create", { title: "Stored", body: "Keep this" });
    await h.call("bot.spaces.create", { title: "Stored space" });
    await h.call("bot.goals.create", { title: "Stored goal" });
    expect((await h.invoke("bot_publish_briefing", { title: "From tool", body: "Via public tools" })).isError).not.toBe(true);
    await h.store.proposeIdeas([{ title: "Stored idea", description: "Follow up", seedPrompt: "Check" }]);
    const persisted = await h.store.snapshot();
    expect(persisted.feed.some((item) => item.title === "From tool")).toBe(true);
    for (const [key, method, tool] of owned) {
      const id = BOT_FEATURE_IDS[key];
      if (key !== "schedule" && key !== "memory") {
        const targets = (await h.manager.list()).find(p => p.id === id)?.targets;
        expect(targets, id).toEqual(["bot"]);
        expect(resolveTargetsAndScopes({
          id, tier: "builtin", enabled: true, canDisable: true, manifestTargets: targets, storedScopes: { agent: true, bot: true },
        }).scopes).toEqual({ agent: false, bot: true });
      }
      if (method) expect(h.ctx.rpc.methods()).toContain(method);
      if (tool) expect(h.ctx.tools.get(tool)?.pluginId).toBe(id);
      const signal = h.store.features.require(key);
      await h.toggle(id, false);
      features[key] = false;
      expect(signal.aborted).toBe(true);
      expect((await h.store.snapshot()).features).toEqual(features);
      if (method) expect(h.ctx.rpc.methods().filter((m) => m.startsWith("bot." + key + "."))).toEqual([]);
      if (tool) {
        expect(h.ctx.tools.get(tool)).toBeUndefined();
        expect((await h.invoke(tool, {})).isError).toBe(true);
      }
      if (key === "patrol") {
        expect(h.ctx.tools.get("bot_watch_process")).toBeUndefined();
        await expect(h.call("bot.configure", { pacing: { heartbeatEnabled: true } })).rejects.toThrow("bot-patrol");
        await expect(h.call("bot.configure", { processSensor: { enabled: true } })).rejects.toThrow("bot-patrol");
        await expect(h.call("bot.connector.test", { kind: "processes" })).rejects.toThrow("bot-patrol");
        expect((await h.invoke("bot_manage_schedule", { action: "toggle", id: "heartbeat" })).isError).toBe(true);
        expect((await h.store.ensureLoaded()).pacing?.heartbeatEnabled).toBe(true);
      }
    }
    await expect(h.store.createFeedItem("late")).rejects.toThrow("bot-feed");
    await expect(h.store.createGoal("late")).rejects.toThrow("bot-goals");
    await expect(h.store.createSpace("late")).rejects.toThrow("bot-spaces");
    await expect(h.store.refreshIdeas()).rejects.toThrow("bot-ideas");
    await h.restart();
    expect(await h.call("bot.getSnapshot")).toMatchObject({
      features, mainSessionId: initial.mainSessionId, pacing: { heartbeatEnabled: false },
      feed: [], goals: [], spaces: [], ideaSections: [],
    });
    expect(h.ctx.botFeatureRuntime.harnessHost.reflect).toBeUndefined();
    expect(h.ctx.rpc.methods()).toContain("bot.updateProfile");
    for (const [key, method, tool] of owned) {
      const id = BOT_FEATURE_IDS[key];
      await h.toggle(id, true);
      if (method) expect(h.ctx.rpc.methods()).toContain(method);
      if (tool) expect(h.ctx.tools.schemas(initial.mainSessionId).filter((t) => t.name === tool)).toHaveLength(1);
    }
    const restored = await h.store.snapshot();
    expect(restored.features).toEqual(all);
    expect(restored.pacing).toEqual(persisted.pacing);
    expect(restored.feedInstructions).toBe(persisted.feedInstructions);
    for (const key of ["feed", "goals", "spaces", "ideaSections"] as const) expect(restored[key]).toEqual(persisted[key]);
  }, 30000);

  it("revokes old preview tickets, cancels exports and restores the same files after re-enable", async () => {
    const h = await setup();
    await h.ctx.webServer.listen(0);
    const st = await h.store.ensureLoaded();
    const body = "A private test fixture";
    const staged = await h.call("bot.files.stageUpload", {
      fileName: "note.md", dataBase64: Buffer.from(body).toString("base64"), mimeType: "text/markdown",
    }) as { localPath: string };
    const preview = async () => await h.call("bot.files.read", { path: staged.localPath }) as { previewUrl: string };
    const first = await preview();
    expect(first.previewUrl).toContain("/bot-files/");
    expect(await (await fetch(first.previewUrl)).text()).toBe(body);
    const local = h.store.computer.localExec;
    const destPath = join(h.store.botWorkspaceDir, "copy.md");
    const started = deferred<void>();
    const delayed = deferred<string>();
    vi.spyOn(local, "resolveReadTarget").mockImplementationOnce(() => {
      started.resolve(undefined);
      return delayed.promise;
    });
    const exported = h.call("bot.files.exportLocal", { path: staged.localPath, destPath }).then(() => false, () => true);
    await started.promise;
    const pending = await h.store.enqueueApproval({
      kind: "shell", title: "Transfer", summary: "Transfer", sessionId: st.mainSessionId,
      commandSignature: "copy_from_box://a -> b",
    });
    await h.toggle("bot-files", false);
    expect(await exported).toBe(true);
    delayed.resolve(staged.localPath);
    expect(await h.store.snapshot()).toMatchObject({ documents: [], media: [], pendingApprovals: [] });
    expect(await h.store.approvePendingForSession(st.mainSessionId)).toEqual([]);
    await expect(h.store.resolveApproval(pending.id, "approved")).rejects.toThrow("bot-files");
    expect((await fetch(first.previewUrl)).status).toBe(404);
    expect(h.ctx.rpc.methods().filter((method) => method.startsWith("bot.files."))).toEqual([]);
    for (const tool of ["bot_present_file", "copy_to_box", "copy_from_box"]) expect(h.ctx.tools.get(tool)).toBeUndefined();
    expect(h.ctx.tools.get("read")).toBeDefined();
    await h.toggle("bot-files", true);
    for (const tool of ["bot_present_file", "copy_to_box", "copy_from_box"]) expect(h.ctx.tools.get(tool)?.pluginId).toBe("bot-files");
    expect(h.ctx.tools.schemas(st.mainSessionId).map((tool) => tool.name)).not.toContain("copy_to_box");
    expect((await h.store.snapshot()).pendingApprovals.map((item) => item.id)).toContain(pending.id);
    expect((await fetch(first.previewUrl)).status).toBe(404);
    const fresh = await preview();
    expect(fresh.previewUrl).not.toBe(first.previewUrl);
    expect(await (await fetch(fresh.previewUrl)).text()).toBe(body);
    expect(existsSync(destPath)).toBe(false);
  }, 30000);

  it("owns exactly one interval, cancels connector requests and never runs a stale tick", async () => {
    const h = await setup();
    await h.toggle("bot-patrol", false);
    await expect(h.store.collectConnectorDelta()).rejects.toThrow("bot-patrol");
    const set = vi.spyOn(globalThis, "setInterval");
    const clear = vi.spyOn(globalThis, "clearInterval");
    await h.toggle("bot-patrol", true);
    const i = set.mock.calls.findIndex(([, ms]) => ms === 60_000);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(set.mock.calls.filter(([, ms]) => ms === 60_000)).toHaveLength(1);
    const timer = set.mock.results[i]?.value;
    const tick = set.mock.calls[i]?.[0];
    const started = deferred<AbortSignal>();
    const response = deferred<Response>();
    const fetch = vi.fn((_url: string, options: { signal: AbortSignal }) => {
      started.resolve(options.signal);
      return response.promise;
    });
    vi.stubGlobal("fetch", fetch);
    await h.store.configureProactive({
      calendar: { enabled: true, icsUrl: "https://calendar.invalid/demo.ics" },
      processSensor: { enabled: false },
    });
    if (typeof tick !== "function") throw new Error("Missing timer");
    tick();
    const signal = await started.promise;
    await h.toggle("bot-patrol", false);
    expect(clear).toHaveBeenCalledWith(timer);
    expect(signal.aborted).toBe(true);
    response.resolve(new Response("not a calendar", { status: 404 }));
    await h.toggle("bot-patrol", true);
    tick();
    const state = await h.store.ensureLoaded();
    expect(state.connectorConfigs?.calendar.lastError).toBeUndefined();
    expect(state.awareness?.lastPatrolAt).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
  }, 30000);

  it("validates all idea requirements before creating any file, space or task", async () => {
    const h = await setup();
    const [item] = await h.store.proposeIdeas([{
      title: "Complete plan", seedPrompt: "Design", description: "Plan that must first be checked",
      capabilities: [
        { kind: "doc", title: "Plan", subtitle: "", ready: false, docPreset: { name: "never.md", summary: "Plan" } },
        { kind: "space", title: "Space", subtitle: "", ready: false },
        { kind: "schedule", title: "Schedule", subtitle: "", ready: false },
        { kind: "goal", title: "Goal", subtitle: "", ready: false },
      ],
    }]);
    const st = await h.store.ensureLoaded();
    const existing = st.spaces.length;
    for (const id of ["bot-files", "bot-goals", "bot-spaces", "schedule"]) {
      await h.toggle(id, false);
      await expect(h.call("bot.ideas.launch", { id: item?.id })).rejects.toThrow(id);
      expect(st.spaces).toHaveLength(existing);
      expect(existsSync(join(h.store.botWorkspaceDir, "docs", "never.md"))).toBe(false);
      await h.toggle(id, true);
      expect(h.ctx.schedule.list()).toHaveLength(0);
    }
  }, 30000);

  it("refreshes the feed without starting patrol, writing ideas or reading and learning disabled preferences", async () => {
    const h = await setup();
    const state = await h.store.ensureLoaded();
    const memory = "- ConfidentialPreference";
    await h.call("bot.memory.save", { content: memory });
    state.inboxItems.push({
      id: "incoming", sender: "Fixture", subject: "Follow up this week", preview: "Test",
      timeLabel: "", unread: true, createdAt: Date.now(),
    });
    const ideas = structuredClone(state.ideaSections);
    const preferences = [...state.learnedPreferences];
    const patrol = vi.spyOn(h.store, "collectConnectorDelta");
    const requests: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      requests.push(url);
      return new Response("{}");
    });
    for (const id of ["bot-patrol", "bot-ideas", "bot-goals", "bot-spaces", "memory"]) await h.toggle(id, false);
    expect(h.store.readMemory()).toBe("");
    await h.call("bot.feed.saveInstructions", { instructions: "Example topic", refreshNow: true });
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.join(" ")).not.toContain("ConfidentialPreference");
    expect(patrol).not.toHaveBeenCalled();
    expect(state.awareness?.lastPatrolAt).toBeUndefined();
    const article = state.feed[0];
    if (!article) throw new Error("Feed did not publish an edition");
    await h.call("bot.feed.toggleLike", { id: article.id, liked: true });
    expect(article.liked).toBe(true);
    expect(state.ideaSections).toEqual(ideas);
    expect(state.learnedPreferences).toEqual(preferences);
    await h.toggle("memory", true);
    expect(await h.call("bot.memory.get")).toMatchObject({ content: memory });
  }, 30000);

  it("drops late patrol and feed results even after re-enabling their plugins", async () => {
    const h = await setup();
    const incoming = deferred<AbortSignal | undefined>();
    const pending = deferred<{ title: string; summary: string }[]>();
    h.ctx.connectors.register({
      id: "slow", pluginId: "slow-plugin", patrol: (signal) => {
        incoming.resolve(signal);
        return pending.promise;
      },
    });
    await h.store.configureProactive({
      appPolicies: { slow: { connected: true, backgroundSync: true } },
      processSensor: { enabled: false },
    });
    const before = await h.store.snapshot();
    const patrol = h.call("bot.patrol.runNow").then(() => false, () => true);
    const signal = await incoming.promise;
    await h.toggle("bot-patrol", false);
    expect(await patrol).toBe(true);
    expect(signal?.aborted).toBe(true);
    await h.toggle("bot-patrol", true);
    pending.resolve([{ title: "Stale", summary: "must not be stored" }]);

    const fetchStarted = deferred<AbortSignal>();
    const fetchDone = deferred<Response>();
    vi.stubGlobal("fetch", (_url: string, options: { signal: AbortSignal }) => {
      fetchStarted.resolve(options.signal);
      return fetchDone.promise;
    });
    const edition = h.call("bot.feed.generateEdition", { force: true }).then(() => false, () => true);
    const fetchSignal = await fetchStarted.promise;
    await h.toggle("bot-feed", false);
    expect(fetchSignal.aborted).toBe(true);
    expect(await edition).toBe(true);
    expect(await h.call("bot.patrol.runNow")).toMatchObject({ triggered: false });
    await h.toggle("bot-feed", true);
    fetchDone.resolve(new Response("{}"));
    const after = await h.store.snapshot();
    expect(after.feed).toEqual(before.feed);
    expect(after.ideaSections).toEqual(before.ideaSections);
    expect(after.pendingApprovals).toEqual(before.pendingApprovals);
  }, 30000);

  it("uses only mounted tools in real chat and cancels an in-flight reflection without applying partial JSON", async () => {
    const h = await setup();
    const state = await h.store.ensureLoaded();
    const session = await h.ctx.sessions.get(state.mainSessionId);
    const harness = h.ctx.botHarness;
    if (!session || !harness) throw new Error("Missing Bot runtime");
    const started = deferred<AbortSignal>();
    const release = deferred<void>();
    const requests: LlmRequest[] = [];
    let reflections = 0;
    const late = "Late preference";
    h.ctx.llm.registerAdapter({ id: "fixture", name: "Bot fixture", api: "fixture", baseUrl: "http://mock.local" }, {
      async *stream(req: LlmRequest, signal: AbortSignal): AsyncIterable<StreamChunk> {
        requests.push(req);
        if (req.sessionId?.endsWith(":reflect")) {
          reflections++;
          yield { type: "text-delta", index: 0, text: JSON.stringify({
            preferences: [reflections === 1 ? late : "After restore"],
            goals: [{ title: "Should stay hidden", category: "Test" }],
            space: { title: "Should stay hidden", description: "Test" },
            ideas: [{ title: "Should stay hidden", description: "Test" }],
          }) };
          if (reflections === 1) {
            started.resolve(signal);
            await release.promise;
          }
        } else {
          yield { type: "text-delta", index: 0, text: "An ordinary response." };
        }
        yield { type: "finish", reason: "stop" };
      },
    });
    const model = { provider: "fixture", model: "test" };
    session.setModel(model);
    const prompt = async () => {
      harness.prompt(session, [{ type: "text", text: "Build a plan to summarize recent progress." }]);
      await harness.idle(session.id);
    };
    await prompt();
    const inFlight = await started.promise;
    await h.toggle("bot-reflection", false);
    expect(inFlight.aborted).toBe(true);
    release.resolve(undefined);
    for (const id of ["bot-files", "bot-goals", "bot-ideas", "bot-spaces", "bot-feed", "bot-patrol", "schedule"]) {
      await h.toggle(id, false);
    }
    await prompt();
    expect(reflections).toBe(1);
    const request = requests.at(-1);
    const names = request?.tools?.map((tool) => tool.name) ?? [];
    expect(names).toContain("bot_remember_preference");
    for (const name of ["bot_manage_goal", "bot_propose_idea", "bot_manage_space", "bot_publish_briefing",
      "bot_manage_schedule", "bot_watch_process", "bot_sense_apps", "bot_present_file", "copy_to_box", "copy_from_box"]) {
      expect(names).not.toContain(name);
      expect(request?.system).not.toContain(name);
    }
    expect(request?.system).not.toContain("Heartbeat");
    await h.toggle("bot-reflection", true);
    await prompt();
    await vi.waitFor(() => expect(state.learnedPreferences).toContain("After restore"));
    expect(state.learnedPreferences).not.toContain(late);
    expect([...state.spaces, ...state.goals, ...state.ideaSections.flatMap((s) => s.items)]
      .some((item) => item.title === "Should stay hidden")).toBe(false);
  }, 30000);

  it("removes the built-in runtime when an external plugin replaces the same ID", async () => {
    const h = await setup();
    const id = "bot-feed";
    const override = join(h.botDataDir, "plugins", id);
    mkdirSync(override, { recursive: true });
    writeFileSync(join(override, "package.json"), JSON.stringify({
      name: "alternate-feed", version: "1.0.0",
      qianji: { id, name: "Alternate Feed", targets: ["bot"], host: "./host.ts", inject: ["rpc"] },
    }));
    writeFileSync(join(override, "host.ts"), `
      export function apply(ctx) { ctx.rpc.method("alternate.feed", () => ({ok:true})); }
    `);
    await h.manager.sync({ reason: "reloaded" });
    expect(await h.call("alternate.feed")).toEqual({ ok: true });
    expect((await h.store.snapshot()).features?.feed).toBe(false);
    expect(h.ctx.tools.get("bot_publish_briefing")).toBeUndefined();
    expect(h.ctx.rpc.methods()).not.toContain("bot.feed.create");
    await h.manager.remove(id);
    expect((await h.store.snapshot()).features).toEqual(all);
    expect(h.ctx.rpc.methods()).toContain("bot.feed.create");
    expect(h.ctx.rpc.methods()).not.toContain("alternate.feed");
  }, 30000);
});
