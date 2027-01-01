import { describe, expect, it } from "vitest";
import type { McpServerStatus, PluginInfo } from "@qianji/protocol";
import { formatShellArgLine, MCP_PRESET_TEMPLATES, parseShellArgLine } from "../src/components/plugins/pluginHelpers";
import { pluginOutcome, reconnectOutcome } from "../src/components/plugins/pluginOutcomes";

describe("plugin and MCP notices", () => {
  it("reports missing services, disabled and client failures separately", () => {
    const plugin = { enabled: true, status: "active" } as PluginInfo;
    expect(pluginOutcome(plugin, "已安装").kind).toBe("success");
    expect(pluginOutcome({ ...plugin, status: "pending", missingInject: ["storage"] }, "已安装"))
      .toMatchObject({ kind: "error", text: expect.stringContaining("storage") });
    expect(pluginOutcome({ ...plugin, status: "disabled" }, "已安装").text).toContain("未启用");
    expect(pluginOutcome({ ...plugin, enabled: false, status: "disabled" }, "已停用「首页快捷指令」。").text)
      .toBe("已停用「首页快捷指令」。");
    expect(pluginOutcome({ ...plugin, clientError: { phase: "load", message: "bad import" } }, "已安装").kind).toBe("error");
  });

  it("does not infer connected from a successful RPC or another server", () => {
    const servers = [{ id: "up", connected: true }, { id: "down", connected: false }] as McpServerStatus[];
    expect(reconnectOutcome(servers, "up").kind).toBe("success");
    expect(reconnectOutcome(servers, "down").kind).toBe("error");
    expect(reconnectOutcome(servers, "missing").kind).toBe("error");
    expect(reconnectOutcome(servers).text).toContain("down");
    expect(reconnectOutcome([]).kind).toBe("error");
  });
});

it("starts new Playwright MCP presets in the background without changing saved commands", () => {
  const preset = MCP_PRESET_TEMPLATES.find(({ id }) => id === "playwright");
  expect(preset?.badge).toContain("后台");
  const original = ["npx", "-y", "@playwright/mcp@latest"];
  expect([preset?.command, ...(preset?.buildArgs("/project") ?? [])]).toEqual([...original, "--headless"]);
  expect(parseShellArgLine(formatShellArgLine(original))).toEqual(original);
});

it("reopens Agent MCP settings without splitting Windows paths or changing arguments", () => {
  const parts = ["D:\\Program Files\\工具.exe", "a b", "John's", '{"a":"x y"}', "", "C:\\end\\"];
  expect(parseShellArgLine(formatShellArgLine(parts))).toEqual(parts);
  expect(parseShellArgLine('"C:\\Program Files\\missing.exe')).toEqual([]);
});
