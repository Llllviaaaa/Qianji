/**
 * Built-in Cordis plugin definitions for the isolated Bot Companion Host
 * (`packages/host/src/bot-builtin-defs.ts`).
 */
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import type { Context, Plugin } from "@deepseek-ai/cordis";
import * as browser from "@qianji/browser";
import * as computer from "@qianji/computer";
import * as intelligentUi from "@qianji/intelligent-ui";
import type { SecretStore } from "@qianji/llm";
import * as llmAnthropic from "@qianji/llm-anthropic";
import * as llmGemini from "@qianji/llm-gemini";
import * as llmOpenaiCompat from "@qianji/llm-openai-compat";
import * as llmOpenaiResponses from "@qianji/llm-openai-responses";
import * as memory from "@qianji/memory";
import { Pricing } from "@qianji/pricing";
import * as promptContext from "@qianji/prompt-context";
import type { McpServerConfig } from "@qianji/protocol";
import { Schedule } from "@qianji/schedule";
import * as sessionJsonl from "@qianji/session-jsonl";
import * as sessionSearchFts from "@qianji/session-search-fts";
import * as toolBash from "@qianji/tool-bash";
import * as toolFs from "@qianji/tool-fs";
import * as toolGuards from "@qianji/tool-guards";
import * as toolOutput from "@qianji/tool-output";
import type { BuiltinPluginDefinition } from "./agent-plugins.ts";
import * as botPlugin from "@qianji/bot";
import { createMcpHostPlugin, createPluginSkillsResolver, fileRevision } from "./builtin-feature-defs.ts";
import * as commandsRpc from "./commands-rpc.ts";
import { resolveDesktopBundledSkillRoots } from "./control.ts";
import * as diagnostics from "./diagnostics.ts";
import type { HarnessConfig } from "./harness-config.ts";
import { bashSandboxPlugin, configRpcPlugin, secretStore } from "./host-plugins.ts";
import * as llmRpc from "./llm-rpc.ts";
import type { PluginManager } from "./plugin-manager.ts";
import * as providerAdmin from "./provider-admin.ts";
import * as providers from "./providers.ts";
import { RpcGateway } from "./rpc.ts";
import type { SecretCodec } from "./secrets.ts";
import * as sessionsRpc from "./sessions-rpc.ts";
import * as uiRpc from "./ui-rpc.ts";
import type { WebRoute, WebServer, WebUpgradeRoute } from "./web-server.ts";

const botMcpHostPlugin = createMcpHostPlugin("qianji-bot-mcp-host");

/**
 * Cordis plugin exposing a scoped `webServer` adapter into `botHost` that
 * delegates to `parentWebServer`, isolates `/plugins` -> `/bot-plugins`, and
 * disposes every Bot route cleanly when `botHost` stops.
 */
export function createScopedWebServerPlugin(
  parentWebServer: WebServer,
  options: { pluginsPathPrefix?: string } = {},
): Plugin {
  const pluginsPathPrefix = options.pluginsPathPrefix ?? "/bot-plugins";
  return {
    name: "qianji-bot-scoped-web-server",
    apply(ctx: Context) {
      const cleanups = new Set<() => void>();
      const track = (dispose: () => void): (() => void) => {
        let done = false;
        const once = (): void => {
          if (done) return;
          done = true;
          cleanups.delete(once);
          dispose();
        };
        cleanups.add(once);
        return once;
      };
      const scoped = {
        get server() {
          return parentWebServer.server;
        },
        listen: (port: number) => parentWebServer.listen(port),
        boundPort: () => parentWebServer.boundPort(),
        admit: (req: IncomingMessage) => parentWebServer.admit(req),
        register: (route: WebRoute) => {
          const rewritten: WebRoute = route.path === "/plugins"
            ? {
                ...route,
                path: pluginsPathPrefix,
                handler: (req, res) => {
                  if (typeof req.url === "string" && req.url.startsWith(pluginsPathPrefix)) {
                    req.url = `/plugins${req.url.slice(pluginsPathPrefix.length)}`;
                  }
                  return route.handler(req, res);
                },
              }
            : route;
          return track(parentWebServer.register(rewritten));
        },
        registerUpgrade: (route: WebUpgradeRoute) => track(parentWebServer.registerUpgrade(route)),
      };
      ctx.provide("webServer", scoped as unknown as WebServer);
      ctx.effect(() => () => {
        for (const dispose of [...cleanups]) dispose();
      }, "bot scoped webServer cleanup");
    },
  };
}

