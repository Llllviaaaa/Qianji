import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RpcHandler } from "@qianji/rpc";
import { afterEach, vi } from "vitest";
import { startBotCompanionHost } from "../src/bot-host.ts";
import { createHost } from "../src/host.ts";
import { WebServer } from "../src/web-server.ts";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  try { for (const close of cleanup.splice(0).reverse()) await close(); }
  finally { vi.restoreAllMocks(); vi.unstubAllGlobals(); }
});

export function deferred<T>() {
  let resolve = (_value: T): void => {};
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

export async function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "qj-bot-features-"));
  const botDataDir = join(dataDir, "bot");
  const version = "0.4.2";
  const parent = createHost({ dataDir, version, plugins: [[WebServer, { pageOrigins: [] }]] });
  cleanup.push(async () => {
    await parent.stop();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 });
  });
  await parent.start();
  const start = () => startBotCompanionHost({
    version, rootDataDir: dataDir, botDataDir, token: "test", parentWebServer: parent.ctx.webServer,
    defaultModel: () => undefined, reloadProviders: async () => [], bundledPluginsDirs: [], bundledSkillsDirs: [],
  });
  let bot = await start();
  cleanup.push(() => bot.stop());
  const restart = async () => {
    await bot.stop();
    bot = await start();
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const handler = (bot.host.ctx.rpc as unknown as { handlers: Map<string, RpcHandler> }).handlers.get(name);
    if (!handler) throw new Error("Missing " + name);
    return await handler(args, { signal: new AbortController().signal, notify: () => {} });
  };
  const invoke = async (name: string, args: Record<string, unknown>) => {
    const ctx = bot.host.ctx;
    const store = ctx.botFeatureRuntime.store;
    const sessionId = (await store.ensureLoaded()).mainSessionId;
    return ctx.tools.execute({ id: "test", name, args }, {
      signal: new AbortController().signal, cwd: store.botWorkspaceDir, sessionId,
    });
  };
  const toggle = (id: string, enabled: boolean) => bot.pluginManager.setScope(id, "bot", enabled);
  return { dataDir, parent, botDataDir, restart, call, invoke, toggle,
    get ctx() { return bot.host.ctx; },
    get manager() { return bot.pluginManager; },
    get store() { return bot.host.ctx.botFeatureRuntime.store; },
  };
}
