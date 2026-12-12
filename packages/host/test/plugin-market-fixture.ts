import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, vi } from "vitest";
import type { PluginChangedNotification, PluginMarketListResult, PluginMutationResult } from "@qianji/protocol";
import { createHost } from "../src/host.ts";
import { PluginManager } from "../src/plugin-manager.ts";
import * as pluginsRpc from "../src/plugins-rpc.ts";
import { RpcGateway } from "../src/rpc.ts";
import { WebServer } from "../src/web-server.ts";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanups.splice(0).reverse()) await close();
});

export async function harness(version = "0.4.0") {
  const dataDir = mkdtempSync(join(tmpdir(), "qj-plugin-market-"));
  cleanups.push(() => rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 }));
  const host = createHost({
    version, dataDir,
    plugins: [[WebServer, { pageOrigins: ["http://tauri.localhost"] }], [RpcGateway, { token: "a".repeat(32) }]],
  });
  await host.start();
  cleanups.push(() => host.stop());
  const changes: PluginChangedNotification[] = [];
  const manager = new PluginManager(host.ctx, {
    dataDir, version, hostMode: "agent", onChanged: (event) => changes.push(event),
  });
  cleanups.push(() => manager.dispose());
  await host.ctx.plugin(pluginsRpc, { manager });
  await manager.sync();
  const handlers = (host.ctx.rpc as unknown as {
    handlers: Map<string, (params: unknown, call: unknown) => unknown>;
  }).handlers;
  async function rpc<T>(method: string, params: unknown = {}): Promise<T> {
    const handler = handlers.get(method);
    if (!handler) throw new Error("Missing " + method);
    return (await handler(params, { signal: new AbortController().signal, notify: () => {} })) as T;
  }
  return {
    dataDir, manager, changes, rpc,
    list: async () => (await rpc<PluginMarketListResult>("plugin.market.list")).items,
    install: (id: string, version = "1.0.0") => rpc<PluginMutationResult>("plugin.market.install", { id, version }),
  };
}
