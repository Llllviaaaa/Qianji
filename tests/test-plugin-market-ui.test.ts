import type { PluginInfo, PluginMarketItem, PluginMarketUpdatePreview } from "@qianji/protocol";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MarketUpdateComparison } from "../src/components/plugins/MarketUpdateComparison";
import { describe, expect, it } from "vitest";
import { favoriteKey, filterMarket, initialMarketView, marketAction, marketGroups, marketTargets, marketVersion, sameListing } from "../src/components/plugins/pluginMarket";
import { originLabel } from "../src/components/plugins/pluginHelpers";

it("shows source, entry, mode, service and direct dependency changes without treating undisclosed paths as absent", () => {
  const preview: PluginMarketUpdatePreview = {
    current: { version: "1.0.1", source: "随附安装包", host: null, client: "client.js", targets: ["agent"], inject: [],
      dependencies: [{ name: "old-tool", kind: "dependencies", range: "^1" }] },
    next: { version: "1.1.0", source: "示例目录", host: "host.js", targets: ["agent", "bot"], inject: ["tools"],
      dependencies: [{ name: "new-tool", kind: "peerDependencies", range: "~2" }] },
    key: "private-approval-key", notes: ["未解包"],
  };
  const html = renderToStaticMarkup(createElement(MarketUpdateComparison, { preview }));
  for (const label of ["随附安装包", "示例目录", "host.js", "client.js", "清单未指定", "待核对", "Agent、Bot",
    "tools", "old-tool", "移除", "new-tool", "新增", "未解包"]) expect(html).toContain(label);
  expect(html).not.toContain(preview.key);
});

const item: PluginMarketItem = {
  id: "text-workshop",
  name: "文本工坊",
  description: "清理空行并格式化 JSON",
  author: "千机",
  sourceUrl: "https://example.com/text-workshop",
  version: "1.0.0",
  category: "文本工具",
  keywords: ["排序", "去重"],
  capabilities: ["在工作台逐行处理"],
  compatibility: "千机 0.4.0 及以上",
  targets: ["agent"],
  kind: "market",
  status: "available",
};

const installed: PluginInfo = {
  id: item.id,
  name: item.name,
  version: item.version,
  tier: "user",
  enabled: true,
  status: "active",
  overridesBuiltin: false,
  removable: true,
  hasHost: false,
  hasClient: true,
  watch: false,
  origin: { channel: "market", spec: item.id, installedAt: "2026-12-12T00:00:00Z" },
};

describe("offline plugin catalog UI", () => {
  it("combines Chinese words, category, publisher, capabilities and full-width keywords", () => {
    expect(filterMarket([item], "文本工具", " 千机 逐行 去重 ＪＳＯＮ  ")).toEqual([item]);
    expect(filterMarket([item], "系统工具", "去重")).toEqual([]);
    expect(filterMarket([item], "", "workshop BOT")).toEqual([]);
    expect(filterMarket([item], "", "workshop Agent")).toEqual([item]);
    expect(marketTargets({ ...item, targets: ["bot", "agent"] })).toBe("Agent 与 Bot");
    expect(marketTargets(item)).toBe("仅 Agent");
  });

  it("offers install, enable, manage and an explicit version transition without losing provenance", () => {
    const present = { ...item, status: "installed" } as const;
    const update = { ...item, status: "update", installedVersion: "0.8.0" } as const;
    expect(marketAction(item)).toBe("install");
    expect(marketAction(present, installed)).toBe("manage");
    expect(marketAction(present, { ...installed, enabled: false, status: "disabled" })).toBe("enable");
    expect(marketAction(update, installed)).toBe("update");
    expect(marketVersion(update)).toBe("v0.8.0 → v1.0.0");
    expect(originLabel(installed)).toBe("插件市场");
  });

  it("does not offer a destructive action for a conflict, untrusted workspace or stale inventory", () => {
    const present = { ...item, status: "installed" } as const;
    expect(marketAction({ ...item, status: "blocked" }, installed)).toBe("blocked");
    expect(marketAction(item, installed)).toBe("blocked");
    expect(marketAction(present)).toBe("blocked");
    expect(marketAction(present, { ...installed, tier: "workspace" })).toBe("blocked");
    expect(marketAction(present, { ...installed, status: "untrusted" })).toBe("blocked");
    expect(marketAction(present, { ...installed, origin: undefined })).toBe("blocked");
    expect(marketAction(present, {
      ...installed, origin: { channel: "market", spec: "other-id", installedAt: "" },
    })).toBe("blocked");
  });

  it("built-ins are managed through the existing switch, never a second installation", () => {
    const builtin = { ...item, kind: "builtin", status: "builtin" } as const;
    const off = { ...installed, tier: "builtin", status: "disabled", enabled: false } as const;
    expect(marketAction(builtin, off)).toBe("enable");
    expect(marketAction(builtin, { ...off, canDisable: false })).toBe("manage");
    expect(marketAction(builtin, installed)).toBe("blocked");
  });
});

describe("online marketplace views", () => {
  const theme: PluginMarketItem = {
    ...item, id: "theme-test", kind: "theme", sourceId: "official", name: "浅色主题",
    revision: "first", publishedAt: "2026-12-10", downloadCount: 1,
  };

  it("keeps the featured groups distinct and sorts by real dates or downloads", () => {
    const newer = { ...item, publishedAt: "2026-12-11" };
    const items = [theme, newer];
    const featured = marketGroups(items, initialMarketView);
    expect(featured.map(group => group.items)).toEqual([[newer], [theme]]);
    expect(marketGroups(items, { ...initialMarketView, sort: "latest" })[0].items).toEqual([newer, theme]);
    expect(marketGroups(items, { ...initialMarketView, sort: "popular" })[0].items).toEqual([theme, newer]);
    expect(items[0]).toBe(theme);
  });

  it("binds the review to the displayed source, version and revision", () => {
    expect(marketAction(theme)).toBe("install");
    const next = { ...theme, status: "update" } as const;
    const matching = { ...installed, id: theme.id, origin: {
      channel: "market", spec: theme.id, sourceId: theme.sourceId, installedAt: "", kind: "theme",
    } } as const;
    expect(marketAction(next, matching)).toBe("update");
    expect(marketAction({ ...next, sourceId: "other" }, matching)).toBe("blocked");
    for (const patch of [{ revision: "second" }, { version: "2.0.0" }, { sourceId: "other" }]) {
      expect(sameListing(theme, { ...theme, ...patch })).toBe(false);
    }
  });

  it("shares favorites only between an official package and its bundled counterpart", () => {
    expect(favoriteKey(item)).toBe(favoriteKey({ ...item, sourceId: "official" }));
    expect(favoriteKey(item)).not.toBe(favoriteKey({ ...item, sourceId: "other" }));
    expect(favoriteKey(theme)).not.toBe(favoriteKey({ ...theme, sourceId: "other" }));
  });
});
