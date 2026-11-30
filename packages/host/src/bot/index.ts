/**
 * Built-in Host `bot` Cordis plugin (`packages/host/src/bot/index.ts`).
 *
 * Mounts:
 * 1. `BotStateStore` + real 4-app `ConnectorHub` (`Email`, `Calendar`, `ProcessSensor`, `Meetings/IM`)
 * 2. Independent `BotCompanionHarness` (`ctx.botHarness`) for caring companion turns & reflection
 * 3. `ProactivePulseEngine` (background Heartbeat patrol with quiet-hours & focus-aware delivery)
 * 4. Outbound `tools/pre-execute` safety boundary & JSON-RPC `bot.*` API (`bot-rpc.ts`)
 */
import type { Context } from "@deepseek-ai/cordis";
import type { Credentials } from "@qianji/llm";
import type { Mcp } from "@qianji/mcp";
import "@qianji/schedule";
import type { Schedule, ScheduledRun } from "@qianji/schedule";
import "@qianji/session";
import "@qianji/tools";
import { McpOAuthTokenStore } from "../mcp-oauth-store.ts";
import { HostConnectorsService } from "../plugin-connectors.ts";
import type { WebServer } from "../web-server.ts";
import { registerBotRpcMethods } from "./bot-rpc.ts";
import { BOT_WORKSPACE_INTERCEPTED_TOOLS } from "./computer/bot-computer-tools.ts";
import { LocalPathGuardError } from "./computer/local-path-guard.ts";
import { VirtualComputerManager } from "./computer/manager.ts";
import { registerGitHubConnectorTools } from "./connectors/github-tools.ts";
import { registerGoogleWorkspaceTools } from "./connectors/google-workspace-tools.ts";
import { BotCompanionHarness } from "./harness/bot-harness.ts";
import { ProactivePulseEngine } from "./harness/bot-proactive-pulse.ts";
import { createBotHarnessHost } from "./harness/bot-tools-host.ts";
import { listConnectorsForPlugin, resolvePluginConnectorIdForTool } from "./plugin-connector-rpc.ts";
import { BotStateStore, type BotStoreConfig } from "./store.ts";

export { BotCompanionHarness, BotStateStore, LocalPathGuardError, ProactivePulseEngine, VirtualComputerManager, type BotStoreConfig };
export * from "./defaults.ts";

declare module "@deepseek-ai/cordis" {
  interface Context {
    botHarness?: BotCompanionHarness;
  }
}

export const name = "qianji-bot";
export const inject = ["sessions", "tools"];
export const provide = ["botHarness"];

const EXTERNAL_SIDE_EFFECT_RE =
  /\b(?:gh\s+pr\s+(?:comment|merge|close|review|create)|gh\s+issue\s+(?:comment|create|close)|git\s+push|sendmail|msmtp)\b/i;

