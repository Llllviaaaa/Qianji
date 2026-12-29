/**
 * The Harness Host the browser E2E suite talks to (docs/archive/REFACTOR_V2_P7.md,
 * 3.4): the dual-host plugins `main.ts` loads (Agent on `/rpc`, Bot on `/bot-rpc`),
 * on a temporary data directory, with one extra model `scripted/m`, whose replies
 * the test lines up. Production code has no switch for this; only the suite imports it.
 */
import { ScriptedProvider, useScriptedProvider } from "@qianji/testkit";
import { builtinPluginDefinitions, corePlugins } from "../src/agent-plugins.ts";
import { startBotCompanionHost, type BotCompanionHostHandle } from "../src/bot-host.ts";
import { migrateLegacyBotHarnessData, resolveBotHarnessDataDir } from "../src/bot-migration.ts";
import { resolveDesktopBundledPluginRoots } from "../src/control.ts";
import { readEffectiveHarnessConfig } from "../src/harness-config.ts";
import { createHost, type Host } from "../src/host.ts";
import { PluginManager } from "../src/plugin-manager.ts";
import { isWorkspaceTrusted } from "../src/plugin-store.ts";
import * as pluginsRpc from "../src/plugins-rpc.ts";

export const E2E_MODEL = { provider: "scripted", model: "m" };

export interface E2eHostOptions {
  dataDir: string;
  /** The page's origin, which the RPC gateway admits. */
  pageOrigin: string;
  token: string;
  provider: ScriptedProvider;
  /** Optional separate scripted provider for Bot host (defaults to `provider`). */
  botProvider?: ScriptedProvider;
  /** Listen here; a free port when left out. A restarted Host takes the same one. */
  port?: number;
}

export interface E2eHost {
  readonly host: Host;
  readonly botHost: Host;
  readonly port: number;
  readonly baseUrl: string;
  stop(): Promise<void>;
}

export async function startE2eHost(options: E2eHostOptions): Promise<E2eHost> {
  const { dataDir, provider } = options;
  const botDataDir = resolveBotHarnessDataDir(dataDir);
  migrateLegacyBotHarnessData(dataDir, botDataDir);
  const defaultModel = () => E2E_MODEL;
  let reload: () => Promise<string[]> = async () => [];
  const botHandleRef: { current?: BotCompanionHostHandle } = {};
  const reloadBoth = async (): Promise<string[]> => {
    const [a, b] = await Promise.all([
      reload(),
      botHandleRef.current !== undefined ? botHandleRef.current.reload() : Promise.resolve([]),
    ]);
    return [...a, ...b];
  };
  const managerRef: { current?: PluginManager } = {};
  const host = createHost({
    version: "0.0.0-e2e",
    dataDir,
    plugins: [
      ...corePlugins(),
      [{ name: "e2e-scripted-model", inject: ["llm"], apply: (ctx: never) => useScriptedProvider(ctx, provider) }],
    ],
  });
  await host.start();
  const pluginManager = new PluginManager(host.ctx, {
    dataDir,
    version: "0.0.0-e2e",
    hostMode: "agent",
    onCatalogMutation: async change => botHandleRef.current?.pluginManager.sync(change),
    bundledPluginsDirs: () => resolveDesktopBundledPluginRoots(),
    builtins: (trustedWorkspace) => builtinPluginDefinitions(
      dataDir,
      readEffectiveHarnessConfig(dataDir, trustedWorkspace).config,
      {
        isWorkspaceTrusted: cwd => isWorkspaceTrusted(dataDir, cwd),
        scheduler: { defaultModel },
        gateway: {
          pageOrigins: [options.pageOrigin],
          token: options.token,
          defaultModel,
          manager: () => managerRef.current,
          reload: () => reload(),
          reloadProviders: reloadBoth,
        },
      },
    ),
    onChanged: (payload) => host.ctx.get("rpc")?.broadcast("plugin/changed", payload),
    onTrustChanged: (payload) => host.ctx.get("rpc")?.broadcast("workspace/trustChanged", payload),
  });
  managerRef.current = pluginManager;
  await host.ctx.plugin(pluginsRpc, { manager: pluginManager });
  reload = () => pluginManager.sync({ reason: "reloaded" });
  await pluginManager.sync();

  const botScripted = options.botProvider ?? provider;
  const botHandle = await startBotCompanionHost({
    rootDataDir: dataDir,
    botDataDir,
    version: "0.0.0-e2e",
    token: options.token,
    parentWebServer: host.ctx.webServer,
    defaultModel,
    bundledPluginsDirs: () => resolveDesktopBundledPluginRoots(),
    extraCorePlugins: [
      [{ name: "e2e-scripted-model", inject: ["llm"], apply: (ctx: never) => useScriptedProvider(ctx, botScripted) }],
    ],
    reloadProviders: reloadBoth,
  });
  botHandleRef.current = botHandle;

  const port = await host.ctx.webServer.listen(options.port ?? 0);
  return {
    host,
    botHost: botHandle.host,
    port,
    baseUrl: `http://127.0.0.1:${port}/`,
    async stop() {
      await botHandle.stop();
      await pluginManager.dispose();
      await host.stop();
    },
  };
}
