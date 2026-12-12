import type { Context } from "@deepseek-ai/cordis";
import type { McpServerConfig, PluginDependency } from "@qianji/protocol";
import { dispatchApprovedConnectorAction, syncGitHubRepos } from "./connectors/cloud-connectors.ts";
import { registerGitHubConnectorTools } from "./connectors/github-tools.ts";
import { googleOAuthVaultServerId } from "./connectors/google-oauth.ts";
import { sendGmailMessage, syncGmailMessages, syncGoogleCalendarToday } from "./connectors/google-workspace-api.ts";
import { registerGoogleWorkspaceTools } from "./connectors/google-workspace-tools.ts";
import { syncCalendarViaMcp, syncGmailViaMcp } from "./connectors/mcp-sync.ts";
import { markOAuthMount, oauthProfiles, presetOwner, type OAuthProvider } from "./connectors/oauth-profiles.ts";
import { oauthTools } from "./connectors/oauth-lifecycle.ts";
import { registerGitHubConnectorRpcMethods } from "./github-connector-rpc.ts";
import { registerGoogleConnectorRpcMethods } from "./google-connector-rpc.ts";
import type { McpOAuthTokenStore } from "./mcp-oauth-store.ts";
import type { BotStateStore } from "./store.ts";

export { presetOwner };

interface Runtime {
  store: BotStateStore;
  mcpOAuthStore: McpOAuthTokenStore;
  notifyUpdated: (reason: string, extra?: Record<string, unknown>) => void;
}

declare module "@deepseek-ai/cordis" {
  interface Context {
    botConnectorRuntime: Runtime;
  }
}

interface Config { servers?: readonly McpServerConfig[] }

function mountPresets(ctx: Context, config: Config, owner: OAuthProvider, signal: AbortSignal): void {
  ctx.inject(["mcp"], (inner) => {
    const mcp = inner.mcp;
    const native = ctx.botConnectorRuntime.store.connectorsHub.native;
    const ready = (async () => {
      const presets = (config.servers ?? []).filter((s) => s.enabled && presetOwner(s.id) === owner);
      for (const server of presets) {
        if (signal.aborted) break;
        await mcp.upsertRuntimeServer(server);
      }
    })().catch((err) => inner.logger(owner).warn("MCP: %s", String(err)));
    inner.effect(() => async () => {
      await ready;
      for (const { config: server } of mcp.statuses()) {
        const current = native[owner]?.signal;
        if (current && current !== signal) break;
        if (presetOwner(server.id) === owner) await mcp.upsertRuntimeServer({ ...server, enabled: false });
      }
    });
  });
}

function nativePlugin(owner: OAuthProvider) {
  const { pluginId, authLabel, category, publisher, cards } = oauthProfiles[owner];
  return {
    name: pluginId,
    inject: ["botConnectorRuntime", "tools", "connectors"],
    apply(ctx: Context, config: Config = {}) {
      const { store, mcpOAuthStore, notifyUpdated } = ctx.botConnectorRuntime;
      const native = store.connectorsHub.native;
      const signals: AbortSignal[] = [];
      const cleanup: Array<() => void> = [];
      try {
        // Google has three public accounts and one provider. Failure to register any
        // account must leave neither a partial directory nor an unowned provider.
        for (const { id, name, tagline } of cards) {
          cleanup.push(ctx.connectors.register({
            id, name, tagline, category, publisher, authLabel, pluginId, nativeOAuth: owner,
            mount(signal) {
              markOAuthMount(signal);
              signals.push(signal);
            },
            connect: async () => ({ connected: false, message: "请通过连接器详情页完成官方授权" }),
          }));
        }
        const signal = signals.length === 1 ? signals[0] : AbortSignal.any(signals);
        const tools = oauthTools(ctx.tools, pluginId, mcpOAuthStore, signal);
        if (owner === "github") {
          native.mountOAuth(owner, { syncGitHubRepos, dispatchApprovedConnectorAction, signal });
          cleanup.push(registerGitHubConnectorTools(tools, mcpOAuthStore));
          ctx.inject(["rpc"], (rpc) => registerGitHubConnectorRpcMethods(rpc, store, mcpOAuthStore, notifyUpdated, signal));
        } else {
          native.mountOAuth(owner, {
            oauthStore: mcpOAuthStore, googleOAuthVaultServerId, sendGmailMessage, syncGmailMessages,
            syncGoogleCalendarToday, syncCalendarViaMcp, syncGmailViaMcp, signal,
          });
          cleanup.push(registerGoogleWorkspaceTools(tools, mcpOAuthStore));
          ctx.inject(["rpc"], (rpc) => registerGoogleConnectorRpcMethods(rpc, store, mcpOAuthStore, notifyUpdated, signal));
        }
        signal.addEventListener("abort", () => {
          for (const { id, vault } of cards) {
            mcpOAuthStore.invalidate(vault);
            mcpOAuthStore.invalidate("preset-mcp-" + id);
          }
          notifyUpdated("connector-unmounted", { pluginId });
        }, { once: true });
        mountPresets(ctx, config, owner, signal);
        ctx.effect(() => () => { for (const dispose of cleanup.reverse()) dispose(); });
        notifyUpdated("connector-mounted", { pluginId });
      } catch (error) {
        for (const dispose of cleanup.reverse()) dispose();
        throw error;
      }
    },
  };
}

export const botGitHub = nativePlugin("github");
export const botGoogleWorkspace = nativePlugin("google");
const googleDependencies: PluginDependency[] = [
  { id: "mcp", required: false, reason: "通过 MCP 连接 Google 服务需要 MCP 插件" },
];
export const botOAuthPlugins = [
  { owner: "github", plugin: botGitHub, ...oauthProfiles.github, dependencies: [] as PluginDependency[] },
  { owner: "google", plugin: botGoogleWorkspace, ...oauthProfiles.google, dependencies: googleDependencies },
] as const;

export interface NativeGitHub {
  syncGitHubRepos: typeof syncGitHubRepos;
  dispatchApprovedConnectorAction: typeof dispatchApprovedConnectorAction;
  signal: AbortSignal;
}

export interface NativeGoogle {
  oauthStore: McpOAuthTokenStore;
  googleOAuthVaultServerId: typeof googleOAuthVaultServerId;
  sendGmailMessage: typeof sendGmailMessage;
  syncGmailMessages: typeof syncGmailMessages;
  syncGoogleCalendarToday: typeof syncGoogleCalendarToday;
  syncCalendarViaMcp: typeof syncCalendarViaMcp;
  syncGmailViaMcp: typeof syncGmailViaMcp;
  signal: AbortSignal;
}