export function apply(ctx: Context, config: BotStoreConfig): void {
  if (!ctx.get("connectors")) {
    ctx.plugin(HostConnectorsService);
  }
  const credentials = ctx.get("credentials") as Credentials | undefined;
  const mcpOAuthStore = new McpOAuthTokenStore(() => ctx.get("credentials") as Credentials | undefined);
  const store = new BotStateStore(ctx.sessions, config, credentials);
  store.connectorsHub.setMcpGetter(() => ctx.get("mcp") as Mcp | undefined);
  store.connectorsHub.setOAuthStore(mcpOAuthStore);
  const disposeGoogleTools = registerGoogleWorkspaceTools(ctx.tools, mcpOAuthStore);
  const disposeGitHubTools = registerGitHubConnectorTools(ctx.tools, mcpOAuthStore);
  ctx.inject(["mcp"], (inner) => {
    inner.mcp.setAuthProvider(mcpOAuthStore);
  });
  store.computer.attachBroadcaster((channel, payload) => {
    ctx.get("rpc")?.broadcast(channel, payload);
  });
  ctx.inject(["webServer"], (wsCtx) => {
    store.computer.attachWebServer(wsCtx.get("webServer") as WebServer | undefined);
  });

  const notifyUpdated = (reason: string, extra?: Record<string, unknown>) => {
    ctx.get("rpc")?.broadcast("bot/updated", { reason, ts: Date.now(), ...extra });
  };

  const offConnectors = (ctx.get("connectors") as HostConnectorsService | undefined)?.onChange(() => {
    notifyUpdated("plugin-connectors-changed");
  });

  ctx.tools.setSessionFilter((sessionId, def) => {
    const manager = config.pluginManager?.();
    const connectorsSvc = ctx.get("connectors") as HostConnectorsService | undefined;
    const isBot = store.isBotSession(sessionId);
    if (!def.pluginId && def.connectorId) {
      return isBot && store.isAppPolicyConnectedSync(def.connectorId);
    }
    if (isBot) {
      if (def.name === "bg_process" || def.name === "diagnostics" || def.name === "request_permission") {
        return false;
      }
      if (
        store.computer.localExec.getPermission() === "never" &&
        (def.group === "computer" || def.name.startsWith("computer_"))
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
          return store.isAppPolicyConnectedSync(def.connectorId);
        }
        if (pluginConns.length > 0) {
          return pluginConns.some((c) => store.isAppPolicyConnectedSync(c.id));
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

  const harnessHost = createBotHarnessHost(store, notifyUpdated, () => ctx.get("schedule") as Schedule | undefined);
  const botHarness = new BotCompanionHarness(ctx, harnessHost);
  store.computer.setHarnessBusyProbe(() => botHarness.isBusy());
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

  const pulseEngine = new ProactivePulseEngine({
    ctx,
    get botWorkspaceDir() {
      return store.botWorkspaceDir;
    },
    ensureLoaded: () => store.ensureLoaded(),
    persist: () => store.persist(),
    collectDelta: async (nowMs) => {
      const base = await store.collectConnectorDelta(nowMs);
      const st = await store.ensureLoaded();
      const connectorsSvc = ctx.get("connectors") as HostConnectorsService | undefined;
      for (const reg of connectorsSvc?.list() ?? []) {
        if (!reg.patrol) continue;
        const pol = st.connectorConfigs?.appPolicies?.[reg.id];
        if (!pol?.connected || pol.backgroundSync === false) continue;
        const items = await reg.patrol().catch(() => []);
        for (const item of items) {
          await store.createFeedItem(item.title, item.summary, item.seedPrompt);
        }
      }
      return base;
    },
    stageOutboundDraft: async (input) => {
      const staged = await harnessHost.stageOutboundApproval(input);
      return staged.id;
    },
  });
  pulseEngine.start();

  const idleTimer = setInterval(() => {
    void store.checkIdleAutoSleep().then((slept) => {
      if (slept) notifyUpdated("auto-sleep");
    });
  }, 60_000);
  idleTimer.unref?.();

  ctx.effect(() => async () => {
    offConnectors?.();
    disposeGitHubTools();
    disposeGoogleTools();
    clearInterval(idleTimer);
    pulseEngine.stop();
    ctx.tools.setSessionFilter(undefined);
    await store.computer.dispose();
    await store.liveView.close();
  });

  // Queue external side-effect shell commands and enforce connected MCP & Plugin Connector policies in Bot sessions.
  ctx.on(
    "tools/pre-execute",
    async (call, env) => {
      if (!store.isBotSession(env.sessionId)) return undefined;

      const def = ctx.tools.get(call.name);
      const manager = config.pluginManager?.();
      const connectorsSvc = ctx.get("connectors") as HostConnectorsService | undefined;
      const pluginConnId = def ? resolvePluginConnectorIdForTool(def, manager, connectorsSvc) : undefined;
      const mcpServerId = def?.group?.startsWith("mcp_") ? def.group.slice(4) : undefined;
      const appKey =
        pluginConnId ??
        def?.connectorId ??
        (mcpServerId
          ? mcpServerId.startsWith("preset-mcp-")
            ? mcpServerId.slice("preset-mcp-".length)
            : mcpServerId
          : undefined);

      if (def && appKey) {
        const st = await store.ensureLoaded();
        const policyCfg =
          st.connectorConfigs?.appPolicies?.[appKey] ??
          (mcpServerId ? st.connectorConfigs?.appPolicies?.[mcpServerId] : undefined);
        if (policyCfg) {
          const override = policyCfg.actionPermissions?.[call.name];
          if (override === "deny" || (policyCfg.policy === "strict-read-only" && def.readOnly !== true)) {
            return { deny: true, reason: `连接器「${appKey}」权限策略已禁用写操作：${call.name}` };
          }
          if (override === "allow" && policyCfg.policy !== "always-ask") {
            return { allow: true };
          }
          const needsApproval =
            override === "ask" ||
            policyCfg.policy === "always-ask" ||
            (override === undefined &&
              def.readOnly !== true &&
              (policyCfg.policy === "low-risk-auto" || policyCfg.policy === "read-only-auto"));
          if (needsApproval) {
            const approval = await store.enqueueApproval(
              {
                kind: "shell",
                title: `允许「${appKey}」执行操作：${call.name}`,
                commandSignature: `connector://${appKey}/${call.name}`,
                summary: `${JSON.stringify(call.args).slice(0, 180)}`,
                sessionId: env.sessionId,
              },
              `${call.name} ${JSON.stringify(call.args)}`,
            );
            notifyUpdated("approval-queued", { approvalId: approval.id });
            return {
              deny: true,
              reason: `Connected app "${appKey}" requires user confirmation in the right-side 批准 tab before running "${call.name}" (approval id: ${approval.id}).`,
            };
          }
          return { allow: true };
        }
      }

      if (call.name.startsWith("computer_")) {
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
        if (
          store.computer.getActiveBox() === null &&
          process.env.VITEST !== "true" &&
          process.env.NODE_ENV !== "test" &&
          (call.name === "write" || call.name === "edit")
        ) {
          await store.computer.getSnapshot();
        }
        if (store.computer.getActiveBox() === null && store.computer.localExec.getPermission() === "never") {
          return {
            deny: true,
            reason:
              "已关闭「允许操作本机电脑」，当前仅允许在虚拟桌面内操作；但虚拟桌面尚未就绪，请启动本地 Docker 或在「设置 → 电脑」中配置远程执行节点。",
          };
        }
      }

      if (call.name === "bash" || call.name === "powershell") {
        const cmd = typeof call.args.command === "string" ? call.args.command.trim() : "";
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
    },
    true,
  );

  ctx.on(
    "tools/execute",
    async (call, env, next) => {
      if (!store.isBotSession(env.sessionId)) return next();
      const vmOut = await store.executeToolInVm(call, env);
      if (vmOut !== undefined) return vmOut;
      return next();
    },
    true,
  );

  ctx.on("schedule/run", (run: ScheduledRun) => {
    const scheduleSvc = ctx.get("schedule") as
      | { list?: () => Array<{ id: string; cwd?: string; scope?: string }> }
      | undefined;
    const matchedTask = scheduleSvc?.list?.().find((t) => t.id === run.taskId);
    const taskCwd = run.cwd ?? matchedTask?.cwd;
    const taskScope = run.scope ?? matchedTask?.scope;
    if (run.sessionId !== undefined && (config.asPrimaryAgent === true || taskScope === "bot")) {
      store.registerBotSession(run.sessionId);
    }
    void store
      .recordScheduledRun(run, taskCwd, taskScope)
      .then((bridged) => {
        if (bridged) {
          notifyUpdated("scheduled-run", {
            runId: run.id,
            taskId: run.taskId,
            status: run.status,
            sessionId: run.sessionId,
          });
        }
      })
      .catch(() => undefined);
  });

  ctx.inject(["rpc"], (rpcCtx) => {
    registerBotRpcMethods(rpcCtx, store, pulseEngine, config.pluginManager, mcpOAuthStore);
  });
}