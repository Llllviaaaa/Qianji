import { expect, it } from "vitest";
import { MCP_PRESET_TEMPLATES, parseShellArgLine } from "../src/components/plugins/pluginHelpers";

it("uses a headless Playwright MCP preset without adding flags to saved commands", () => {
  const preset = MCP_PRESET_TEMPLATES.find(({ id }) => id === "playwright");
  expect(preset?.badge).toContain("后台");
  const original = ["npx", "-y", "@playwright/mcp@latest"];
  expect([preset?.command, ...(preset?.buildArgs("/project") ?? [])]).toEqual([...original, "--headless"]);
  expect(parseShellArgLine(original.join(" "))).toEqual(original);
});
