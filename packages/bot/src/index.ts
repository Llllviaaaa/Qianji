/**
 * Built-in Host `bot` Cordis plugin.
 *
 * Mounts:
 * 1. `BotStateStore` and the runtime shared by independently mounted connector providers
 * 2. Independent `BotCompanionHarness` (`ctx.botHarness`) for caring companion turns & reflection
 * 3. Lifecycle bridges for independently mounted Bot features
 * 4. Outbound `tools/pre-execute` safety boundary & JSON-RPC `bot.*` API (`bot-rpc.ts`)
 */
import type { Context } from "@deepseek-ai/cordis";
import "@qianji/schedule";
import { botFeaturePlugins, mountBotMemory, mountBotSchedule } from "./bot-feature-plugins.ts";
import { botConnectorPlugins } from "./connector-plugins.ts";
import { featureTools, isRemoteGui } from "./bot-features.ts";
import { LOCAL_COMPUTER_NATIVE_TOOL_NAMES } from "./harness/bot-tools.ts";
import { REMOTE_BOX_NATIVE_TOOL_NAMES } from "./harness/bot-computer-native-tools.ts";
import "@qianji/session";
import "@qianji/tools";
import { McpOAuthTokenStore } from "./mcp-oauth-store.ts";
import { mcpAuth } from "./connectors/oauth-lifecycle.ts";
import { HostConnectorsService } from "./plugin-connectors.ts";
import { registerBotRpcMethods } from "./bot-rpc.ts";
import { BOT_WORKSPACE_INTERCEPTED_TOOLS } from "./computer/bot-computer-tools.ts";
import { LocalPathGuardError } from "./computer/local-path-guard.ts";
import { VirtualComputerManager } from "./computer/manager.ts";
import { BotCompanionHarness } from "./harness/bot-harness.ts";
import { ProactivePulseEngine } from "./harness/bot-proactive-pulse.ts";
import { createBotHarnessHost } from "./harness/bot-tools-host.ts";
import { checkConnectorTool } from "./connector-tool-approval.ts";
import { listConnectorsForPlugin } from "./connectors/plugin-identity.ts";
import { BotStateStore, type BotStoreConfig } from "./store.ts";
import { BotGroups } from "./bot-groups.ts";
import { visionCheck } from "./bot-group-files.ts";
import { BotReplies, replyText } from "./bot-replies.ts";
import { registerBotGroupsRpc } from "./bot-groups-rpc.ts";
import { BotPeers } from "./bot-peers.ts";
import { BotRoster, registerBotRosterRpc } from "./bot-roster.ts";
import { scopeDetail } from "./bot-scope.ts";

export { BotCompanionHarness, BotStateStore, LocalPathGuardError, ProactivePulseEngine, VirtualComputerManager, type BotStoreConfig };
export * from "./defaults.ts";

declare module "@deepseek-ai/cordis" {
  interface Context {
    botHarness?: BotCompanionHarness;
  }
}

export const name = "qianji-bot";
export const inject = ["sessions", "tools"];
export const provide = ["botHarness", "botConnectorRuntime", "botFeatureRuntime"];
export { botFeaturePlugins, mountBotMemory };

const EXTERNAL_SIDE_EFFECT_RE =
  /\b(?:gh\s+pr\s+(?:comment|merge|close|review|create)|gh\s+issue\s+(?:comment|create|close)|git\s+push|sendmail|msmtp)\b/i;

