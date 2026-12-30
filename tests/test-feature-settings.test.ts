import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PluginInfo } from "@qianji/protocol";
import { describe, expect, it } from "vitest";
import { searchSettings, type SettingsNavEntry } from "../src/builtin-plugins/core-settings/CoreSettingsNav";
import { contributedSettings, pluginSettings } from "../src/builtin-plugins/core-settings/settingsEntries";
import { describeFeature, featureSearch, featurePageId, features, isCoreFeature } from "../src/builtin-plugins/core-settings/featureCatalog";
import { configProblem, hasPrivateConfig, hasRenderableConfigSchema } from "../src/components/plugins/PluginConfigSchemaForm";
import { serverDraft, validateServer } from "../src/components/plugins/mcpServerDraft";
import { formatShellArgLine, parseShellArgLine } from "../src/components/plugins/pluginHelpers";

function plugin(id: string, extra: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id, name: id, version: "1.0.0", tier: "builtin", status: "active", enabled: true,
    overridesBuiltin: false, removable: false, hasHost: false, hasClient: true, watch: false,
    ...extra,
  };
}

describe("feature discovery", () => {
  it("names a duplicate page and indexes the extension's public fields without creating a second form", () => {
    const extra = plugin("notes", {
      tier: "user", name: "项目笔记", description: "SSH 工作区",
      config: { limit: 12345 }, configSchema: { properties: {
        limit: { type: "integer", title: "提示压缩的估算阈值", default: 54321 },
      } },
    });
    const pages = contributedSettings([{ pluginId: extra.id, keys: ["plugin:notes"], meta: { label: "记忆" } }]);
    const nav = pluginSettings([plugin("memory"), extra], pages);
    expect(nav.map(item => item.heading)).toEqual(["记忆", "记忆 · 项目笔记"]);
    expect(nav[1]?.sourceLabel).toBe("项目笔记");
    expect(searchSettings(nav, "记忆")[0]?.id).toBe("plugin:feature:builtin:memory");
    for (const query of ["项目笔记", "ssh", "压缩阈值"]) {
      expect(searchSettings(nav, query).map(item => item.id)).toEqual(["plugin:notes"]);
    }
    expect(searchSettings(nav, "12345")).toEqual([]);
    expect(searchSettings(nav, "54321")).toEqual([]);
  });

  it("indexes help and field titles, never defaults, saved values or personal folders", () => {
    const info = plugin("extension", {
      tier: "user", dir: "D:/private-example/path", config: { apiKey: "saved-value" },
      configSchema: { properties: {
        apiKey: { type: "string", title: "服务密钥", description: "访问令牌", default: "secret-default" },
      } },
    });
    const entry = describeFeature(info);
    if (!entry) throw new Error("missing feature");
    const { keywords } = featureSearch(info, entry);
    expect(keywords).toContain("服务密钥");
    expect(keywords).toContain("访问令牌");
    expect(keywords).not.toMatch(/saved-value|private-example|secret-default/);
    const nav: SettingsNavEntry[] = [
      { id: "appearance", label: "外观", heading: "外观", subtitle: "", icon: null, wide: false, keywords: "密钥" },
      { id: featurePageId(info), label: "密钥", heading: "密钥", subtitle: "", icon: null, wide: false, keywords },
    ];
    expect(searchSettings(nav, "密钥")[0]?.id).toBe(featurePageId(info));
    expect(searchSettings(nav, "  apikey    令牌 ")).toEqual([nav[1]]);
    expect(searchSettings(nav, "saved-value")).toEqual([]);
    expect(searchSettings(nav, "深色 字号")).toEqual([nav[0]]);
  });

  it("checks nested objects and arrays before offering a plain-text configuration editor", () => {
    const schema = { properties: { profiles: { type: "array", items: { properties: {
      pin: { type: "string", writeOnly: true },
    } } } } };
    expect(hasPrivateConfig(schema, { profiles: [{ pin: "sample" }] })).toBe(true);
    expect(hasPrivateConfig(undefined, { service: { headers: { Authorization: "example" } } })).toBe(true);
    expect(hasPrivateConfig(schema, { profiles: [{ pin: "", nickname: "sample" }] })).toBe(false);
  });

  it("keeps links to skills and MCP stable and never treats an override as a built-in editor", () => {
    expect(featurePageId(plugin("prompt-context"))).toBe("skills");
    expect(featurePageId(plugin("mcp"))).toBe("mcp");
    expect(featurePageId(plugin("mcp", { tier: "user" }))).toBe("plugin:feature:user:mcp");
    expect(isCoreFeature(plugin("memory", { tier: "workspace" }))).toBe(false);
    expect(describeFeature(plugin("thirdparty", { tier: "workspace", status: "untrusted" }))).toBeUndefined();
    expect(describeFeature(plugin("thirdparty", { tier: "workspace", enabled: false }))?.group).toBe("扩展");
    expect(describeFeature(plugin("internal-service"))).toBeUndefined();
    expect(describeFeature(plugin("bot-only", { tier: "user", targets: ["bot"] }))?.group).toBe("分身");
    expect(new Set(features.map(item => item.id)).size).toBe(features.length);
    expect(new Set(features.map(item => item.label)).size).toBe(features.length);
  });

  it("provides usable Chinese fields and consistent defaults for every bundled feature form", () => {
    const bundled = features.filter(item => !isCoreFeature(plugin(item.id)));
    expect(bundled.length).toBeGreaterThanOrEqual(13);
    for (const { id } of bundled) {
      const { qianji } = JSON.parse(readFileSync(join(process.cwd(), "plugins", id, "package.json"), "utf8")) as {
        qianji: { defaultConfig: Record<string, unknown>; configSchema: { properties: Record<string, {
          title: string; default: unknown; enum?: unknown[]; enumNames?: string[];
        }> } };
      };
      const { defaultConfig, configSchema } = qianji;
      expect(hasRenderableConfigSchema(configSchema), id).toBe(true);
      expect(configProblem(configSchema, defaultConfig), id).toBeUndefined();
      for (const [key, property] of Object.entries(configSchema.properties)) {
        expect(property.title, id + "." + key).toMatch(/[\u4e00-\u9fff]/);
        expect(property.default, id + "." + key).toEqual(defaultConfig[key]);
        if (property.enum) expect(property.enumNames, id + "." + key).toHaveLength(property.enum.length);
      }
    }
  });

  it("validates field constraints even when the user edits advanced JSON", () => {
    const schema = { required: ["label"], properties: {
      label: { title: "名称", type: "string", minLength: 1, maxLength: 2 },
      count: { title: "次数", type: "integer", minimum: 1, maximum: 3 },
      exchange: { title: "汇率", type: "number", exclusiveMinimum: 0 },
      theme: { title: "颜色", enum: ["light", "dark"] },
    } };
    expect(configProblem(schema, {})).toContain("请填写");
    expect(configProblem(schema, { label: "" })).toContain("至少");
    expect(configProblem(schema, { label: "  " })).toContain("请填写");
    expect(configProblem(schema, { label: "好", count: 1.5 })).toContain("整数");
    expect(configProblem(schema, { label: "好", count: 4 })).toContain("不能大于");
    expect(configProblem(schema, { label: "好", exchange: "" })).toContain("数字");
    expect(configProblem(schema, { label: "好", exchange: 0 })).toContain("大于");
    expect(configProblem(schema, { label: "好", theme: "unsupported" })).toContain("重新选择");
    expect(configProblem(schema, { label: "好", exchange: 7.046, untouched: [1] })).toBeUndefined();
  });
});

