import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { builtinPluginDefinitions, corePlugins } from "../src/agent-plugins.ts";
import { readHarnessConfig } from "../src/harness-config.ts";
import { createHost } from "../src/host.ts";
import { PluginManager } from "../src/plugin-manager.ts";

it("keeps the MCP settings route available and distinguishes a stopped plugin from no connections", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "qj-mcp-status-"));
  const host = createHost({ version: "test", dataDir, plugins: corePlugins() });
  await host.start();
  const manager = new PluginManager(host.ctx, {
    dataDir, version: "0.4.2", hostMode: "agent",
    builtins: () => builtinPluginDefinitions(dataDir, readHarnessConfig(join(dataDir, "harness.json")).config, {
      gateway: { pageOrigins: [], token: "x".repeat(48) },
    }),
  });
  const command = (name: string) => host.ctx.commands.run(name, "", { cwd: dataDir, signal: new AbortController().signal });
  try {
    await manager.sync();
    expect((await command("mcp")).output).toContain("还没有启用的 MCP 服务");
    await manager.setEnabled("mcp", false);
    expect(await command("mcp")).toMatchObject({ handled: true, isError: true, output: expect.stringContaining("设置 → MCP 服务") });
    expect((await command("doctor")).output).toContain("插件未运行");
    await manager.setEnabled("mcp", true);
    expect((await command("mcp")).output).toContain("还没有启用的 MCP 服务");
  } finally {
    await manager.dispose();
    await host.stop();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 });
  }
});
