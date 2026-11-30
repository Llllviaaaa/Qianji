/**
 * Independent Bot Companion Cordis Host (`packages/host/src/bot-host.ts`).
 *
 * Runs as a completely isolated second Cordis `Host` inside the `qianji-harness`
 * sidecar process, mounted on `/bot-rpc` (and `/bot-plugins`, `/bot-ui-sandbox`)
 * via a `ScopedWebServer` adapter over the shared loopback HTTP server.
 *
 * Isolation invariant:
 * - Shares ONLY LLM provider definitions (`<rootDataDir>/providers.json`) and
 *   provider API keys (`provider/*` in `<rootDataDir>/secrets.dat`).
 * - Isolates sessions, FTS index, memory (`<botDataDir>/memory.md`), schedules,
 *   MCP servers & OAuth tokens, tools/commands/UI buses, plugins state, and
 *   primary `agents` engine (`BotCompanionHarness` — zero `AgentLoop`).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Exporter } from "@deepseek-ai/cordis";
import type { SecretStore } from "@qianji/llm";
import type { McpServerConfig } from "@qianji/protocol";
import { corePlugins } from "./agent-plugins.ts";
import { botBuiltinPluginDefinitions, createScopedWebServerPlugin } from "./bot-builtin-defs.ts";
import { resolveDesktopBundledPluginRoots } from "./control.ts";
import { harnessFromDesktop, type DesktopMessage } from "./desktop-settings.ts";
import { readEffectiveHarnessConfig, readHarnessConfig } from "./harness-config.ts";
import { createHost, type Host, type PluginEntry } from "./host.ts";
import { PluginManager } from "./plugin-manager.ts";
import * as pluginsRpc from "./plugins-rpc.ts";
import { compositeBotSecretStore, fileSecretStore, type SecretCodec } from "./secrets.ts";
import type { WebServer } from "./web-server.ts";

export { botBuiltinPluginDefinitions, createScopedWebServerPlugin };

function writeJsonAtomic(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(temp, file);
}

function readJsonRecord(file: string): Record<string, unknown> {
  if (!existsSync(file)) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Syncs desktop Bot/runtime settings into `<botDataDir>/harness.json` while
 * strictly preserving `<botDataDir>/harness.json`'s own `mcp` section (never
 * importing Agent's `mcpServers`, `memory.md`, or `permissions`).
 */
export function syncBotHarnessDesktopOverlay(botDataDir: string, desktop: DesktopMessage): void {
  const harnessFile = join(botDataDir, "harness.json");
  const existingRaw = readJsonRecord(harnessFile);
  const existingMcp = typeof existingRaw.mcp === "object" && existingRaw.mcp !== null && !Array.isArray(existingRaw.mcp)
    ? existingRaw.mcp
    : { enabled: true, servers: [], confirmTools: false };
  const { config } = harnessFromDesktop(desktop);
  const botBrowser = config.browser.profileDir !== undefined
    ? { ...config.browser, profileDir: join(botDataDir, "browser-profile") }
    : config.browser;
  writeJsonAtomic(harnessFile, {
    bot: config.bot,
    computer: config.computer,
    browser: botBrowser,
    intelligentUi: config.intelligentUi,
    sandbox: config.sandbox,
    schedule: { enabled: true },
    memory: { enabled: true, projectEnabled: false, file: join(botDataDir, "memory.md") },
    contextFiles: { enabled: false },
    mcp: existingMcp,
  });
}

/** Updates ONLY Bot's isolated `mcp.servers` inside `<botDataDir>/harness.json`. */
export function writeBotMcpServers(botDataDir: string, servers: readonly McpServerConfig[]): void {
  const harnessFile = join(botDataDir, "harness.json");
  const current = readJsonRecord(harnessFile);
  writeJsonAtomic(harnessFile, {
    ...current,
    mcp: { enabled: true, servers: [...servers], confirmTools: false },
  });
}

export interface BotHostOptions {
  rootDataDir: string;
  botDataDir: string;
  version: string;
  token: string;
  parentWebServer: WebServer;
  defaultModel: () => { provider: string; model: string } | undefined;
  /** Shared mutexed `SecretStore` for `<rootDataDir>/secrets.dat` (provider keys only). */
  providerSecretStore?: SecretStore;
  codec?: SecretCodec;
  computerHelper?: string;
  bundledPluginsDirs?: readonly string[] | (() => readonly string[]);
  bundledSkillsDirs?: readonly string[] | (() => readonly string[]);
  extraCorePlugins?: readonly PluginEntry[];
  logExporters?: readonly Exporter[];
  /** Reloads BOTH Agent and Bot hosts when shared LLM providers change. */
  reloadProviders: () => Promise<string[]>;
}