export interface BotBuiltinDefsParams {
  rootDataDir: string;
  botDataDir: string;
  config: HarnessConfig;
  token: string;
  parentWebServer: WebServer;
  defaultModel: () => { provider: string; model: string } | undefined;
  secretStore?: SecretStore;
  codec?: SecretCodec;
  computerHelper?: string;
  bundledSkillsDirs?: readonly string[] | (() => readonly string[]);
  manager: () => PluginManager | undefined;
  reload: () => Promise<string[]>;
  reloadProviders: () => Promise<string[]>;
  onMcpServersChanged: (servers: readonly McpServerConfig[]) => Promise<void>;
}

const botDef = (
  id: string,
  name: string,
  description: string,
  plugin: Plugin,
  extra: Partial<Omit<BuiltinPluginDefinition, "id" | "name" | "description" | "plugin">> = {},
): BuiltinPluginDefinition => ({
  id,
  name,
  description,
  enabled: true,
  hasHost: true,
  hasClient: false,
  plugin,
  ...extra,
});

export function botBuiltinPluginDefinitions(params: BotBuiltinDefsParams): BuiltinPluginDefinition[] {
  const { rootDataDir, botDataDir, config } = params;
  const sharedProvidersFile = join(rootDataDir, "providers.json");
  const sharedSecretsFile = join(rootDataDir, "secrets.dat");
  const { secretsFile: _ignoredSecretsFile, ...botMcpConfig } = config.mcp;
  const defs: Array<BuiltinPluginDefinition | false> = [
    botDef("web-server", "Bot 作用域 HTTP 网关 (web-server)", "复用主回环端口并将 Bot 路由隔离挂载", createScopedWebServerPlugin(params.parentWebServer, { pluginsPathPrefix: "/bot-plugins" }), {
      canDisable: false,
      provides: ["webServer"],
    }),
    botDef("rpc-gateway", "Bot JSON-RPC 通信网关 (rpc-gateway)", "通过 /bot-rpc 暴露独立 Bot Companion JSON-RPC 总线", RpcGateway, {
      canDisable: false,
      inject: ["webServer", "hostInfo"],
      provides: ["rpc"],
      config: { token: params.token, path: "/bot-rpc" },
    }),
    params.secretStore !== undefined && botDef("secret-store", "Bot 组合加密凭据库 (secret-store)", "共享 provider/* 密钥并隔离 Bot 专属凭据", secretStore, {
      inject: ["credentials"],
      config: { store: params.secretStore },
    }),
    botDef("bot-mode", "AI 分身引擎 (bot-mode)", "分身运行所需的后台引擎，管理会话、数据和审批。可单独隐藏「Bot 分身入口」或停用巡检、简报等业务插件。", botPlugin, {
      canDisable: false,
      canOverride: false,
      targets: ["bot"],
      inject: ["sessions", "tools"],
      provides: ["agents", "botHarness", "botConnectorRuntime", "botFeatureRuntime"],
      config: {
        dataDir: botDataDir,
        asPrimaryAgent: true,
        managedFeatures: true,
        defaultModel: params.defaultModel,
        ...(config.bot.displayName ? { displayName: config.bot.displayName } : {}),
        ...(config.bot.avatarPreset ? { avatarPreset: config.bot.avatarPreset } : {}),
        serverMode: config.bot.serverMode,
        localCpuCores: config.bot.localCpuCores,
        localMemoryGb: config.bot.localMemoryGb,
        localDiskGb: config.bot.localDiskGb,
        autoSleepIdle: config.bot.autoSleepIdle,
        ...(config.bot.remoteHost ? { remoteHost: config.bot.remoteHost } : {}),
        remotePort: config.bot.remotePort,
        ...(config.bot.remoteUser ? { remoteUser: config.bot.remoteUser } : {}),
        ...(config.bot.remoteWorkDir ? { remoteWorkDir: config.bot.remoteWorkDir } : {}),
        ...(config.bot.workspaceDir ? { workspaceDir: config.bot.workspaceDir } : {}),
        ...(config.bot.storageDir ? { storageDir: config.bot.storageDir } : {}),
        ...(config.computer.helper ?? params.computerHelper ? { computerHelperPath: config.computer.helper ?? params.computerHelper } : {}),
        pluginManager: params.manager,
        onMcpServersChanged: params.onMcpServersChanged,
      },
    }),
    ...botPlugin.botFeaturePlugins.map(({ id, name, description, plugin }) =>
      botDef(id, name, description, plugin, { targets: ["bot"], inject: plugin.inject, canDisable: true, canOverride: true })),
    ...botPlugin.botConnectorPlugins.map(({ id, name, description, plugin, dependencies }) =>
      botDef(id, name, description, plugin, {
        targets: ["bot"], builtinDependencies: dependencies, inject: plugin.inject, canDisable: true, canOverride: true,
      })),
    ...botPlugin.botOAuthPlugins.map(({ pluginId, name, description, plugin, owner, dependencies }) =>
      botDef(pluginId, name, description, plugin, {
        targets: ["bot"], builtinDependencies: dependencies,
        inject: plugin.inject,
        config: { servers: botMcpConfig.servers?.filter((s) => botPlugin.presetOwner(s.id) === owner) },
      })),
    botDef("llm-openai-compat", "OpenAI Chat Completions 协议 (llm-openai-compat)", "OpenAI 兼容流式协议适配器", llmOpenaiCompat, { inject: ["llm", "credentials"] }),
    botDef("llm-openai-responses", "OpenAI Responses 协议 (llm-openai-responses)", "OpenAI Responses 流式适配器", llmOpenaiResponses, { inject: ["llm", "credentials"] }),
    botDef("llm-anthropic", "Anthropic Messages 协议 (llm-anthropic)", "Claude Messages 流式适配器", llmAnthropic, { inject: ["llm", "credentials"] }),
    botDef("llm-gemini", "Google Gemini 协议 (llm-gemini)", "Gemini GenerateContent 流式适配器", llmGemini, { inject: ["llm", "credentials"] }),
    botDef("pricing", "离线模型计费估算 (pricing)", "估算 Bot 会话调用成本", Pricing, { provides: ["pricing"] }),
    botDef("session-jsonl", "Bot JSONL 会话持久化 (session-jsonl)", "将 Bot 会话独立持久化到 bot-harness/sessions", sessionJsonl, {
      inject: ["sessions"],
      config: { dir: join(botDataDir, "sessions") },
    }),
    botDef("session-search-fts", "Bot 全文检索索引 (session-search-fts)", "独立的 Bot 会话 SQLite FTS5 索引", sessionSearchFts, {
      inject: ["sessions"],
      provides: ["sessionSearch"],
      config: { sessionsDir: join(botDataDir, "sessions"), indexFile: join(botDataDir, "index.sqlite") },
    }),
    botDef("tool-fs", "本地文件读写工具集 (tool-fs)", "提供 Bot 文件读写与检索工具", toolFs, { inject: ["tools"] }),
    botDef("tool-bash", "本地命令执行工具 (tool-bash)", "提供 Bot 命令行执行工具", toolBash, {
      inject: ["tools"],
      config: { spillDir: join(botDataDir, "spill") },
    }),
    botDef("tool-output", "工具输出上限 (tool-output)", "截断超长工具输出并落盘至 bot-harness/spill", toolOutput, {
      inject: ["tools"],
      config: { spillDir: join(botDataDir, "spill") },
    }),
    botDef("tool-guards", "工具调用保护 (tool-guards)", "限制超时与重复工具调用", toolGuards, { inject: ["tools"], config: {} }),
    botDef("sandbox", "Windows 轻量沙箱 (sandbox)", "为 Bot 命令行工具提供轻量沙箱保护", bashSandboxPlugin, {
      enabled: config.sandbox.enabled,
      inject: ["tools", "sessions"],
    }),
    botDef("providers", "共享模型服务商路由 (providers)", "从共享 providers.json 实例化 Bot 独立模型适配器", providers, {
      inject: ["llm", "credentials"],
      config: {
        file: sharedProvidersFile,
        revision: fileRevision(sharedProvidersFile),
        autoRegisterBuiltinProtocols: false,
        ...(config.llm === undefined ? {} : { llm: config.llm }),
      },
    }),
    botDef("prompt-context", "Bot 技能上下文 (prompt-context)", "加载 Bot 作用域插件技能与内置技能", promptContext, {
      inject: ["systemPrompt"],
      config: {
        dataDir: botDataDir,
        contextFiles: false,
        instructions: "",
        bundledSkillsDirs: params.bundledSkillsDirs ?? (() => resolveDesktopBundledSkillRoots()),
        pluginSkills: createPluginSkillsResolver(params.manager, "bot"),
        excludeBundledSkills: ["swarm-coordinator", "swarm-monitor"],
      },
    }),
    botDef("intelligent-ui", "Intelligent UI 交互式界面 (intelligent-ui)", "支持在 Bot 对话流内渲染交互界面", intelligentUi, {
      enabled: config.intelligentUi.enabled,
      inject: ["sessions", "tools", "systemPrompt"],
    }),
    botDef("memory", "Bot 独立长期记忆 (memory)", "管理分身长期记忆和偏好学习，停用后保留原记录。", {
      name: memory.name,
      inject: [...memory.inject, "botFeatureRuntime", "rpc"],
      apply(ctx: Context, settings: memory.Config) {
        const { store } = ctx.botFeatureRuntime;
        memory.apply(ctx, { ...settings, fileFor: (id) => store.enterSession(id, undefined, () => store.memoryFile) });
        botPlugin.mountBotMemory(ctx);
      },
    }, {
      inject: ["tools", "systemPrompt", "botFeatureRuntime", "rpc"],
      config: { file: join(botDataDir, "memory.md"), userEnabled: true, projectEnabled: false },
    }),
    botDef("mcp", "Bot 独立 MCP 桥接 (mcp)", "仅连接 Bot 专属配置与连接器的 MCP 服务器", botMcpHostPlugin, {
      enabled: config.mcp.enabled !== false,
      inject: ["sessions", "tools", "ui"],
      provides: ["mcp"],
      config: { ...botMcpConfig, servers: (botMcpConfig.servers ?? []).filter((s) => !botPlugin.presetOwner(s.id)) },
    }),
    botDef("computer", "本机桌面控制 (computer)", "Bot 桌面控制工具", computer, {
      enabled: config.computer.enabled,
      inject: ["tools", "ui", "sessions"],
      config: { ...config.computer, helper: config.computer.helper ?? params.computerHelper },
    }),
    botDef("browser", "内置自动化浏览器 (browser)", "Bot 自动化浏览器工具", browser, {
      enabled: config.browser.enabled,
      inject: ["tools", "ui", "sessions"],
      config: config.browser,
    }),
    botDef("schedule", "Bot 独立定时任务 (schedule)", "管理和执行 Bot 的单次提醒与周期任务。主动巡检由独立插件控制。", Schedule, {
      inject: ["sessions", "agents", "ui"],
      provides: ["schedule"],
      config: {
        tasksFile: join(botDataDir, "schedules.json"),
        runsFile: join(botDataDir, "schedule-runs.jsonl"),
        defaultModel: params.defaultModel,
      },
    }),
    botDef("sessions-rpc", "Bot 会话 RPC 服务 (sessions-rpc)", "暴露 Bot 会话、模型列表与用量控制接口", sessionsRpc, {
      inject: ["rpc", "sessions", "agents", "llm"],
      config: { defaultModel: params.defaultModel },
    }),
    botDef("commands-rpc", "Bot 斜杠命令 RPC 服务 (commands-rpc)", "暴露 Bot 斜杠命令接口", commandsRpc, {
      inject: ["rpc", "commands"],
      config: { manager: params.manager },
    }),
    botDef("ui-rpc", "Bot 交互审批 RPC 服务 (ui-rpc)", "暴露 Bot 交互审批与沙箱资源路由", uiRpc, {
      inject: ["rpc", "ui"],
      config: { sandboxPrefix: "/bot-ui-sandbox" },
    }),
    botDef("diagnostics", "Bot 诊断服务 (diagnostics)", "暴露 Bot 运行诊断接口", diagnostics, {
      inject: ["rpc", "hostInfo"],
    }),
    botDef("llm-rpc", "Bot 直连模型补全服务 (llm-rpc)", "暴露 Bot 轻量单轮补全接口", llmRpc, {
      inject: ["rpc", "llm"],
      config: { defaultModel: params.defaultModel },
    }),
    botDef("provider-admin", "共享模型服务商管理接口 (provider-admin)", "读写共享 providers.json 与 secrets.dat 并同步双 Host", providerAdmin, {
      inject: ["rpc", "credentials"],
      config: {
        file: sharedProvidersFile,
        secretsFile: sharedSecretsFile,
        ...(params.codec === undefined ? {} : { codec: params.codec }),
        reload: params.reloadProviders,
      },
    }),
    botDef("config-rpc", "Bot 配置热重载接口 (config-rpc)", "暴露 config.reload 同步 Bot Host", configRpcPlugin, {
      inject: ["rpc"],
      config: { reload: params.reload },
    }),
  ];
  return defs.filter((entry): entry is BuiltinPluginDefinition => entry !== false);
}