describe("connection form", () => {
  it("round-trips quoted Windows paths and arguments, including empty arguments and embedded quotes", () => {
    const parts = ["D:\\工具 目录\\server.exe", "C:\\test\\", "--arg", "", "a'b", 'a"b', "中文 值"];
    expect(parseShellArgLine(formatShellArgLine(parts))).toEqual(parts);
    expect(parseShellArgLine('"unfinished path')).toEqual([]);
    const draft = serverDraft("stdio", "D:/sample");
    expect(validateServer({ ...draft, target: '"unfinished path' }, [])).toHaveProperty("error");
    expect(validateServer({ ...draft, target: formatShellArgLine(parts) }, [])).toMatchObject({
      server: { command: parts[0], args: parts.slice(1), inheritEnvironment: false, trustedReadOnly: false },
    });
  });

  it("rejects invalid addresses, inline credentials, duplicated header names and line breaks", () => {
    const http = serverDraft("http", "");
    for (const target of ["file:///example", "http://", "https://test:example@demo.invalid/mcp", "bad url"]) {
      expect(validateServer({ ...http, target }, [])).toHaveProperty("field", "target");
    }
    for (const credentials of [
      [{ key: "X-Example", value: "v" }, { key: "x-example", value: "two" }],
      [{ key: "a b", value: "bad key" }], [{ key: "X-Example", value: "v\nother" }], [{ key: "", value: "v" }],
    ]) {
      expect(validateServer({ ...http, target: "https://demo.invalid/", credentials }, [])).toHaveProperty("field", "credentials");
    }
  });

  it("keeps ids unique, preserves existing secrets on unrelated edits and never shows them as typed input", () => {
    const draft = { ...serverDraft("http", ""), target: "https://demo.invalid/mcp", name: "同名服务",
      credentials: [{ key: "X-Sample", value: "stored-placeholder" }] };
    const first = validateServer(draft, []);
    if (!("server" in first)) throw new Error(first.error);
    const existing = first.server;
    expect(validateServer(draft, [existing])).toHaveProperty("server.id", existing.id + "-2");
    const edit = serverDraft("http", "", existing);
    expect(edit.credentials).toEqual([{ key: "X-Sample", value: "", savedKey: "X-Sample" }]);
    expect(validateServer({ ...edit, name: "改名" }, [existing], existing)).toMatchObject({
      server: { id: existing.id, headers: existing.headers },
    });
    expect(validateServer({ ...edit, credentials: [] }, [existing], existing)).toHaveProperty("server.headers", {});
  });
});