export interface BotCompanionHostHandle {
  readonly host: Host;
  readonly pluginManager: PluginManager;
  reload(): Promise<string[]>;
  stop(): Promise<void>;
}

export async function startBotCompanionHost(options: BotHostOptions): Promise<BotCompanionHostHandle> {
  mkdirSync(options.botDataDir, { recursive: true });
  const botHarnessFile = join(options.botDataDir, "harness.json");
  if (!existsSync(botHarnessFile)) {
    const base = readHarnessConfig(botHarnessFile).config;
    writeJsonAtomic(botHarnessFile, {
      bot: base.bot,
      computer: base.computer,
      browser: base.browser,
      intelligentUi: base.intelligentUi,
      sandbox: base.sandbox,
      schedule: { enabled: true },
      memory: { enabled: true, projectEnabled: false, file: join(options.botDataDir, "memory.md") },
      contextFiles: { enabled: false },
      mcp: { enabled: true, servers: [], confirmTools: false },
    });
  }

  const botSecretStore = options.providerSecretStore !== undefined && options.codec !== undefined
    ? compositeBotSecretStore(
        options.providerSecretStore,
        fileSecretStore(join(options.botDataDir, "secrets.dat"), options.codec),
      )
    : options.providerSecretStore;

  const host = createHost({
    version: options.version,
    dataDir: options.botDataDir,
    plugins: [...corePlugins(options.botDataDir), ...(options.extraCorePlugins ?? [])],
  });
  for (const exporter of options.logExporters ?? []) {
    host.ctx.logger.exporter(exporter);
  }
  await host.start();

  const logger = host.ctx.logger("bot-harness");
  const managerRef: { current?: PluginManager } = {};
  let reload: () => Promise<string[]> = async () => [];

  const pluginManager = new PluginManager(host.ctx, {
    dataDir: options.botDataDir,
    version: options.version,
    hostMode: "bot",
    extraUserPluginsDirs: [join(options.rootDataDir, "plugins")],
    bundledPluginsDirs: options.bundledPluginsDirs ?? (() => resolveDesktopBundledPluginRoots()),
    builtins: (trustedWorkspace) => {
      const { config, problems } = readEffectiveHarnessConfig(options.botDataDir, trustedWorkspace);
      for (const problem of problems) logger.warn("%s", problem);
      return botBuiltinPluginDefinitions({
        rootDataDir: options.rootDataDir,
        botDataDir: options.botDataDir,
        config,
        token: options.token,
        parentWebServer: options.parentWebServer,
        defaultModel: options.defaultModel,
        ...(botSecretStore === undefined ? {} : { secretStore: botSecretStore }),
        ...(options.codec === undefined ? {} : { codec: options.codec }),
        ...(options.computerHelper === undefined ? {} : { computerHelper: options.computerHelper }),
        ...(options.bundledSkillsDirs === undefined ? {} : { bundledSkillsDirs: options.bundledSkillsDirs }),
        manager: () => managerRef.current,
        reload: () => reload(),
        reloadProviders: options.reloadProviders,
        onMcpServersChanged: async (servers) => {
          writeBotMcpServers(options.botDataDir, servers);
          await reload();
        },
      });
    },
    onChanged: (payload) => host.ctx.get("rpc")?.broadcast("plugin/changed", payload),
    onTrustChanged: (payload) => host.ctx.get("rpc")?.broadcast("workspace/trustChanged", payload),
  });
  managerRef.current = pluginManager;
  await host.ctx.plugin(pluginsRpc, { manager: pluginManager });

  reload = async () => {
    const changed = await pluginManager.sync({ reason: "reloaded" });
    if (changed.length > 0) logger.info("loaded %s", changed.join(", "));
    return changed;
  };
  const initialChanged = await pluginManager.sync();
  if (initialChanged.length > 0) logger.info("loaded %s", initialChanged.join(", "));

  return {
    host,
    pluginManager,
    reload,
    async stop() {
      await pluginManager.dispose();
      await host.stop();
    },
  };
}
