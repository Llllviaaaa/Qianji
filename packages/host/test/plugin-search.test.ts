import { Context } from "@deepseek-ai/cordis";
import { Commands } from "@qianji/commands";
import type { PluginMarketItem } from "@qianji/protocol";
import { Tools } from "@qianji/tools";
import { describe, expect, it, vi } from "vitest";
import { registerPluginSearchCommand, registerPluginSearchTool } from "../src/plugin-search.ts";

const env = { sessionId: "session", cwd: "/private/project", signal: new AbortController().signal };
const item: PluginMarketItem = {
  id: "spreadsheets", name: "表格转换", description: "把 Excel 转为 Markdown", keywords: ["Excel"],
  capabilities: ["从表格生成 Markdown"], category: "办公", author: "作者", compatibility: "any",
  targets: ["agent"], version: "1.1.0", kind: "market", status: "available",
  sourceId: "other", revision: "abc", sourceUrl: "https://example.org/repo",
  source: { type: "bundle", url: "https://example.org/download", sha256: "sha" },
};

describe("read-only catalog tool and local command", () => {
  it("shares only bounded, grounded results and reads the cache without installing or downloading", async () => {
    const ctx = new Context();
    try {
      await ctx.plugin(Tools);
      await ctx.plugin(Commands);
      const manager = {
        marketCatalog: vi.fn(async () => ({ items: [item], sources: [], activeSourceId: "all" })),
        install: vi.fn(),
      };
      registerPluginSearchTool(ctx, () => manager);
      registerPluginSearchCommand(ctx, () => manager);
      expect(ctx.tools.get("find_plugin")?.readOnly).toBe(true);
      const query = "帮我把 Excel 转成 Markdown";
      const output = await ctx.tools.execute({ name: "find_plugin", id: "call", args: { query } }, env);
      const command = await ctx.commands.run("find-plugin", query, env);
      expect(command.handled).toBe(true);
      expect(output.content).toEqual([{ type: "text", text: command.output }]);
      expect(JSON.parse(command.output ?? "")).toMatchObject({
        matches: [{ id: item.id, version: item.version, sourceId: "other", revision: "abc" }],
      });
      expect(command.output).not.toMatch(/https|sha256|private|download/);
      expect(manager.marketCatalog.mock.calls).toEqual(Array(2).fill([{ workspace: env.cwd, cacheOnly: true }]));
      expect(manager.install).not.toHaveBeenCalled();
    } finally {
      await ctx.fiber.dispose();
    }
  });

  it("does not leak private errors or use a model fallback if the directory is unavailable", async () => {
    const ctx = new Context();
    try {
      await ctx.plugin(Commands);
      registerPluginSearchCommand(ctx, () => ({ marketCatalog: async () => { throw new Error(env.cwd); } }));
      const output = await ctx.commands.run("find-plugin", "", env);
      expect(output.isError).toBe(true);
      expect(output.output).toContain("刷新");
      expect(output.output).not.toContain(env.cwd);
    } finally {
      await ctx.fiber.dispose();
    }
  });
});