export function apply(ctx: Context, config: BotStoreConfig): void {
  if (!ctx.get("connectors")) {
    ctx.plugin(HostConnectorsService);
  }
  const credentials = ctx.get("credentials");
  const mcpOAuthStore = new McpOAuthTokenStore(() => ctx.get("credentials"));
  const storeConfig = { ...config, managedFeatures: true };
  const roster = new BotRoster({
    sessions: ctx.sessions,
    config: storeConfig,
    primary: new BotStateStore(ctx.sessions, storeConfig, credentials),
    harness: () => botHarness,
    schedule: () => ctx.get("schedule"),
  });
  const { store } = roster;
  store.connectorsHub.setMcpGetter(() => ctx.get("mcp"));
  ctx.inject(["mcp"], (inner) => {
    inner.mcp.setAuthProvider(mcpAuth(mcpOAuthStore, store.connectorsHub.native));
  });
  store.computer.attachBroadcaster((channel, payload) => {
    ctx.get("rpc")?.broadcast(channel, payload);
  });
  // Set once the groups exist: a settled turn in a Bot's chat may be a reply to tell of.
  const replies: { current?: BotReplies } = {};
  const notifyUpdated = (reason: string, extra?: Record<string, unknown>) => {
    ctx.get("rpc")?.broadcast("bot/updated", { reason, ts: Date.now(), ...scopeDetail(), ...extra });
    if (reason === "turn-settled" && typeof extra?.sessionId === "string") void replies.current?.settled(extra.sessionId).catch(() => undefined);
  };

  ctx.provide("botConnectorRuntime", { store, mcpOAuthStore, notifyUpdated });
  const offConnectors = ctx.get("connectors")?.onChange(() => {
    notifyUpdated("plugin-connectors-changed");
  });

  ctx.tools.setSessionFilter((sessionId, def) => {
    const manager = config.pluginManager?.();
    const connectorsSvc = ctx.get("connectors");
    const isBot = store.isBotSession(sessionId);
    if (featureTools.has(def.name)) {
      if (!isBot) return false;
      if (!store.isRemoteBoxEnabled && REMOTE_BOX_NATIVE_TOOL_NAMES.has(def.name)) return false;
      if (store.computer.localExec.getPermission() === "never" && LOCAL_COMPUTER_NATIVE_TOOL_NAMES.has(def.name)) return false;
    }
    if (!def.pluginId && def.connectorId) {
      return isBot && store.isAppPolicyConnectedSync(def.connectorId);
    }
    if (isBot) {
      if (def.group?.startsWith("mcp_") && !store.connectorsHub.native.allowsServer(def.group.slice(4))) return false;
      if (def.name === "bg_process" || def.name === "diagnostics" || def.name === "request_permission") {
        return false;
      }
      if (
        store.computer.localExec.getPermission() === "never" &&
        (def.group === "computer" || def.name.startsWith("computer_")) && !isRemoteGui(def)
      ) {
        return false;
      }
      if (def.pluginId && manager && !manager.isPluginEnabledForMode(def.pluginId, "bot")) {
        return false;
      }
      if (def.pluginId) {
        const cand = manager?.getCandidate(def.pluginId);
        const pluginConns = listConnectorsForPlugin(
          def.pluginId,
          cand?.name ?? def.pluginId,
          cand?.connectors,
          connectorsSvc,
        );
        if (def.connectorId) {
          return store.isAppPolicyConnectedSync(def.connectorId, def.pluginId);
        }
        if (pluginConns.length > 0) {
          return pluginConns.length === 1 && store.isAppPolicyConnectedSync(pluginConns[0].id, def.pluginId);
        }
      }
      return true;
    }
    if (def.pluginId && manager && !manager.isPluginEnabledForMode(def.pluginId, "agent")) {
      return false;
    }
    return true;
  });

  if (config.asPrimaryAgent === true) {
    ctx.on("session/created", (session) => {
      store.registerBotSession(session.id);
    });
  }

  const harnessHost = createBotHarnessHost(store, notifyUpdated, () => ctx.get("schedule"));
  const botHarness = new BotCompanionHarness(ctx, harnessHost);
  store.computer.setHarnessBusyProbe(() => botHarness.isBusy());
  const groups = new BotGroups({
    dir: (roster.get(undefined) ?? store).botDir,
    sessions: ctx.sessions,
    harness: () => botHarness,
    inUse: () => roster.inUse(),
    defaultModel: () => storeConfig.defaultModel?.(),
    seesImages: visionCheck(() => ctx.get("llm")),
    notify: notifyUpdated,
    replied: (notice) => ctx.get("rpc")?.broadcast("bot/replied", { ...notice, text: replyText(notice.text) }),
  });
  const peers = new BotPeers({
    sessions: ctx.sessions,
    harness: () => botHarness,
    inUse: () => roster.inUse(),
    ownerOf: (sessionId) => roster.forSession(sessionId),
    notify: notifyUpdated,
    isGroupChat: (sessionId) => groups.isGroupChat(sessionId),
  });
  botHarness.setPeers(peers);
  replies.current = new BotReplies({
    sessions: ctx.sessions,
    ownerOf: (sessionId) => roster.forSession(sessionId),
    isGroupChat: (sessionId) => groups.isGroupChat(sessionId),
    send: (notice) => ctx.get("rpc")?.broadcast("bot/replied", notice),
  });
  // Hand-offs cut short by the last quit report back once the Host is up.
  const resumeTimer = setTimeout(() => void peers.resumeHandoffs().catch(() => 0), 1_500);
  store.setApprovalListener((reason, extra) => notifyUpdated(reason, extra));
  store.setLocalContinuationListener((cont) => {
    void (async () => {
      const session = await ctx.sessions.get(cont.sessionId).catch(() => undefined);
      if (session === undefined || botHarness.status(cont.sessionId).running) return;
      const summaryLines = [
        `[系统授权续行] 用户已批准「${cont.title}」并开放本会话本机操作权限。`,
        ...(cont.command ? [`已执行命令：${cont.command}（exitCode=${cont.exitCode ?? 0}）`] : []),
        ...(cont.output ? [`命令输出：\n${cont.output}`] : []),
        "请基于上述状态继续完成用户刚才的请求（本会话本地命令权限已放行，切勿再提示 ask 模式受限）。",
      ];
      try {
        botHarness.prompt(session, [{ type: "text", text: summaryLines.join("\n") }]);
      } catch {
        // Session may be busy or missing a model; ignore non-fatal continuation failure.
      }
    })();
  });
  ctx.provide("botHarness", botHarness);
  if (config.asPrimaryAgent === true) {
    ctx.provide("agents", botHarness);
  }

  ctx.provide("botFeatureRuntime", { store, harnessHost, notifyUpdated });
  ctx.inject(["schedule", "botFeatureRuntime"], mountBotSchedule);
  // Hosts embedding the package directly do not have a plugin manager to mount built-ins.
  if (!config.managedFeatures) {
    ctx.inject(["botFeatureRuntime", "rpc"], mountBotMemory);
    for (const { plugin } of [...botConnectorPlugins, ...botFeaturePlugins]) ctx.plugin(plugin);
  }

  ctx.effect(() => async () => {
    clearTimeout(resumeTimer);
    offConnectors?.();
    ctx.tools.setSessionFilter(undefined);
    await store.computer.dispose();
  });

  // Queue external side-effect shell commands and enforce connected MCP & Plugin Connector policies in Bot sessions.
  ctx.on(
    "tools/pre-execute",
    (call, env) => store.enterSession(env.sessionId, env.cwd, async () => {
      if (!store.isBotSession(env.sessionId)) return undefined;

      const def = ctx.tools.get(call.name);
      const connectorDecision = await checkConnectorTool(ctx, store, config.pluginManager?.(), call, env);
      if (connectorDecision) return connectorDecision;

      if (call.name.startsWith("computer_") && !isRemoteGui(def)) {
        const gate = await store.computer.localExec.evaluateAccessGate({
          sessionId: env.sessionId,
          title: `本机 GUI 操作：${call.name}`,
          commandSignature: `local_gui://${call.name}`,
          summary: `分身请求在你的本机电脑执行桌面操作 (${call.name})。`,
        });
        if (!gate.allowed) {
          if (gate.approvalId) notifyUpdated("approval-queued", { approvalId: gate.approvalId });
          return { deny: true, reason: gate.reason };
        }
        return { allow: true };
      }

      if (BOT_WORKSPACE_INTERCEPTED_TOOLS.has(call.name)) {
        if (store.computer.getActiveBox() === null) {
          const st = await store.ensureLoaded();
          if (st.executionNode?.enabled === true) {
            await store.computer.getSnapshot();
          }
          if (store.computer.getActiveBox() === null && (st.executionNode?.enabled || st.virtualServer.mode === "remote")) {
            return { deny: true, reason: "Remote execution node unavailable" };
          }
        }
        if (store.computer.getActiveBox() === null && store.computer.localExec.getPermission() === "never") {
          return {
            deny: true,
            reason:
              "已关闭「允许操作本机电脑」，当前仅允许在远程桌面内操作；但远程桌面尚未连接，请在「设置 → 电脑」中开启本机访问或配置远程桌面节点。",
          };
        }
      }

      if (call.name === "bash" || call.name === "powershell") {
        const cmd = typeof call.args.command === "string" ? call.args.command.trim() : "";
        if (cmd !== "" && store.computer.getActiveBox() === null) {
          const violation = store.computer.localExec.inspectCommand(cmd);
          if (violation !== undefined) {
            return { deny: true, reason: violation };
          }
        }
        if (cmd !== "" && EXTERNAL_SIDE_EFFECT_RE.test(cmd)) {
          const approval = await store.enqueueApproval(
            {
              kind: "shell",
              title: `执行外部操作：${cmd.slice(0, 48)}`,
              commandSignature: `${cmd.slice(0, 64)} · 外部写操作`,
              summary: "分身请求执行具有外部影响的命令，已自动挂入右侧「批准」栏等待你的确认。",
              sessionId: env.sessionId,
            },
            cmd,
          );
          notifyUpdated("approval-queued", { approvalId: approval.id });
          return {
            deny: true,
            reason: `External write operation queued in Bot Approvals panel (id: ${approval.id}). Tell the user they can approve or deny it in the right-side 批准 tab.`,
          };
        }
      }

      if (BOT_WORKSPACE_INTERCEPTED_TOOLS.has(call.name) && store.computer.getActiveBox() !== null) {
        return { allow: true };
      }
      return undefined;
    }),
    true,
  );

  ctx.on(
    "tools/execute",
    async (call, env, next) => {
      if (!store.isBotSession(env.sessionId)) return next();
      const vmOut = await store.enterSession(env.sessionId, env.cwd, () => store.executeToolInVm(call, env));
      if (vmOut !== undefined) return vmOut;
      return next();
    },
    true,
  );

  ctx.inject(["rpc"], (rpcCtx) => {
    registerBotRosterRpc(rpcCtx, roster, notifyUpdated);
    registerBotGroupsRpc(rpcCtx, groups, notifyUpdated);
    registerBotRpcMethods(rpcCtx, store, undefined, config.pluginManager, mcpOAuthStore);
  });
}

// What `@qianji/host` uses besides the plugin itself.
export { createExecutionGateway, isPrivateNetworkHost } from "./computer/execution-gateway.ts";
export type { BotPluginDirectory, BotUpgradeServer } from "./host-ports.ts";
export { McpOAuthTokenStore } from "./mcp-oauth-store.ts";
export { listConnectorsForPlugin } from "./connectors/plugin-identity.ts";
export { HostConnectorsService, type HostConnectorRegistration } from "./plugin-connectors.ts";
export { botGitHub, botGoogleWorkspace, botOAuthPlugins, presetOwner } from "./native-connector-plugins.ts";
export { botConnectorPlugins };
export { migrateWorkspaceArtifacts } from "./storage-paths.ts";
