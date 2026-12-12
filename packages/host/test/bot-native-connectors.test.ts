import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { RpcHandler } from "@qianji/rpc";
import { builtinPluginDefinitions } from "../src/agent-plugins.ts";
import { readHarnessConfig } from "../src/harness-config.ts";
import { startBotCompanionHost } from "../src/bot-host.ts";
import { createHost } from "../src/host.ts";
import { readPluginManifest } from "../src/plugin-manifest.ts";
import { resolveTargetsAndScopes } from "../src/plugin-scopes.ts";
import { WebServer } from "../src/web-server.ts";

describe("Bot native connector plugin ownership", () => {
  it("restricts both directions even when obsolete scopes opt into both hosts", () => {
    const dir = mkdtempSync(join(tmpdir(), "qj-agent-targets-"));
    try {
      const definitions = builtinPluginDefinitions(dir, readHarnessConfig(join(dir, "harness.json")).config, {
        gateway: { token: "test", pageOrigins: [] },
      });
      for (const id of ["swarm", "swarm-rpc", "task-recovery", "code-insights", "bot-entry"]) {
        const targets = definitions.find(p => p.id === id)?.targets ?? readPluginManifest(resolve("plugins", id), "builtin").targets;
        expect(resolveTargetsAndScopes({
          id, tier: "builtin", enabled: true, canDisable: true, manifestTargets: targets, storedScopes: { bot: true, agent: true },
        }).scopes).toEqual({ bot: false, agent: true });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("unloads tools, OAuth and patrols independently, preserves accounts and restores after override", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "qj-bot-plugins-"));
    const version = "0.4.2";
    const parent = createHost({ dataDir, version, plugins: [[WebServer, { pageOrigins: [] }]] });
    const botDataDir = join(dataDir, "bot");
    try {
      await parent.start();
      const bot = await startBotCompanionHost({
        version, rootDataDir: dataDir, botDataDir, token: "test", parentWebServer: parent.ctx.webServer,
        defaultModel: () => undefined, reloadProviders: async () => [],
        bundledPluginsDirs: [], bundledSkillsDirs: [resolve("skills")],
      });
      try {
        const ctx = bot.host.ctx;
        const manager = bot.pluginManager;
        const store = ctx.botConnectorRuntime.store;
        const plugins = await manager.list();
        for (const id of ["bot-mode", "bot-github", "bot-google-workspace"]) {
          const entry = plugins.find(p => p.id === id);
          expect(entry?.targets).toEqual(["bot"]);
          expect(resolveTargetsAndScopes({
            id, tier: "builtin", enabled: true, canDisable: true, manifestTargets: entry?.targets,
            storedScopes: { bot: true, agent: true },
          }).scopes).toEqual({ bot: true, agent: false });
        }
        const tools = (name: string) => ctx.tools.listDefinitions().filter((def) => def.pluginId === name);
        const methods = (name: string) => ctx.rpc.methods().filter((m) => m.startsWith("bot.connector." + name));
        const cards = () => ctx.connectors.list().filter(c => !c.dedicatedSettings).map((c) => c.id).sort();
        expect(ctx.connectors.list().filter(c => c.dedicatedSettings)).toHaveLength(9);
        const call = async (name: string, args: Record<string, unknown> = {}) => {
          const handler = (ctx.rpc as unknown as { handlers: Map<string, RpcHandler> }).handlers.get(name);
          if (!handler) throw new Error("Missing " + name);
          return await handler(args, { signal: new AbortController().signal, notify: () => {} });
        };
        const github = "bot-github", google = "bot-google-workspace";
        expect((await ctx.commands.list(dataDir)).map((c) => c.name).filter((s) => /swarm/.test(s))).toEqual([]);
        const expectBoth = () => {
          expect(cards()).toEqual(["calendar", "github", "gmail", "google_drive"]);
          expect(tools(github)).toHaveLength(5);
          expect(tools(google)).toHaveLength(6);
          expect(methods("google")).toHaveLength(5);
          expect(methods("github")).toHaveLength(7);
        };
        expectBoth();
        expect(await call("bot.connector.pluginCatalog")).toMatchObject({
          items: expect.arrayContaining([
            expect.objectContaining({ pluginId: github, nativeOAuth: "github" }),
            expect.objectContaining({ pluginId: google, nativeOAuth: "google" }),
          ]),
        });
        const policy = { connected: true, authKind: "oauth" as const, policy: "always-ask" as const };
        await store.configureProactive({
          github: { enabled: true, watchedRepos: [], permission: "ask-write" },
          appPolicies: { github: policy, gmail: policy, google_drive: policy },
        });
        const approval = await store.enqueueApproval({
          kind: "github-comment", title: "Review", summary: "Pending", commandSignature: "github-comment",
        });
        await manager.setScope(github, "bot", false);
        expect(cards()).toEqual(["calendar", "gmail", "google_drive"]);
        expect(tools(github)).toHaveLength(0);
        expect(methods("github")).toEqual([]);
        await expect(call("bot.connector.pluginConnect", { pluginId: github, connectorId: "github" }))
          .rejects.toThrow("官方授权");
        await expect(call("bot.mcp.save", { server: { id: "preset-mcp-github" } })).rejects.toThrow("未启用");
        expect(tools(google)).toHaveLength(6);
        expect((await store.testConnector("github")).message).toContain("插件未启用");
        expect(store.connectorsHub.native.unavailable("github-comment")).toContain("插件未启用");
        const onlyGoogle = await store.snapshot();
        expect(onlyGoogle.pendingApprovals.some((item) => item.id === approval.id)).toBe(false);
        await expect(store.resolveApproval(approval.id, "approved")).rejects.toThrow("插件未启用");
        expect(onlyGoogle.connectorConfigs.appPolicies?.github).toBeUndefined();
        expect(onlyGoogle.connectorConfigs.appPolicies?.gmail?.connected).toBe(true);
        expect(onlyGoogle.connectors.some((c) => c.id === "github")).toBe(false);
        await manager.setScope(google, "bot", false);
        expect(cards()).toEqual([]);
        expect(await call("bot.connector.pluginCatalog")).toEqual({ items: [] });
        expect(methods("google")).toEqual([]);
        expect(tools(google)).toHaveLength(0);
        expect((await store.testConnector("email")).message).toContain("插件未启用");
        expect((await store.collectConnectorDelta()).newGitHubItems).toEqual([]);
        expect((await store.snapshot()).connectorConfigs.appPolicies?.gmail).toBeUndefined();
        expect((await store.ensureLoaded()).connectorConfigs?.appPolicies?.gmail?.connected).toBe(true);
        await manager.setScope(github, "bot", true);
        expect(cards()).toEqual(["github"]);
        expect((await store.snapshot()).pendingApprovals.some((item) => item.id === approval.id)).toBe(true);
        await manager.setScope(google, "bot", true);
        expectBoth();
        expect((await store.snapshot()).connectorConfigs.appPolicies).toMatchObject({ github: policy, gmail: policy });

        const override = join(botDataDir, "plugins", github);
        mkdirSync(override, { recursive: true });
        writeFileSync(join(override, "package.json"), JSON.stringify({
          name: "custom-github", version: "1.0.0",
          qianji: { id: github, name: "Custom GitHub", targets: ["bot"], host: "./host.ts", inject: ["connectors"] },
        }));
        writeFileSync(join(override, "host.ts"), `
          export function apply(ctx) { ctx.connectors.register({id:"custom",name:"Alternative"}); }
        `);
        await manager.sync({ reason: "reloaded" });
        expect(cards()).toEqual(["calendar", "custom", "gmail", "google_drive"]);
        expect(methods("github")).toEqual([]);
        expect(tools(github)).toHaveLength(0);
        await manager.remove(github);
        expectBoth();
      } finally {
        await bot.stop();
      }
    } finally {
      await parent.stop();
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 });
    }
  }, 30000);
});
