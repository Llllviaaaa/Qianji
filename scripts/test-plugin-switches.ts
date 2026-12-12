/**
 * Run with Bun against the source plugins, or pass --bundled after preparing
 * Desktop resources. Exercise real Cordis mounts in two disposable data dirs.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { builtinPluginDefinitions, corePlugins } from "../packages/host/src/agent-plugins.ts";
import { startBotCompanionHost } from "../packages/host/src/bot-host.ts";
import { readEffectiveHarnessConfig } from "../packages/host/src/harness-config.ts";
import { createHost, type Host } from "../packages/host/src/host.ts";
import { PluginManager } from "../packages/host/src/plugin-manager.ts";
import * as pluginsRpc from "../packages/host/src/plugins-rpc.ts";

interface Plane { mode: "agent" | "bot"; host: Host; manager: PluginManager }

async function inventory({ manager, host }: Plane, cwd: string) {
  const list = await manager.list();
  const { tools, commands, rpc } = host.ctx;
  return {
    plugins: list.map(item => [item.id, item.status, item.enabled, item.canDisable].join("/")).sort(),
    tools: tools.schemas().map(item => item.name).sort(),
    commands: (await commands.list(cwd)).map(item => item.name).sort(),
    rpc: [...rpc.methods()].sort(),
  };
}

async function check(plane: Plane, peer: Plane, cwd: string) {
  const { mode, manager } = plane;
  const initial = await inventory(plane, cwd);
  const unchanged = await inventory(peer, cwd);
  const list = await manager.list();
  const peerIds = new Set((await peer.manager.list()).map(p => p.id));
  for (const plugin of list) {
    const expected = peerIds.has(plugin.id) ? ["agent", "bot"] : [mode];
    assert.deepEqual([...(plugin.targets ?? [])].sort(), expected, mode + "/" + plugin.id + " targets");
    assert.equal(plugin.scopes?.[mode], plugin.enabled, mode + "/" + plugin.id + " initial scope");
    if (!peerIds.has(plugin.id)) assert.equal(plugin.scopes?.[peer.mode], false, plugin.id + " leaked scope");
  }
  let fixed = 0;
  for (const { id, status, enabled, canDisable } of list) {
    const label = mode + "/" + id;
    assert.equal(status, enabled ? "active" : "disabled", label);
    if (canDisable === false) {
      await assert.rejects(manager.setEnabled(id, false), /cannot be disabled/, label);
      fixed++;
    } else {
      await manager.setEnabled(id, !enabled);
      try {
        const next = await manager.list();
        assert.equal(next.find(item => item.id === id)?.status, enabled ? "disabled" : "active", label);
        for (const item of next) {
          if (id === "swarm" && item.id === "swarm-rpc" && item.status === "pending") continue;
          assert.ok(item.status === "active" || item.status === "disabled", label + " affected " + item.id);
        }
        assert.deepEqual(await inventory(peer, cwd), unchanged, label + " affected " + peer.mode);
      } finally {
        await manager.setEnabled(id, enabled);
      }
    }
    assert.deepEqual(await inventory(plane, cwd), initial, label + " did not restore its registrations");
    assert.deepEqual(await inventory(peer, cwd), unchanged, label + " changed " + peer.mode);
  }
  console.log(mode, list.length - fixed, "switched and restored,", fixed, "protected");
  return list.map(item => item.id);
}

async function run(dataDir: string) {
  const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
  const defaultModel = () => undefined;
  const token = randomUUID();
  const source = resolve("plugins");
  const bundledPluginsDirs = [process.argv.includes("--bundled")
    ? resolve("src-tauri/resources/harness/bundled-plugins") : source];
  const host = createHost({ version, dataDir, plugins: corePlugins(dataDir, { requireToolPolicy: true }) });
  await host.start();
  const manager: PluginManager = new PluginManager(host.ctx, {
    dataDir, version, hostMode: "agent", bundledPluginsDirs,
    builtins: () => builtinPluginDefinitions(dataDir, readEffectiveHarnessConfig(dataDir).config, {
      scheduler: { defaultModel },
      gateway: { pageOrigins: [], token, defaultModel, manager: () => manager, reload: async () => [] },
    }),
  });
  try {
    await host.ctx.plugin(pluginsRpc, { manager });
    await manager.sync();
    const companion = await startBotCompanionHost({
      rootDataDir: dataDir, botDataDir: join(dataDir, "bot"), version, token, parentWebServer: host.ctx.webServer,
      defaultModel, bundledPluginsDirs, reloadProviders: async () => [],
    });
    try {
      const agent: Plane = { mode: "agent", host, manager };
      const bot: Plane = { mode: "bot", host: companion.host, manager: companion.pluginManager };
      const agentIds = new Set(await check(agent, bot, dataDir));
      const botIds = new Set(await check(bot, agent, dataDir));
      for (const dir of readdirSync(source, { withFileTypes: true })) {
        if (!dir.isDirectory()) continue;
        const { qianji } = JSON.parse(readFileSync(join(source, dir.name, "package.json"), "utf8"));
        assert.equal(qianji.id, dir.name);
        assert.equal(agentIds.has(dir.name), qianji.targets.includes("agent"), dir.name + " Agent registration");
        assert.equal(botIds.has(dir.name), qianji.targets.includes("bot"), dir.name + " Bot registration");
      }
    } finally {
      await companion.stop();
    }
  } finally {
    await manager.dispose();
    await host.stop();
  }
}

const dataDir = mkdtempSync(join(tmpdir(), "qianji-switch-test-"));
try {
  await run(dataDir);
} finally {
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
