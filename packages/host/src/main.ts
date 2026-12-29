/**
 * Process entry of the Harness Host (ADR 0001).
 *
 * Usage: qianji-harness --data-dir <dir> [--port <n>] [--page-origin <origin>]... [--exit-with-stdin]
 *        qianji-harness run [options] <prompt>   (headless, see headless.ts)
 *        qianji-harness gateway [options]        (remote execution node, see gateway-command.ts)
 *
 * The RPC token comes from QIANJI_HARNESS_TOKEN, never the command line, so it
 * does not show in process listings. Without it (a host started by hand for
 * browser-only development) a token is generated and written to stderr.
 * Once listening, the host prints one JSON line `{"port": n}` on stdout and
 * nothing else there; logs go to stderr.
 */
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { Logger, type Exporter } from "@deepseek-ai/cordis";
import { requireFlagValue } from "./argv.ts";
import { loggedPluginSync } from "./plugin-sync.ts";
import { builtinPluginDefinitions, corePlugins } from "./agent-plugins.ts";
import { isWorkspaceTrusted } from "./plugin-store.ts";
import {
  startBotCompanionHost,
  syncBotHarnessDesktopOverlay,
  type BotCompanionHostHandle,
} from "./bot-host.ts";
import { migrateLegacyBotHarnessData, resolveBotHarnessDataDir } from "./bot-migration.ts";
import {
  applyDesktopMessage,
  cleanupLegacySeededPlugins,
  parseControlLine,
  resolveDesktopBundledPluginRoots,
  resolveDesktopBundledSkillRoots,
  resolveDesktopPluginTypesDir,
} from "./control.ts";
import { extractDataDirFromArgv, installHostCrashGuards } from "./crash-guard.ts";
import { runGatewayCommand } from "./gateway-command.ts";
import { readEffectiveHarnessConfig } from "./harness-config.ts";
import { runHeadless } from "./headless.ts";
import { createHost } from "./host.ts";
import { logFileExporter } from "./log-file.ts";
import { PluginManager } from "./plugin-manager.ts";
import * as pluginsRpc from "./plugins-rpc.ts";
import { computerHelperPathFromEnv, harnessTokenFromEnv } from "./host-env.ts";
import { readDefaultModel } from "./providers.ts";
import { dpapiCodec, fileSecretStore } from "./secrets.ts";
import { watchEventLoopStalls } from "./stall-watch.ts";

declare const QIANJI_HOST_VERSION: string | undefined;

export const HOST_VERSION = typeof QIANJI_HOST_VERSION === "string" ? QIANJI_HOST_VERSION : "0.0.0-dev";

export interface MainOptions {
  dataDir: string;
  port: number;
  pageOrigins: string[];
  exitWithStdin: boolean;
}

export function parseOptions(argv: readonly string[]): MainOptions {
  const options: MainOptions = { dataDir: "", port: 0, pageOrigins: [], exitWithStdin: false };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = (): string => requireFlagValue(argv, index++, flag);
    if (flag === "--port") options.port = Number(value());
    else if (flag === "--data-dir") options.dataDir = value();
    else if (flag === "--page-origin") options.pageOrigins.push(value());
    else if (flag === "--exit-with-stdin") options.exitWithStdin = true;
    else throw new Error(`unknown argument ${flag}`);
  }
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) throw new Error("--port must be a port number");
  if (options.dataDir === "") throw new Error("--data-dir is required");
  return options;
}

export const stderrExporter: Exporter = {
  colors: false,
  export(message) {
    const formatted = Logger.format(stderrExporter, message);
    const framed = formatted
      .split(/\r?\n/)
      .map((line, index) => (index === 0 ? `[harness] ${line}` : `[harness|] ${line}`))
      .join("\n");
    process.stderr.write(`${framed}\n`);
  },
};

