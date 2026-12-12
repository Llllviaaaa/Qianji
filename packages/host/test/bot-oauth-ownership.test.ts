import type { RpcHandler } from "@qianji/rpc";
import { describe, expect, it, vi } from "vitest";
import { pollGitHubDeviceFlow, startGitHubDeviceFlow } from "../../bot/src/connectors/github-device-flow.ts";
import { mcpAuth } from "../../bot/src/connectors/oauth-lifecycle.ts";
import { deferred, setup } from "./bot-feature-fixture.ts";

const github = "bot-github";
const google = "bot-google-workspace";
const githubKey = "preset-mcp-github";
const gmailKey = "google-oauth/gmail";
const policy = { connected: true, authKind: "oauth" as const, policy: "read-only-auto" as const };
const record = { accessToken: "fixture", issuer: "fixture", tokenType: "Bearer", tokenEndpoint: "", clientId: "" };

describe("native OAuth registration ownership", () => {
  it("cancels a delayed native tool on unmount and never retries a stale 401 after hot reload", async () => {
    const h = await setup();
    const vault = h.ctx.botConnectorRuntime.mcpOAuthStore;
    await vault.save(githubKey, record);
    await h.store.configureProactive({ appPolicies: { github: policy } });
    const start = deferred<AbortSignal | null | undefined>();
    const response = deferred<Response>();
    const retry = vi.spyOn(vault, "onUnauthorized");
    const fetcher = vi.fn((_input: unknown, opts?: RequestInit) => { start.resolve(opts?.signal); return response.promise; });
    vi.stubGlobal("fetch", fetcher);
    const registration = h.ctx.connectors.get("github");
    expect(registration?.signal).toBe(h.store.connectorsHub.native.github?.signal);
    const pending = h.invoke("github_list_repos", {});
    const signal = await start.promise;
    await h.toggle(github, false);
    expect(signal?.aborted).toBe(true);
    expect(registration?.signal.aborted).toBe(true);
    expect(h.store.connectorsHub.native.github).toBeUndefined();
    expect((await pending).isError).toBe(true);
    await h.toggle(github, true);
    response.resolve(new Response(null, { status: 401 }));
    await new Promise(resolve => setImmediate(resolve));
    expect(retry).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(h.ctx.connectors.get("github")?.signal).not.toBe(registration?.signal);
    vi.stubGlobal("fetch", async () => Response.json([]));
    expect((await h.invoke("github_list_repos", {})).isError).not.toBe(true);
  }, 20_000);

  it("retires all three Google accounts, pending RPCs and captured handlers but retains separate IMAP and GitHub", async () => {
    const h = await setup();
    const state = await h.store.ensureLoaded();
    const vault = h.ctx.botConnectorRuntime.mcpOAuthStore;
    const start = deferred<void>(), old = deferred<typeof record>();
    const load = vi.spyOn(vault, "load").mockImplementationOnce(async () => { start.resolve(); return old.promise; });
    const fetcher = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", fetcher);
    const registrations = ["gmail", "calendar", "google_drive"].map(id => h.ctx.connectors.get(id));
    const methods = (h.ctx.rpc as unknown as { handlers: Map<string, RpcHandler> }).handlers;
    const retained = methods.get("bot.connector.googleOAuthConnect");
    if (!retained) throw new Error("Google OAuth not registered");
    const pending = h.call("bot.connector.googleOAuthConnect", { connectorId: "gmail" }).catch(() => "cancelled");
    await start.promise;
    await h.toggle(google, false);
    expect(await pending).toBe("cancelled");
    expect(registrations.every(reg => reg?.signal.aborted)).toBe(true);
    expect(h.store.connectorsHub.native.google).toBeUndefined();
    expect(h.ctx.connectors.get("builtin:email")).toBeDefined();
    expect(h.ctx.connectors.get("github")?.signal.aborted).toBe(false);
    expect(h.ctx.tools.get("gmail_search_messages")).toBeUndefined();
    await h.toggle(google, true);
    old.resolve(record);
    await expect(Promise.resolve(retained({ connectorId: "gmail" }, {
      signal: new AbortController().signal, notify() {},
    }))).rejects.toThrow();
    await new Promise(resolve => setImmediate(resolve));
    expect(load).toHaveBeenCalledTimes(1);
    expect(fetcher).not.toHaveBeenCalled();
    expect(state.connectorConfigs?.appPolicies?.gmail).toBeUndefined();
    expect(h.ctx.connectors.listByPlugin(google)).toHaveLength(3);
  }, 20_000);

  it("does not transfer an existing OAuth policy to a replacement using the same account and plugin ID", async () => {
    const h = await setup();
    await h.store.configureProactive({ appPolicies: { github: policy } });
    await h.toggle(github, false);
    const remove = h.ctx.connectors.register({ id: "github", pluginId: github, nativeOAuth: "github" });
    const execute = vi.fn(() => ({ content: [] }));
    const removeTool = h.ctx.tools.register({ name: "alias_read", pluginId: github, connectorId: "github", readOnly: true,
      description: "fixture", parameters: { type: "object" }, execute });
    expect(h.ctx.connectors.get("github")?.nativeOAuth).toBeUndefined();
    expect(h.store.isAppPolicyConnectedSync("github", github)).toBe(false);
    expect((await h.invoke("alias_read", {})).isError).toBe(true);
    await expect(h.call("bot.connector.pluginDisconnect", { connectorId: "github", pluginId: github })).rejects.toThrow("OAuth");
    await expect(h.call("bot.connector.oauthDisconnect", { serverId: githubKey })).rejects.toThrow("未启用");
    await expect(h.call("bot.configure", { github: { token: "must-not-write" } })).rejects.toThrow("未启用");
    await expect(h.call("bot.configure", { appPolicies: { github: null } })).rejects.toThrow("未启用");
    expect(execute).not.toHaveBeenCalled();
    removeTool();
    remove();
    await h.toggle(github, true);
    expect(h.store.isAppPolicyConnectedSync("github", github)).toBe(true);
  }, 20_000);

  it("limits preset credentials to their own service and keeps a manual MCP account independent", async () => {
    const h = await setup();
    const vault = h.ctx.botConnectorRuntime.mcpOAuthStore;
    const auth = mcpAuth(vault, h.store.connectorsHub.native);
    for (const id of [githubKey, gmailKey, "manual"]) await vault.save(id, record);
    const endpoint = "https://api.githubcopilot.com/mcp/";
    expect(await auth.headers(githubKey, endpoint)).toMatchObject({ Authorization: "Bearer fixture" });
    for (const url of ["https://enterprise.invalid/mcp/", "http://api.githubcopilot.com/mcp/", endpoint + "../unrelated"]) {
      expect(await auth.headers(githubKey, url)).toBeUndefined();
      await expect(h.call("bot.mcp.save", { server: { id: githubKey, url } })).rejects.toThrow("预设地址");
    }
    expect(await auth.headers(gmailKey, endpoint)).toBeUndefined();
    await expect(h.call("bot.connector.oauthSaveBearer", { serverId: gmailKey, token: "alias" })).rejects.toThrow();
    await h.toggle(github, false);
    expect(await auth.headers(githubKey, endpoint)).toBeUndefined();
    expect(await auth.headers("manual", "https://local.invalid")).toMatchObject({ Authorization: "Bearer fixture" });
    expect((await vault.load(gmailKey))?.accessToken).toBe("fixture");
  }, 20_000);

  it("keeps explicit enterprise settings and refuses to use a GitHub login or move its credential across addresses", async () => {
    const h = await setup();
    const fetcher = vi.fn(async () => Response.json([]));
    vi.stubGlobal("fetch", fetcher);
    const apiBase = "https://enterprise.invalid/api/v3";
    await h.store.configureProactive({ github: { enabled: true, apiBase, token: "fixture-private", watchedRepos: ["org/repo"] } });
    await expect(h.call("bot.connector.githubOAuthConnect", {})).rejects.toThrow("自定义服务地址");
    await expect(h.call("bot.configure", { github: { apiBase: "https://other.invalid" } })).rejects.toThrow("新地址");
    expect((await h.store.snapshot()).connectorConfigs.github?.apiBase).toBe(apiBase);
    expect(fetcher).not.toHaveBeenCalled();
    expect((await h.store.testConnector("github")).ok).toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
  }, 20_000);

  it("cannot resume an old GitHub device authorization in another mount", async () => {
    const lifetime = new AbortController();
    const flow = await startGitHubDeviceFlow("fixture", {
      lifetime: lifetime.signal, openBrowser: async () => {},
      fetchImpl: async () => Response.json({ device_code: "test", user_code: "fixture", verification_uri: "https://fixture.invalid" }),
    });
    lifetime.abort();
    const exchange = vi.fn(async () => Response.json({}));
    await expect(pollGitHubDeviceFlow(flow.flowId, {
      lifetime: new AbortController().signal, pollIntervalMs: 0, fetchImpl: exchange,
    })).rejects.toThrow("已过期");
    expect(exchange).not.toHaveBeenCalled();
  });
});
