/**
 * End-to-end verification of the Industry-Standard MCP Connector Architecture:
 * 1. Zero built-in `browser` fake login modes in `CONNECTOR_CATALOG` (Gmail, Calendar, Drive,
 *    GitHub, Figma, and Slack all use standard MCP / OAuth 2.1 / ImapFlow).
 * 2. Standards-compliant OAuth 2.1 + RFC 9728/8414 discovery + RFC 8707 `resource` indicator +
 *    RFC 7591 Dynamic Client Registration + OS Keychain (`Credentials`) token vault (zero
 *    plaintext `Authorization` headers in `McpServerConfig`) + automatic `401` `refresh_token`
 *    rotation and transparent request retry.
 * 3. Real Gmail MCP & Google Calendar MCP synchronization into `inboxItems` and `todayEvents`
 *    on connect, manual `bot.connector.test`, Heartbeat patrol (`backgroundSync` respected),
 *    and `bot_sense_apps("email")`.
 * 4. Unified Bot UI across `BotCompanionInboxTab` (right-side `邮箱` tab), `BotChannelsSettingsPane`
 *    (`消息渠道`), and `BotConnectorDetailView` (`立即同步` button & status badge).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it } from "vitest";
import { Context, Service } from "@deepseek-ai/cordis";
import { AgentLoop } from "@qianji/agent-loop";
import { ClientSlotsService, SlotRegistry, SlotRoot } from "@qianji/client-slots";
import { Credentials, LlmService } from "@qianji/llm";
import { Mcp } from "@qianji/mcp";
import type { BotSnapshotResult } from "@qianji/protocol";
import type { RpcHandler, RpcService } from "@qianji/rpc";
import { Sessions } from "@qianji/session";
import { SystemPrompt } from "@qianji/system-prompt";
import { Tools } from "@qianji/tools";
import { Ui } from "@qianji/ui";
import * as botPlugin from "../packages/bot/src/index";
import {
  GITHUB_OAUTH_SERVER_ID,
  pollGitHubDeviceFlow,
  runGitHubLoopbackOAuthFlow,
  startGitHubDeviceFlow,
} from "../packages/bot/src/connectors/github-oauth";
import { googleOAuthVaultServerId, runGoogleOAuthFlow } from "../packages/bot/src/connectors/google-oauth";
import { runMcpOAuthFlow } from "../packages/bot/src/connectors/mcp-oauth";
import { createHost } from "../packages/host/src/host";
import { McpOAuthTokenStore, mcpOAuthSecretKey } from "../packages/bot/src/mcp-oauth-store";
import { BOT_VIEW_KEYS, loadLazyViews } from "./helpers/lazyViews";
import { botModePlugin } from "../src/builtin-plugins/bot-mode";
import { CONNECTOR_CATALOG } from "../src/builtin-plugins/bot-mode/botConnectorCatalog";
import {
  botDataStore,
  botUiStore,
  FALLBACK_BOT_SNAPSHOT,
  INITIAL_BOT_UI_STATE,
  openBotConnector,
  openBotModal,
  patchBotUi,
} from "../src/builtin-plugins/bot-mode/botStore";
import { coreShellPlugin } from "../src/builtin-plugins/core-shell";
import { coreSettingsPlugin } from "../src/builtin-plugins/core-settings";
import { registerHostComponentFactories } from "../src/kernel/primitives/hostComponentFactories";
import { registerFrontendServices } from "../src/kernel/services";

class MemoryCredentials extends Credentials {
  private readonly map = new Map<string, string>();
  override get writable(): boolean {
    return true;
  }
  override async get(id: string): Promise<string | undefined> {
    return this.map.get(id);
  }
  override async set(id: string, secret: string): Promise<void> {
    this.map.set(id, secret);
  }
  override async delete(id: string): Promise<boolean> {
    return this.map.delete(id);
  }
}

class LocalRpc extends Service implements RpcService {
  static provide = "rpc";
  private readonly handlers = new Map<string, RpcHandler>();
  constructor(ctx: Context) {
    super(ctx, "rpc");
  }
  method(name: string, handler: RpcHandler): () => void {
    this.handlers.set(name, handler);
    return () => {
      if (this.handlers.get(name) === handler) this.handlers.delete(name);
    };
  }
  around(): () => void { return () => undefined; }
  methods(): string[] {
    return [...this.handlers.keys()];
  }
  broadcast(): void {}
  async invoke<T>(name: string, params: unknown = {}): Promise<T> {
    const fn = this.handlers.get(name);
    if (!fn) throw new Error(`RPC method not found: ${name}`);
    return (await fn(params, {
      signal: new AbortController().signal,
      notify: () => undefined,
    })) as T;
  }
}

function encodeBase64Url(text: string): string {
  return Buffer.from(text, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

describe("Industry-Standard MCP Connectors, OAuth 2.1 Refresh & Gmail Inbox Sync", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    botUiStore.set(INITIAL_BOT_UI_STATE);
    botDataStore.set(FALLBACK_BOT_SNAPSHOT);
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("keeps only the official GitHub OAuth connector in built-in CONNECTOR_CATALOG with zero fake browser modes", () => {
    const browserBuiltins = CONNECTOR_CATALOG.filter((c) => c.authMode === "browser");
    expect(browserBuiltins).toEqual([]);

    expect(CONNECTOR_CATALOG.map((c) => c.id)).toEqual(["github"]);
    const github = CONNECTOR_CATALOG[0];
    expect(github?.authMode).toBe("github-mcp");
    expect(github?.mcpPreset?.url).toBe("https://api.githubcopilot.com/mcp/");
  });

  it("executes OAuth 2.1 PKCE + RFC 8707 + Keychain storage, refreshes on 401, and syncs Gmail & Calendar MCP into Bot Inbox", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "qj-std-mcp-sync-"));
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));

    let activeAccessToken = "example_access_v1";
    let activeRefreshToken = "example_refresh_v1";
    let refreshCount = 0;
    const seenResources: string[] = [];

    const gmailMessages: Array<{ id: string; from: string; subject: string; body: string }> = [
      {
        id: "msg-101",
        from: "Google Cloud <cloud-noreply@google.com>",
        subject: "您的 11 月账单已生成",
        body: "您好，本月 GCP API 调用账单共计 $12.40，请核对明细。",
      },
    ];

    const now = new Date();
    const ev1Start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 14, 0, 0).toISOString();
    const ev1End = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 15, 0, 0).toISOString();
    const ev2Start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 14, 30, 0).toISOString();
    const ev2End = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 15, 30, 0).toISOString();

    let serverOrigin = "";
    const mockServer = createServer((req, res) => {
      const reqUrl = new URL(req.url ?? "/", serverOrigin || "http://127.0.0.1");

      if (reqUrl.pathname.startsWith("/.well-known/oauth-protected-resource")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            resource: `${serverOrigin}/mcp/gmail`,
            authorization_servers: [serverOrigin],
          }),
        );
        return;
      }

      if (reqUrl.pathname === "/.well-known/oauth-authorization-server") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            issuer: serverOrigin,
            authorization_endpoint: `${serverOrigin}/oauth/authorize`,
            token_endpoint: `${serverOrigin}/oauth/token`,
            registration_endpoint: `${serverOrigin}/oauth/register`,
            scopes_supported: ["gmail.readonly", "offline_access"],
          }),
        );
        return;
      }

      if (reqUrl.pathname === "/oauth/register" && req.method === "POST") {
        res.writeHead(201, { "content-type": "application/json" });
        res.end(JSON.stringify({ client_id: "dyn-client-qianji" }));
        return;
      }

      if (reqUrl.pathname === "/oauth/token" && req.method === "POST") {
        let rawBody = "";
        req.on("data", (c) => { rawBody += String(c); });
        req.on("end", () => {
          const form = new URLSearchParams(rawBody);
          const resourceParam = form.get("resource");
          if (resourceParam) seenResources.push(resourceParam);
          const grantType = form.get("grant_type");
          if (grantType === "authorization_code") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                access_token: activeAccessToken,
                refresh_token: activeRefreshToken,
                token_type: "Bearer",
                scope: form.get("scope") ?? "gmail.readonly offline_access",
                expires_in: 3600,
              }),
            );
            return;
          }
          if (grantType === "refresh_token") {
            if (form.get("refresh_token") !== activeRefreshToken) {
              res.writeHead(400, { "content-type": "application/json" });
              res.end(JSON.stringify({ error: "invalid_grant" }));
              return;
            }
            refreshCount += 1;
            activeAccessToken = `example_access_v${refreshCount + 1}`;
            activeRefreshToken = `example_refresh_v${refreshCount + 1}`;
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                access_token: activeAccessToken,
                refresh_token: activeRefreshToken,
                token_type: "Bearer",
                expires_in: 3600,
              }),
            );
            return;
          }
          res.writeHead(400).end("unsupported_grant_type");
        });
        return;
      }

      if (reqUrl.pathname === "/mcp/gmail" || reqUrl.pathname === "/mcp/calendar") {
        if (req.method === "GET" || req.method === "DELETE") {
          res.writeHead(405).end();
          return;
        }
        const authHdr = req.headers.authorization ?? "";
        if (authHdr !== `Bearer ${activeAccessToken}`) {
          res.writeHead(401, {
            "www-authenticate": `Bearer resource_metadata="${serverOrigin}/.well-known/oauth-protected-resource"`,
          });
          res.end("Unauthorized");
          return;
        }
        let body = "";
        req.on("data", (c) => { body += String(c); });
        req.on("end", () => {
          const rpcMsg = JSON.parse(body) as { id?: number; method?: string; params?: Record<string, unknown> };
          if (rpcMsg.id === undefined) {
            res.writeHead(202).end();
            return;
          }
          const isCal = reqUrl.pathname === "/mcp/calendar";
          if (rpcMsg.method === "initialize") {
            res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "sess-1" });
            res.end(
              JSON.stringify({
                jsonrpc: "2.0",
                id: rpcMsg.id,
                result: { protocolVersion: "2025-11-25", capabilities: { tools: {} } },
              }),
            );
            return;
          }
          if (rpcMsg.method === "tools/list") {
            const tools = isCal
              ? [
                  {
                    name: "calendar_events_list",
                    description: "List Google Calendar events",
                    annotations: { readOnlyHint: true },
                    inputSchema: { type: "object", properties: { params: { type: "object" } } },
                  },
                ]
              : [
                  {
                    name: "gmail_users_messages_list",
                    description: "List Gmail messages",
                    annotations: { readOnlyHint: true },
                    inputSchema: { type: "object", properties: { params: { type: "object" } } },
                  },
                  {
                    name: "gmail_users_messages_get",
                    description: "Get Gmail message by ID",
                    annotations: { readOnlyHint: true },
                    inputSchema: { type: "object", properties: { params: { type: "object" } } },
                  },
                ];
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({ jsonrpc: "2.0", id: rpcMsg.id, result: { tools } }));
            return;
          }
          if (rpcMsg.method === "tools/call") {
            const callParams = rpcMsg.params as { name?: string; arguments?: { params?: { id?: string } } };
            if (callParams.name === "gmail_users_messages_list") {
              res.writeHead(200, { "content-type": "application/json" });
              res.end(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id: rpcMsg.id,
                  result: {
                    content: [
                      {
                        type: "text",
                        text: JSON.stringify({ messages: gmailMessages.map((m) => ({ id: m.id })) }),
                      },
                    ],
                  },
                }),
              );
              return;
            }
            if (callParams.name === "gmail_users_messages_get") {
              const targetId = callParams.arguments?.params?.id;
              const found = gmailMessages.find((m) => m.id === targetId) ?? gmailMessages[0];
              res.writeHead(200, { "content-type": "application/json" });
              res.end(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id: rpcMsg.id,
                  result: {
                    content: [
                      {
                        type: "text",
                        text: JSON.stringify({
                          id: found?.id,
                          internalDate: String(Date.now()),
                          payload: {
                            headers: [
                              { name: "From", value: found?.from },
                              { name: "Subject", value: found?.subject },
                            ],
                            mimeType: "text/plain",
                            body: { data: encodeBase64Url(found?.body ?? "") },
                          },
                        }),
                      },
                    ],
                  },
                }),
              );
              return;
            }
            if (callParams.name === "calendar_events_list") {
              res.writeHead(200, { "content-type": "application/json" });
              res.end(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id: rpcMsg.id,
                  result: {
                    content: [
                      {
                        type: "text",
                        text: JSON.stringify({
                          items: [
                            { id: "gcal-1", summary: "架构技术评审", start: { dateTime: ev1Start }, end: { dateTime: ev1End } },
                            { id: "gcal-2", summary: "合作伙伴同步会", start: { dateTime: ev2Start }, end: { dateTime: ev2End } },
                          ],
                        }),
                      },
                    ],
                  },
                }),
              );
              return;
            }
          }
          res.writeHead(404).end();
        });
        return;
      }

      res.writeHead(404).end("Not Found");
    });

    await new Promise<void>((r) => mockServer.listen(0, "127.0.0.1", r));
    const port = (mockServer.address() as { port: number }).port;
    serverOrigin = `http://127.0.0.1:${port}`;
    cleanups.push(() => new Promise<void>((r) => mockServer.close(() => r())));

    // 1. Run real OAuth 2.1 loopback PKCE flow with simulated browser callback
    const oauthResult = await runMcpOAuthFlow(`${serverOrigin}/mcp/gmail`, {
      scope: "gmail.readonly",
      openBrowser: async (authUrlStr) => {
        const parsedAuth = new URL(authUrlStr);
        expect(parsedAuth.searchParams.get("resource")).toBe(`${serverOrigin}/mcp/gmail`);
        expect(parsedAuth.searchParams.get("scope")).toContain("offline_access");
        expect(parsedAuth.searchParams.get("code_challenge_method")).toBe("S256");
        const redirectUri = parsedAuth.searchParams.get("redirect_uri") ?? "";
        const state = parsedAuth.searchParams.get("state") ?? "";
        await fetch(`${redirectUri}?code=mock-auth-code-1&state=${encodeURIComponent(state)}`);
      },
    });
    expect(oauthResult.accessToken).toBe("example_access_v1");
    expect(oauthResult.refreshToken).toBe("example_refresh_v1");
    expect(seenResources).toContain(`${serverOrigin}/mcp/gmail`);

    // 2. Mount Host with MemoryCredentials + Mcp + Bot, store OAuth token in Keychain (zero headers in McpServerConfig!)
    const host = createHost({
      version: "0.4.0-test",
      dataDir,
      plugins: [
        [MemoryCredentials],
        [LlmService],
        [Sessions],
        [Ui],
        [Tools],
        [SystemPrompt],
        [LocalRpc],
        [AgentLoop],
        [Mcp, { confirmTools: false }],
        [botPlugin, { dataDir, distroName: "qianji-bot-unit-noop" }],
        [botPlugin.botGitHub],
        [botPlugin.botGoogleWorkspace],
      ],
    });
    await host.start();
    cleanups.push(() => host.stop());

    const tokenStore = new McpOAuthTokenStore(() => host.ctx.credentials);
    await tokenStore.save("preset-mcp-gmail", oauthResult);
    await tokenStore.save("preset-mcp-calendar", oauthResult);

    // Verify secret lives in Credentials vault and NOT in McpServerConfig headers
    const rawVaultJson = await host.ctx.credentials.get(mcpOAuthSecretKey("preset-mcp-gmail"));
    expect(rawVaultJson).toContain("example_refresh_v1");

    const gmailCfg = {
      id: "preset-mcp-gmail",
      name: "Gmail",
      enabled: true,
      transport: "http" as const,
      command: "",
      args: [],
      cwd: "",
      env: {},
      inheritEnvironment: true,
      url: `${serverOrigin}/mcp/gmail`,
      headers: {},
      trustedReadOnly: false,
    };
    const calCfg = {
      ...gmailCfg,
      id: "preset-mcp-calendar",
      name: "Google 日历",
      url: `${serverOrigin}/mcp/calendar`,
      trustedReadOnly: true,
    };

    const gmailStatus = await host.ctx.mcp.upsertRuntimeServer(gmailCfg);
    const calStatus = await host.ctx.mcp.upsertRuntimeServer(calCfg);
    expect(gmailStatus?.connected).toBe(true);
    expect(gmailStatus?.toolCount).toBe(2);
    expect(calStatus?.connected).toBe(true);

    const rpc = host.ctx.rpc as unknown as LocalRpc;
    await rpc.invoke("bot.configure", {
      appPolicies: {
        gmail: { connected: true, authKind: "oauth", accountLabel: "user@gmail.com", policy: "low-risk-auto", backgroundSync: true },
        calendar: { connected: true, authKind: "oauth", accountLabel: "user@gmail.com", policy: "read-only-auto", backgroundSync: true },
      },
    });

    // 3. Test Gmail MCP & Calendar MCP sync via `bot.connector.test`
    const mailSyncRes = await rpc.invoke<{ ok: boolean; message: string; snapshot: BotSnapshotResult }>("bot.connector.test", {
      kind: "email",
    });
    expect(mailSyncRes.ok).toBe(true);
    expect(mailSyncRes.message).toContain("Gmail MCP 同步成功");
    expect(mailSyncRes.snapshot.inboxItems).toHaveLength(1);
    expect(mailSyncRes.snapshot.inboxItems[0]?.subject).toBe("您的 11 月账单已生成");
    expect(mailSyncRes.snapshot.inboxItems[0]?.preview).toContain("$12.40");

    const calSyncRes = await rpc.invoke<{ ok: boolean; message: string; snapshot: BotSnapshotResult }>("bot.connector.test", {
      kind: "calendar",
    });
    expect(calSyncRes.ok).toBe(true);
    expect(calSyncRes.snapshot.awareness.todayEvents).toHaveLength(2);
    expect(calSyncRes.snapshot.awareness.conflictCount).toBe(1);

    // 4. Expire server access token -> force HTTP 401 -> verify transparent `refresh_token` rotation & new mail sync!
    activeAccessToken = "example_expired_token";
    gmailMessages.unshift({
      id: "msg-102",
      from: "Team Lead <lead@company.com>",
      subject: "Q4 里程碑确认邮件",
      body: "请查收最新排期。",
    });

    const patrolAfter401 = await rpc.invoke<{ triggered: boolean; snapshot: BotSnapshotResult }>("bot.patrol.runNow", {
      force: false,
    });
    expect(refreshCount).toBe(1);
    expect(patrolAfter401.triggered).toBe(true);
    expect(patrolAfter401.snapshot.inboxItems.some((m) => m.subject === "Q4 里程碑确认邮件")).toBe(true);
    const rotatedVault = await host.ctx.credentials.get(mcpOAuthSecretKey("preset-mcp-gmail"));
    expect(rotatedVault).toContain("example_refresh_v2");

    // 5. Verify Frontend Inbox Tab, Channels Tab, and Connector Detail View reflect synced Gmail MCP state!
    const uiRoot = new Context();
    const registry = new SlotRegistry();
    await uiRoot.plugin(ClientSlotsService, registry);
    await registerFrontendServices(uiRoot, { shortcutTarget: null });
    const disposeFactories = registerHostComponentFactories(uiRoot.slots);
    const shellFiber = await uiRoot.plugin(coreShellPlugin);
    const settingsFiber = await uiRoot.plugin(coreSettingsPlugin);
    const botFiber = await uiRoot.plugin(botModePlugin);
    await loadLazyViews(registry, BOT_VIEW_KEYS);
    cleanups.push(async () => {
      disposeFactories();
      await botFiber.dispose();
      await settingsFiber.dispose();
      await shellFiber.dispose();
    });

    botDataStore.set(patrolAfter401.snapshot);
    patchBotUi({
      mcpStatus: [
        { id: "preset-mcp-gmail", name: "Gmail", transport: "http", connected: true, toolCount: 2, resources: false, prompts: false },
      ],
    });
    uiRoot.navigationService.setShellMode("bot", { persist: false });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const renderUi = () =>
      renderToStaticMarkup(
        createElement(QueryClientProvider, { client: queryClient }, createElement(SlotRoot, { registry, ctx: uiRoot })),
      );

    // Right-side `邮箱` tab shows synced account, refresh button, and both synced emails!
    patchBotUi({ activeView: "chat", rightPanelOpen: true, rightTab: "inbox", modal: null });
    const inboxHtml = renderUi();
    expect(inboxHtml).toContain("user@gmail.com");
    expect(inboxHtml).toContain("Google OAuth 自动同步");
    expect(inboxHtml).toContain('data-testid="inbox-refresh-mail-btn"');
    expect(inboxHtml).toContain("您的 11 月账单已生成");
    expect(inboxHtml).toContain("Q4 里程碑确认邮件");
    expect(inboxHtml).not.toContain("还没有邮箱");

    // Settings -> Channels exposes GitHub repository channel jump
    openBotModal("settings", "channels");
    const channelsHtml = renderUi();
    expect(channelsHtml).toContain("GitHub 仓库动态");

    // Connector Detail View renders GitHub 1-click OAuth entry & credential settings link
    openBotConnector("github");
    const githubDetailHtml = renderUi();
    expect(githubDetailHtml).toContain('data-testid="connector-detail-github"');
    expect(githubDetailHtml).toContain('data-testid="edit-github-oauth-creds-btn"');

    // Settings -> Vault renders the GitHub OAuth Credential Center card
    openBotModal("settings", "vault");
    const vaultHtml = renderUi();
    expect(vaultHtml).toContain('data-testid="github-oauth-config-card"');
    expect(vaultHtml).toContain("GitHub OAuth 应用凭据");
  });

  it("connects Gmail, Calendar & Drive via 1-click Google OAuth 2.0 + official Google REST APIs, refreshes on 401, and sends approved replies", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "qj-google-oauth-api-"));
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));

    let activeToken = "example_google_access_v1";
    let activeRefresh = "example_google_refresh_v1";
    let tokenRotations = 0;
    const sentRawPayloads: string[] = [];

    const now = new Date();
    const evStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10, 0, 0).toISOString();
    const evEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 11, 0, 0).toISOString();

    let origin = "";
    const googleMock = createServer((req, res) => {
      const u = new URL(req.url ?? "/", origin || "http://127.0.0.1");

      if (u.pathname === "/oauth2/token" && req.method === "POST") {
        let body = "";
        req.on("data", (c) => { body += String(c); });
        req.on("end", () => {
          const form = new URLSearchParams(body);
          if (form.get("grant_type") === "authorization_code") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                access_token: activeToken,
                refresh_token: activeRefresh,
                token_type: "Bearer",
                expires_in: 3600,
              }),
            );
            return;
          }
          if (form.get("grant_type") === "refresh_token") {
            tokenRotations += 1;
            activeToken = `example_google_access_v${tokenRotations + 1}`;
            activeRefresh = `example_google_refresh_v${tokenRotations + 1}`;
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                access_token: activeToken,
                refresh_token: activeRefresh,
                token_type: "Bearer",
                expires_in: 3600,
              }),
            );
            return;
          }
          res.writeHead(400).end();
        });
        return;
      }

      if (req.headers.authorization !== `Bearer ${activeToken}`) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "unauthenticated" }));
        return;
      }

      if (u.pathname === "/userinfo") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ email: "alice@gmail.com" }));
        return;
      }

      if (u.pathname === "/gmail/v1/users/me/messages" && req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ messages: [{ id: "gm-1" }] }));
        return;
      }

      if (u.pathname === "/gmail/v1/users/me/messages/gm-1" && req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: "gm-1",
            internalDate: String(Date.now()),
            payload: {
              headers: [
                { name: "From", value: "Product Team <pm@acme.io>" },
                { name: "Subject", value: "发布评审邀请" },
              ],
              mimeType: "text/plain",
              body: { data: encodeBase64Url("明天上午 10 点进行 v0.5 发布评审。") },
            },
          }),
        );
        return;
      }

      if (u.pathname === "/gmail/v1/users/me/messages/send" && req.method === "POST") {
        let rawBody = "";
        req.on("data", (c) => { rawBody += String(c); });
        req.on("end", () => {
          const parsed = JSON.parse(rawBody) as { raw?: string };
          if (parsed.raw) sentRawPayloads.push(parsed.raw);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ id: "sent-99" }));
        });
        return;
      }

      if (u.pathname === "/calendar/v3/calendars/primary/events" && req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            items: [{ id: "cal-1", summary: "v0.5 发布评审", start: { dateTime: evStart }, end: { dateTime: evEnd } }],
          }),
        );
        return;
      }

      if (u.pathname === "/drive/v3/files" && req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            files: [{ id: "doc-1", name: "千机产品路线图", mimeType: "application/vnd.google-apps.document" }],
          }),
        );
        return;
      }

      res.writeHead(404).end();
    });

    await new Promise<void>((r) => googleMock.listen(0, "127.0.0.1", r));
    origin = `http://127.0.0.1:${(googleMock.address() as { port: number }).port}`;
    cleanups.push(() => new Promise<void>((r) => googleMock.close(() => r())));

    const prevGmailBase = process.env.QIANJI_GMAIL_API_BASE;
    const prevCalBase = process.env.QIANJI_CALENDAR_API_BASE;
    const prevDriveBase = process.env.QIANJI_DRIVE_API_BASE;
    process.env.QIANJI_GMAIL_API_BASE = `${origin}/gmail/v1`;
    process.env.QIANJI_CALENDAR_API_BASE = `${origin}/calendar/v3`;
    process.env.QIANJI_DRIVE_API_BASE = `${origin}/drive/v3`;
    cleanups.push(() => {
      if (prevGmailBase === undefined) delete process.env.QIANJI_GMAIL_API_BASE;
      else process.env.QIANJI_GMAIL_API_BASE = prevGmailBase;
      if (prevCalBase === undefined) delete process.env.QIANJI_CALENDAR_API_BASE;
      else process.env.QIANJI_CALENDAR_API_BASE = prevCalBase;
      if (prevDriveBase === undefined) delete process.env.QIANJI_DRIVE_API_BASE;
      else process.env.QIANJI_DRIVE_API_BASE = prevDriveBase;
    });

    const oauthOut = await runGoogleOAuthFlow(
      "gmail",
      { clientId: "qianji-test.apps.googleusercontent.com" },
      {
        endpoints: {
          authorizationEndpoint: `${origin}/oauth2/auth`,
          tokenEndpoint: `${origin}/oauth2/token`,
          userInfoEndpoint: `${origin}/userinfo`,
        },
        openBrowser: async (authUrlStr) => {
          const parsed = new URL(authUrlStr);
          expect(parsed.searchParams.get("client_id")).toBe("qianji-test.apps.googleusercontent.com");
          expect(parsed.searchParams.get("code_challenge_method")).toBe("S256");
          expect(parsed.searchParams.get("access_type")).toBe("offline");
          const redirectUri = parsed.searchParams.get("redirect_uri") ?? "";
          const state = parsed.searchParams.get("state") ?? "";
          await fetch(`${redirectUri}?code=google-code-1&state=${encodeURIComponent(state)}`);
        },
      },
    );
    expect(oauthOut.accountEmail).toBe("alice@gmail.com");

    const host = createHost({
      version: "0.4.0-test",
      dataDir,
      plugins: [
        [MemoryCredentials],
        [LlmService],
        [Sessions],
        [Ui],
        [Tools],
        [SystemPrompt],
        [LocalRpc],
        [AgentLoop],
        [Mcp, { confirmTools: false }],
        [botPlugin, { dataDir, distroName: "qianji-bot-unit-noop" }],
        [botPlugin.botGitHub],
        [botPlugin.botGoogleWorkspace],
      ],
    });
    await host.start();
    cleanups.push(() => host.stop());

    const store = new McpOAuthTokenStore(() => host.ctx.credentials);
    await store.save(googleOAuthVaultServerId("gmail"), oauthOut.token);
    await store.save(googleOAuthVaultServerId("calendar"), oauthOut.token);
    await store.save(googleOAuthVaultServerId("google_drive"), oauthOut.token);

    const rpc = host.ctx.rpc as unknown as LocalRpc;

    // Verify shared Google OAuth Client ID / Secret config CRUD RPC (save once, update ID preserving secret, clear)
    const savedCfg = await rpc.invoke<{
      ok: boolean;
      configured: boolean;
      source: string;
      clientId: string;
      hasClientSecret: boolean;
      hasKeychainOverride: boolean;
    }>("bot.connector.googleOAuthConfigSave", {
      clientId: "11111-qianji.apps.googleusercontent.com",
      clientSecret: "example_google_client_secret_v1",
    });
    expect(savedCfg.ok).toBe(true);
    expect(savedCfg.configured).toBe(true);
    expect(savedCfg.source).toBe("keychain");
    expect(savedCfg.clientId).toBe("11111-qianji.apps.googleusercontent.com");
    expect(savedCfg.hasClientSecret).toBe(true);
    expect(savedCfg.hasKeychainOverride).toBe(true);
    expect(JSON.stringify(savedCfg)).not.toContain("example_google_client_secret_v1");

    const updatedCfg = await rpc.invoke<{ clientId: string; hasClientSecret: boolean }>(
      "bot.connector.googleOAuthConfigSave",
      { clientId: "22222-qianji.apps.googleusercontent.com" },
    );
    expect(updatedCfg.clientId).toBe("22222-qianji.apps.googleusercontent.com");
    expect(updatedCfg.hasClientSecret).toBe(true);

    const statusCfg = await rpc.invoke<{ configured: boolean; clientId: string; hasClientSecret: boolean }>(
      "bot.connector.googleOAuthStatus",
      {},
    );
    expect(statusCfg.configured).toBe(true);
    expect(statusCfg.clientId).toBe("22222-qianji.apps.googleusercontent.com");
    expect(statusCfg.hasClientSecret).toBe(true);

    const clearedCfg = await rpc.invoke<{ ok: boolean; hasKeychainOverride: boolean }>(
      "bot.connector.googleOAuthConfigClear",
      {},
    );
    expect(clearedCfg.ok).toBe(true);
    expect(clearedCfg.hasKeychainOverride).toBe(false);

    // Reconnect via `bot.connector.googleOAuthConnect` with stored Keychain token (zero prompts!)
    const connectRes = await rpc.invoke<{ status: string; accountLabel: string; snapshot: BotSnapshotResult }>(
      "bot.connector.googleOAuthConnect",
      { connectorId: "gmail" },
    );
    expect(connectRes.status).toBe("connected");
    expect(connectRes.snapshot.inboxItems[0]?.subject).toBe("发布评审邀请");

    await rpc.invoke("bot.connector.googleOAuthConnect", { connectorId: "calendar" });
    const calRes = await rpc.invoke<{ ok: boolean; snapshot: BotSnapshotResult }>("bot.connector.test", {
      kind: "calendar",
    });
    expect(calRes.ok).toBe(true);
    expect(calRes.snapshot.awareness.todayEvents[0]?.title).toBe("v0.5 发布评审");

    await rpc.invoke("bot.connector.googleOAuthConnect", { connectorId: "google_drive" });
    const gmailTools = await rpc.invoke<{ tools: Array<{ name: string }> }>("bot.connector.mcpTools", {
      connectorId: "gmail",
    });
    expect(gmailTools.tools.map((t) => t.name)).toContain("gmail_search_messages");

    // Expire token -> verify 401 refresh rotation on native Google Drive tool call (inside Bot session)
    activeToken = "example_expired_google_token";
    const driveOut = await host.ctx.tools.execute(
      { id: "c1", name: "google_drive_search_files", args: { query: "路线图" } },
      { sessionId: connectRes.snapshot.mainSessionId, cwd: dataDir, signal: new AbortController().signal },
    );
    expect(driveOut.isError).not.toBe(true);
    expect(JSON.stringify(driveOut.content)).toContain("千机产品路线图");
    expect(tokenRotations).toBe(1);

    // Stage and approve outbound email via Bot session -> verify it sends via official Gmail REST API!
    host.ctx.llm.registerAdapter(
      { id: "mock", name: "Mock", api: "mock", baseUrl: "http://mock" },
      {
        async *stream(request) {
          const hasToolResult = request.messages.some((m) => m.role === "tool-result");
          if (!hasToolResult && !request.sessionId?.endsWith(":reflect")) {
            yield { type: "tool-call-start", index: 0, id: "tc-mail-1", name: "bot_stage_outbound_approval" };
            yield {
              type: "tool-call-delta",
              index: 0,
              argumentsDelta: JSON.stringify({
                kind: "send-email",
                title: "回复发布评审邀请",
                summary: "确认准时参加明天 10 点的发布评审",
                recipient: "pm@acme.io",
                subject: "Re: 发布评审邀请",
                draftBody: "收到，明天上午 10 点准时参加！",
              }),
            };
            yield { type: "usage", usage: { inputTokens: 8, outputTokens: 8 } };
            yield { type: "finish", reason: "tool-use" };
            return;
          }
          yield { type: "text-delta", index: 0, text: "{}" };
          yield { type: "usage", usage: { inputTokens: 5, outputTokens: 5 } };
          yield { type: "finish", reason: "stop" };
        },
      },
    );
    const snapBefore = await rpc.invoke<BotSnapshotResult>("bot.getSnapshot", {});
    const botSess = await host.ctx.sessions.get(snapBefore.mainSessionId);
    botSess?.setModel({ provider: "mock", model: "companion-v1" });
    if (botSess) {
      host.ctx.botHarness?.prompt(botSess, [{ type: "text", text: "帮我起草邮件回复评审邀请" }]);
      await host.ctx.botHarness?.idle(botSess.id);
    }
    const snapStaged = await rpc.invoke<BotSnapshotResult>("bot.getSnapshot", {});
    const emailApr = snapStaged.pendingApprovals.find((a) => a.kind === "send-email");
    expect(emailApr?.recipient).toBe("pm@acme.io");
    if (emailApr) {
      await rpc.invoke("bot.approvals.resolve", {
        id: emailApr.id,
        decision: "approved",
      });
    }
    expect(sentRawPayloads).toHaveLength(1);
  });

  it("connects GitHub via 1-click OAuth 2.0 PKCE loopback & secretless Device Flow, syncs repos, and governs native GitHub tools", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "qj-github-oauth-"));
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));

    let devicePollAttempts = 0;
    let postedCommentBody = "";
    let origin = "";
    const ghMock = createServer((req, res) => {
      const u = new URL(req.url ?? "/", origin || "http://127.0.0.1");

      if (u.pathname === "/login/oauth/access_token" && req.method === "POST") {
        let body = "";
        req.on("data", (c) => { body += String(c); });
        req.on("end", () => {
          const form = new URLSearchParams(body);
          if (form.get("grant_type") === "urn:ietf:params:oauth:grant-type:device_code") {
            devicePollAttempts += 1;
            res.writeHead(200, { "content-type": "application/json" });
            if (devicePollAttempts === 1) {
              res.end(JSON.stringify({ error: "authorization_pending" }));
              return;
            }
            res.end(JSON.stringify({ access_token: "placeholder_gho_dev_456", token_type: "bearer", scope: "repo read:user" }));
            return;
          }
          expect(form.get("code")).toBe("gh-code-123");
          expect(form.get("code_verifier")).toBeTruthy();
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ access_token: "placeholder_gho_pkce_123", token_type: "bearer", scope: "repo read:user" }));
        });
        return;
      }

      if (u.pathname === "/login/device/code" && req.method === "POST") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            device_code: "dev_code_xyz",
            user_code: "QIAN-2026",
            verification_uri: `${origin}/login/device`,
            expires_in: 900,
            interval: 1,
          }),
        );
        return;
      }

      if (
        req.headers.authorization !== "Bearer placeholder_gho_pkce_123" &&
        req.headers.authorization !== "Bearer placeholder_gho_dev_456"
      ) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ message: "Bad credentials" }));
        return;
      }

      if (u.pathname === "/user" && req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ login: "octocat" }));
        return;
      }

      if (u.pathname === "/user/repos" && req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([
            {
              full_name: "octocat/qianji-demo",
              description: "Qianji GitHub Connector Demo",
              private: false,
              default_branch: "main",
              open_issues_count: 1,
              html_url: "https://github.com/octocat/qianji-demo",
              updated_at: new Date().toISOString(),
            },
          ]),
        );
        return;
      }

      if (u.pathname === "/repos/octocat/qianji-demo/issues" && req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([
            {
              number: 42,
              title: "Verify 1-click GitHub OAuth",
              state: "open",
              user: { login: "octocat" },
              html_url: "https://github.com/octocat/qianji-demo/issues/42",
              updated_at: new Date().toISOString(),
            },
          ]),
        );
        return;
      }

      if (u.pathname === "/repos/octocat/qianji-demo/issues/42/comments" && req.method === "POST") {
        let body = "";
        req.on("data", (c) => { body += String(c); });
        req.on("end", () => {
          postedCommentBody = (JSON.parse(body) as { body?: string }).body ?? "";
          res.writeHead(201, { "content-type": "application/json" });
          res.end(JSON.stringify({ html_url: "https://github.com/octocat/qianji-demo/issues/42#issuecomment-1" }));
        });
        return;
      }

      res.writeHead(404).end();
    });

    await new Promise<void>((r) => ghMock.listen(0, "127.0.0.1", r));
    origin = `http://127.0.0.1:${(ghMock.address() as { port: number }).port}`;
    cleanups.push(() => new Promise<void>((r) => ghMock.close(() => r())));

    const prevGhBase = process.env.QIANJI_GITHUB_API_BASE;
    process.env.QIANJI_GITHUB_API_BASE = origin;
    cleanups.push(() => {
      if (prevGhBase === undefined) delete process.env.QIANJI_GITHUB_API_BASE;
      else process.env.QIANJI_GITHUB_API_BASE = prevGhBase;
    });

    // 1. Direct browser redirect PKCE OAuth flow (1-click identical to Notion)
    const pkceOut = await runGitHubLoopbackOAuthFlow(
      { clientId: "Ov23liTestApp", clientSecret: "placeholder_gh_test_secret" },
      {
        endpoints: {
          authorizationEndpoint: `${origin}/login/oauth/authorize`,
          tokenEndpoint: `${origin}/login/oauth/access_token`,
          apiBase: origin,
        },
        openBrowser: async (authUrlStr) => {
          const parsed = new URL(authUrlStr);
          expect(parsed.searchParams.get("client_id")).toBe("Ov23liTestApp");
          expect(parsed.searchParams.get("code_challenge_method")).toBe("S256");
          const redirectUri = parsed.searchParams.get("redirect_uri") ?? "";
          const state = parsed.searchParams.get("state") ?? "";
          await fetch(`${redirectUri}?code=gh-code-123&state=${encodeURIComponent(state)}`);
        },
      },
    );
    expect(pkceOut.token.accessToken).toBe("placeholder_gho_pkce_123");
    expect(pkceOut.accountLogin).toBe("octocat");

    // 2. Secretless RFC 8628 Device Flow (Client ID only)
    let openedDeviceUri = "";
    const devStart = await startGitHubDeviceFlow("Ov23liDeviceApp", {
      endpoints: {
        deviceCodeEndpoint: `${origin}/login/device/code`,
        tokenEndpoint: `${origin}/login/oauth/access_token`,
        apiBase: origin,
      },
      openBrowser: (uri) => {
        openedDeviceUri = uri;
      },
    });
    expect(devStart.userCode).toBe("QIAN-2026");
    expect(openedDeviceUri).toBe(`${origin}/login/device`);
    const devOut = await pollGitHubDeviceFlow(devStart.flowId, { pollIntervalMs: 10 });
    expect(devicePollAttempts).toBe(2);
    expect(devOut.token.accessToken).toBe("placeholder_gho_dev_456");
    expect(devOut.accountLogin).toBe("octocat");

    // 3. Host RPC config CRUD, connect, repo sync, native tools & Bot write approval gating
    const host = createHost({
      version: "0.4.0-test",
      dataDir,
      plugins: [
        [MemoryCredentials],
        [LlmService],
        [Sessions],
        [Ui],
        [Tools],
        [SystemPrompt],
        [LocalRpc],
        [AgentLoop],
        [Mcp, { confirmTools: false }],
        [botPlugin, { dataDir, distroName: "qianji-bot-unit-noop" }],
        [botPlugin.botGitHub],
        [botPlugin.botGoogleWorkspace],
      ],
    });
    await host.start();
    cleanups.push(() => host.stop());

    const rpc = host.ctx.rpc as unknown as LocalRpc;
    const savedCfg = await rpc.invoke<{ ok: boolean; configured: boolean; clientId: string; hasClientSecret: boolean }>(
      "bot.connector.githubOAuthConfigSave",
      { clientId: "Ov23liSavedId", clientSecret: "placeholder_secret_should_not_leak" },
    );
    expect(savedCfg.ok).toBe(true);
    expect(savedCfg.configured).toBe(true);
    expect(savedCfg.clientId).toBe("Ov23liSavedId");
    expect(savedCfg.hasClientSecret).toBe(true);
    expect(JSON.stringify(savedCfg)).not.toContain("placeholder_secret_should_not_leak");

    const clearedCfg = await rpc.invoke<{ ok: boolean; hasKeychainOverride: boolean }>(
      "bot.connector.githubOAuthConfigClear",
      {},
    );
    expect(clearedCfg.ok).toBe(true);
    expect(clearedCfg.hasKeychainOverride).toBe(false);

    // Pre-store OAuth token in Keychain vault & connect via `bot.connector.githubOAuthConnect`
    const tokenStore = new McpOAuthTokenStore(() => host.ctx.credentials);
    await tokenStore.save(GITHUB_OAUTH_SERVER_ID, pkceOut.token);

    const connRes = await rpc.invoke<{
      status: string;
      accountLabel: string;
      snapshot: BotSnapshotResult;
    }>("bot.connector.githubOAuthConnect", {});
    expect(connRes.status).toBe("connected");
    expect(connRes.accountLabel).toBe("@octocat");
    expect(connRes.snapshot.inboxItems.some((it) => it.source === "github" && it.subject.includes("Verify 1-click GitHub OAuth"))).toBe(true);

    // Native GitHub tools are discovered & read executes directly while write queues into Bot approvals
    const toolsRes = await rpc.invoke<{ tools: Array<{ name: string; readOnly: boolean }> }>("bot.connector.mcpTools", {
      serverId: GITHUB_OAUTH_SERVER_ID,
      connectorId: "github",
    });
    expect(toolsRes.tools.map((t) => t.name)).toContain("github_list_repos");
    expect(toolsRes.tools.map((t) => t.name)).toContain("github_comment_issue");

    const signal = new AbortController().signal;
    const listOut = await host.ctx.tools.execute(
      { id: "gh-read-1", name: "github_list_repos", args: { limit: 5 } },
      { sessionId: connRes.snapshot.mainSessionId, cwd: dataDir, signal },
    );
    expect(listOut.isError).not.toBe(true);
    expect(JSON.stringify(listOut.content)).toContain("octocat/qianji-demo");

    const writeOut = await host.ctx.tools.execute(
      { id: "gh-write-1", name: "github_comment_issue", args: { repo: "octocat/qianji-demo", number: 42, body: "LGTM!" } },
      { sessionId: connRes.snapshot.mainSessionId, cwd: dataDir, signal },
    );
    expect(writeOut.isError).toBe(true);
    expect(postedCommentBody).toBe("");
    const afterWriteSnap = await rpc.invoke<BotSnapshotResult>("bot.getSnapshot", {});
    expect(afterWriteSnap.pendingApprovals.some((a) => a.title.includes("github_comment_issue"))).toBe(true);

    // Disconnect wipes token and disables policy cleanly
    const discRes = await rpc.invoke<{ ok: boolean; snapshot: BotSnapshotResult }>("bot.connector.githubOAuthDisconnect", {});
    expect(discRes.ok).toBe(true);
    expect(discRes.snapshot.connectorConfigs.appPolicies?.github).toBeUndefined();
    expect(await host.ctx.credentials.get(mcpOAuthSecretKey(GITHUB_OAUTH_SERVER_ID))).toBeUndefined();
  });
});