export async function main(argv: readonly string[]): Promise<void> {
  let activeLogsDir: string | undefined = (() => {
    const initialDataDir = extractDataDirFromArgv(argv);
    return initialDataDir === undefined ? undefined : join(initialDataDir, "logs");
  })();
  let started = false;
  const managerRef: { current?: PluginManager } = {};
  const botManagerRef: { current?: PluginManager } = {};
  const crashGuard = installHostCrashGuards({
    getLogsDir: () => activeLogsDir,
    isStarted: () => started,
    onPluginError: (reason) =>
      managerRef.current?.attributeExternalPluginError(reason)
      ?? botManagerRef.current?.attributeExternalPluginError(reason),
    onPluginStorm: (pluginId, error) => {
      managerRef.current?.circuitBreakPlugin(pluginId, error);
      botManagerRef.current?.circuitBreakPlugin(pluginId, error);
    },
  });

  if (argv[0] === "run") {
    started = true;
    try {
      process.exitCode = await runHeadless(argv.slice(1));
      return;
    } finally {
      crashGuard.dispose();
    }
  }

  if (argv[0] === "gateway") {
    started = true;
    try {
      await runGatewayCommand(argv.slice(1));
      return;
    } finally {
      crashGuard.dispose();
    }
  }

  let options: MainOptions;
  try {
    options = parseOptions(argv);
  } catch (error) {
    crashGuard.dispose();
    throw error;
  }
  const { dataDir } = options;
  activeLogsDir = join(dataDir, "logs");

  let token = harnessTokenFromEnv();
  if (token === undefined || token === "") {
    token = randomBytes(32).toString("base64url");
    process.stderr.write(`[harness] QIANJI_HARNESS_TOKEN not set; generated ${token}\n`);
  }

  const providersFile = join(dataDir, "providers.json");
  const botDataDir = resolveBotHarnessDataDir(dataDir);
  const defaultModel = () => readDefaultModel(providersFile);
  const codec = await dpapiCodec();
  const providerSecretStore = codec !== undefined ? fileSecretStore(join(dataDir, "secrets.dat"), codec) : undefined;
  let reload: () => Promise<string[]> = async () => [];
  let botHandle: BotCompanionHostHandle | undefined;
  const reloadBoth = async (): Promise<string[]> => {
    const [agentChanged, botChanged] = await Promise.all([
      reload(),
      botHandle !== undefined ? botHandle.reload() : Promise.resolve([]),
    ]);
    return [...agentChanged, ...botChanged];
  };
  const host = createHost({
    version: HOST_VERSION,
    dataDir,
    plugins: corePlugins(undefined, { requireToolPolicy: true }),
  });
  host.ctx.logger.exporter(stderrExporter);
  // ~/.qianji/logs: the desktop writes its own log beside this one. Its level follows
  // Settings → 日志等级, which every desktop message (the first arrives at start) carries.
  const fileLog = logFileExporter(activeLogsDir);
  host.ctx.logger.exporter(fileLog);
  let stopStallWatch = (): void => undefined;

  try {
    await host.start();

    // Built-in plugins + dynamic user/workspace plugins managed uniformly by PluginManager.
    const logger = host.ctx.logger("harness");
    for (const note of migrateLegacyBotHarnessData(dataDir, botDataDir)) {
      logger.info("%s", note);
    }
    // Plugins share this event loop, so a synchronous hang in one freezes every session (ADR 0017).
    stopStallWatch = watchEventLoopStalls({
      onStall: (blockedMs) => logger.warn("event loop blocked for %dms; every session and RPC waited", blockedMs),
    });
    const initialBundledRoots = resolveDesktopBundledPluginRoots();
    if (initialBundledRoots.length > 0) {
      for (const note of cleanupLegacySeededPlugins(dataDir, initialBundledRoots)) {
        logger.info("%s", note);
      }
    }
    const computerHelper = computerHelperPathFromEnv();
    let latestDesktopExe: string | undefined;
    const pluginManager = new PluginManager(host.ctx, {
      dataDir,
      version: HOST_VERSION,
      hostMode: "agent",
      onCatalogMutation: async change => botHandle?.pluginManager.sync(change),
      bundledPluginsDirs: () => resolveDesktopBundledPluginRoots(latestDesktopExe),
      builtins: (trustedWorkspace) => {
        const { config, problems } = readEffectiveHarnessConfig(dataDir, trustedWorkspace);
        for (const problem of problems) logger.warn("%s", problem);
        return builtinPluginDefinitions(dataDir, config, {
          isWorkspaceTrusted: cwd => isWorkspaceTrusted(dataDir, cwd),
          scheduler: { defaultModel },
          ...(computerHelper ? { computerHelper } : {}),
          ...(codec === undefined ? {} : { codec }),
          ...(providerSecretStore === undefined ? {} : { secretStore: providerSecretStore }),
          bundledSkillsDirs: () => resolveDesktopBundledSkillRoots(latestDesktopExe),
          pluginTypesDir: () => resolveDesktopPluginTypesDir(latestDesktopExe),
          gateway: {
            pageOrigins: options.pageOrigins,
            token,
            defaultModel,
            manager: () => managerRef.current,
            reload: () => reload(),
            reloadProviders: reloadBoth,
          },
        });
      },
      onChanged: (payload) => host.ctx.get("rpc")?.broadcast("plugin/changed", payload),
      onTrustChanged: (payload) => host.ctx.get("rpc")?.broadcast("workspace/trustChanged", payload),
    });
    managerRef.current = pluginManager;
    await host.ctx.plugin(pluginsRpc, { manager: pluginManager });

    const sync = loggedPluginSync(pluginManager, logger);
    reload = () => sync({ reason: "reloaded" });
    await sync();

    const webServer = host.ctx.get("webServer");
    if (webServer === undefined) {
      throw new Error("web-server plugin must remain enabled when starting the HTTP/RPC host");
    }

    botHandle = await startBotCompanionHost({
      rootDataDir: dataDir,
      botDataDir,
      version: HOST_VERSION,
      token,
      parentWebServer: webServer,
      defaultModel,
      ...(providerSecretStore === undefined ? {} : { providerSecretStore }),
      ...(codec === undefined ? {} : { codec }),
      ...(computerHelper ? { computerHelper } : {}),
      bundledPluginsDirs: () => resolveDesktopBundledPluginRoots(latestDesktopExe),
      bundledSkillsDirs: () => resolveDesktopBundledSkillRoots(latestDesktopExe),
      logExporters: [stderrExporter, fileLog],
      reloadProviders: reloadBoth,
    });
    botManagerRef.current = botHandle.pluginManager;

    const port = await webServer.listen(options.port);
    started = true;
    process.stdout.write(`${JSON.stringify({ port })}\n`);

    let stopping = false;
    const shutdown = (): void => {
      if (stopping) return;
      stopping = true;
      stopStallWatch();
      void Promise.resolve(botHandle?.stop())
        .then(() => pluginManager.dispose())
        .then(() => host.stop())
        .then(() => fileLog.close())
        .finally(() => {
          crashGuard.dispose();
          process.exit(0);
        });
    };
    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
    if (options.exitWithStdin) {
      // The desktop app holds our stdin; when it exits, however it exits, the pipe
      // closes. Until then it sends control commands there, one JSON per line.
      const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
      let pending = Promise.resolve();
      lines.on("line", (line) => {
        pending = pending.then(async () => {
          const command = parseControlLine(line);
          if (command === undefined) return;
          if ("desktop" in command) {
            latestDesktopExe = command.desktop.executable;
            const level = command.desktop.settings.logLevel;
            fileLog.setLevel(typeof level === "string" ? level : undefined);
            for (const note of applyDesktopMessage(dataDir, command.desktop)) logger.info("%s", note);
            syncBotHarnessDesktopOverlay(botDataDir, command.desktop);
            for (const root of resolveDesktopBundledPluginRoots(command.desktop.executable)) {
              pluginManager.addBundledPluginsDir(root);
              botHandle?.pluginManager.addBundledPluginsDir(root);
            }
          }
          await reloadBoth();
        }).catch((error: unknown) => logger.error("control command failed: %s", error));
      });
      lines.on("close", shutdown);
      process.stdin.on("end", shutdown);
    }
  } catch (error) {
    stopStallWatch();
    await botHandle?.stop().catch(() => undefined);
    crashGuard.dispose();
    await fileLog.close().catch(() => undefined);
    throw error;
  }
}
