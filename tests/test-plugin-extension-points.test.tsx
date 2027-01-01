/**
 * Extension points that let plugins reach host chrome that used to be closed:
 * Settings pages and sections, host menus, key chords, Markdown code
 * block renderers, and the SDK actions that navigate to plugin pages.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { renderResolvedMarkup } from "./support/renderResolvedMarkup";
import { QueryClientProvider } from "@tanstack/react-query";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Context } from "@deepseek-ai/cordis";
import * as qianjiClient from "@qianji/client";
import type { BoundRenderSlotFn, RenderSlotOptions } from "@qianji/client-slots";
import type { PluginInfo } from "@qianji/protocol";
import { coreSettingsPlugin } from "../src/builtin-plugins/core-settings";
import { coreSidebarPlugin } from "../src/builtin-plugins/core-sidebar";
import { CoreSidebarMoreMenu } from "../src/builtin-plugins/core-sidebar/CoreSidebarNav";
import { setSidebarPin } from "../src/builtin-plugins/core-sidebar/sidebarPins";
import { SidebarContextMenus } from "../src/builtin-plugins/core-sidebar/CoreSidebarMenus";
import { PluginMenuItems, visibleMenuItems } from "../src/components/common/PluginMenuItems";
import { Markdown } from "../src/components/Markdown";
import { PluginsSettingsPanel } from "../src/components/PluginsSettingsPanel";
import { registerHostComponentFactories } from "../src/kernel/primitives/hostComponentFactories";
import { registerFrontendServices } from "../src/kernel/services";
import {
  ClientSlotsService,
  clientSlotsRegistry,
  CORE_SLOT_SPECS,
  SlotHost,
  SlotKernelProvider,
  SlotRegistry,
} from "../src/kernel/slots";
import { clientContributions } from "../src/lib/clientContributions";
import { clearClientRenderError, getClientRenderErrors, tagFiberPluginId } from "../src/lib/clientPluginRuntime";
import {
  keyChordFromEvent,
  normalizeKeyChord,
  runPluginCallback,
} from "../src/lib/pluginKeybindings";
import { queryKeys } from "../src/lib/queries";
import { createQueryClient } from "../src/lib/queryClient";
import {
  bindShellNavigation,
  requestOpenHubPage,
  requestOpenSettings,
  resolveSettingsPageId,
} from "../src/lib/shellBridge";
import { generatePluginTypes } from "../scripts/generate-plugin-types.mjs";
import { withQueryClient } from "./support/withQueryClient";

const FILE_CONTEXT = {
  cwd: "/repo",
  sessionFile: null,
  path: "src/a.ts",
  absolutePath: "/repo/src/a.ts",
  line: 3,
};

const activeUiDisposers: Array<() => Promise<void>> = [];
/** Disposers for entries put in the app-wide slot registry, which outlives each harness. */
const globalSlotDisposers: Array<() => void> = [];

async function createCoreUiHarness() {
  const root = new Context();
  const registry = new SlotRegistry();
  registry.defineSlot("shell.modals", CORE_SLOT_SPECS["shell.modals"]);
  registry.defineSlot("shell.sidebar", CORE_SLOT_SPECS["shell.sidebar"]);
  const slotsFiber = await root.plugin(ClientSlotsService, registry);
  await registerFrontendServices(root, { shortcutTarget: null });
  const disposeFactories = registerHostComponentFactories(registry);
  const settingsFiber = await root.plugin(coreSettingsPlugin);
  const sidebarFiber = await root.plugin(coreSidebarPlugin);

  activeUiDisposers.push(async () => {
    disposeFactories();
    await Promise.resolve(sidebarFiber.dispose()).catch(() => undefined);
    await Promise.resolve(settingsFiber.dispose()).catch(() => undefined);
    await Promise.resolve(slotsFiber.dispose()).catch(() => undefined);
    registry.dispose();
  });
  return { root, registry };
}

afterEach(async () => {
  while (activeUiDisposers.length > 0) {
    await activeUiDisposers.pop()?.();
  }
  while (globalSlotDisposers.length > 0) globalSlotDisposers.pop()?.();
  clientContributions.clear();
  for (const id of Object.keys(getClientRenderErrors())) clearClientRenderError(id, false);
});

describe("menu registration", () => {
  it("sorts by order and disposes only the exact entry", () => {
    const item = (id: string, label: string, order?: number) =>
      clientContributions.registerMenuItem({ id, location: "menubar.tools", label, order, onSelect: () => undefined });
    const disposeB = item("b", "B", 20);
    item("a", "A", 10);
    expect(clientContributions.getSnapshot().menuItems.map((entry) => entry.id)).toEqual(["a", "b"]);

    // Re-registering the same id replaces it; the stale disposer must not remove the replacement.
    item("b", "B2");
    disposeB();
    expect(clientContributions.getSnapshot().menuItems.map((entry) => entry.label)).toEqual(["A", "B2"]);
  });

  it("tags menu items with the plugin id and drops them when the plugin fiber disposes", async () => {
    const root = new Context();
    await registerFrontendServices(root, { shortcutTarget: null });
    root.on("internal/plugin", (fiber: object) => tagFiberPluginId(fiber, "ext-plugin"));
    const fiber = await root.plugin({
      name: "ext-plugin",
      inject: ["menuService"],
      apply(ctx: Context) {
        ctx.menuService.register({ id: "ext-file", location: "file.context", label: "Ext", onSelect: () => undefined });
      },
    });
    expect(clientContributions.getSnapshot().menuItems[0]?.pluginId).toBe("ext-plugin");

    await fiber.dispose();
    expect(clientContributions.getSnapshot().menuItems).toEqual([]);
  });
});

describe("menus", () => {
  it("renders items for one location only, honours when/disabled, and contains throwing predicates", () => {
    expect(renderToStaticMarkup(createElement(PluginMenuItems<"file.context">, {
      location: "file.context",
      context: FILE_CONTEXT,
      onClose: () => undefined,
      separatorClassName: "sep",
    }))).toBe("");

    clientContributions.registerMenuItem({
      id: "open-in-tool",
      pluginId: "tool-plugin",
      location: "file.context",
      label: "在工具中打开",
      shortcut: "Ctrl+Alt+T",
      onSelect: () => undefined,
    });
    clientContributions.registerMenuItem({
      id: "only-md",
      location: "file.context",
      label: "仅 Markdown",
      when: (ctx) => ctx.path.endsWith(".md"),
      onSelect: () => undefined,
    });
    clientContributions.registerMenuItem({
      id: "greyed",
      location: "file.context",
      label: "灰色",
      disabled: () => true,
      onSelect: () => undefined,
    });
    clientContributions.registerMenuItem({
      id: "broken-when",
      pluginId: "broken-plugin",
      location: "file.context",
      label: "坏掉的",
      when: () => {
        throw new Error("when exploded");
      },
      onSelect: () => undefined,
    });
    clientContributions.registerMenuItem({ id: "elsewhere", location: "thread.more", label: "别处", onSelect: () => undefined });

    const html = renderToStaticMarkup(createElement(PluginMenuItems<"file.context">, {
      location: "file.context",
      context: FILE_CONTEXT,
      onClose: () => undefined,
      separatorClassName: "sep",
    }));
    expect(html).toContain('<div class="sep" role="separator"></div>');
    expect(html).toContain("在工具中打开");
    expect(html).toContain('<kbd class="qj-plugin-menu-shortcut">Ctrl+Alt+T</kbd>');
    expect(html).toContain('data-qj-contributed-by="tool-plugin"');
    expect(html).not.toContain("data-qj-plugin=");
    expect(html).not.toContain("仅 Markdown");
    expect(html).not.toContain("坏掉的");
    expect(html).not.toContain("别处");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-qj-menu-item="greyed"/);
    expect(getClientRenderErrors()["broken-plugin"]?.failedSlots["menu:broken-when"]).toBe("when exploded");

    const items = clientContributions.getSnapshot().menuItems;
    expect(visibleMenuItems(items, "file.context", { ...FILE_CONTEXT, path: "README.md" }).map((item) => item.id))
      .toContain("only-md");
  });

  it("renders CoreSidebarMenus thread context menu with built-in actions and sidebar.thread plugin items", async () => {
    const { root, registry } = await createCoreUiHarness();
    const session = { file: "/sessions/a.jsonl", sessionId: "a", cwd: "/work/app", name: "修复登录", messageCount: 4 };
    const emptyProjectItems: readonly qianjiClient.ResolvedMenuItem<"sidebar.project">[] = [];
    const emptyThreadItems: readonly qianjiClient.ResolvedMenuItem<"sidebar.thread">[] = [];
    const baseMenuProps = {
      projectMenu: null,
      projectPinned: false,
      projectItems: emptyProjectItems,
      onTogglePinProject: () => undefined,
      onOpenProjectFolder: () => undefined,
      onCreateWorktree: () => undefined,
      onBeginRenameProject: () => undefined,
      onArchiveProject: () => undefined,
      onRemoveProject: () => undefined,
      onCloseProjectMenu: () => undefined,
      threadMenu: { session, top: 120 },
      pinnedFiles: [session.file],
      onBeginRenameSession: () => undefined,
      onTogglePinned: () => undefined,
      onArchiveSession: () => undefined,
      onDeleteSession: () => undefined,
      onCloseThreadMenu: () => undefined,
    };

    const builtinOnly = renderToStaticMarkup(createElement(SidebarContextMenus<"sidebar.project", "sidebar.thread">, {
      ...baseMenuProps,
      threadItems: emptyThreadItems,
    }));
    expect(builtinOnly).toContain("重命名对话");
    expect(builtinOnly).toContain("取消置顶对话");
    expect(builtinOnly).toContain("归档对话");
    expect(builtinOnly).toContain("删除对话");

    const seen: unknown[] = [];
    clientContributions.registerMenuItem({
      id: "export-session",
      location: "sidebar.thread",
      label: "导出会话",
      when: (ctx) => {
        seen.push(ctx);
        return true;
      },
      onSelect: () => undefined,
    });
    clientContributions.registerMenuItem({
      id: "project-only",
      location: "sidebar.project",
      label: "项目项",
      onSelect: () => undefined,
    });
    const threadItems = root.menuService.getItems("sidebar.thread", {
      cwd: "/work/app",
      sessionFile: "/sessions/a.jsonl",
      title: "修复登录",
    });
    const withPlugin = renderToStaticMarkup(createElement(SidebarContextMenus<"sidebar.project", "sidebar.thread">, {
      ...baseMenuProps,
      threadItems,
    }));
    expect(withPlugin).toContain('<div class="sidebar-popover-separator"></div>');
    expect(withPlugin).toContain("导出会话");
    expect(withPlugin).not.toContain("项目项");
    expect(seen).toEqual([{ cwd: "/work/app", sessionFile: "/sessions/a.jsonl", title: "修复登录" }]);

    // Live CoreSidebarSessionRow renders through sidebar.sessionRow slot with title and menu controls.
    const rowHtml = renderToStaticMarkup(
      createElement(
        SlotKernelProvider,
        { registry, ctx: root },
        createElement(SlotHost, {
          slotKey: "sidebar.sessionRow",
          kind: "chain",
          scope: "root",
          props: {
            session,
            active: false,
            running: false,
            approval: false,
            pinned: false,
            onSelect: () => undefined,
            onTogglePinned: () => undefined,
            onArchive: () => undefined,
            onOpenMenu: () => undefined,
            onContextMenu: () => undefined,
          },
        }),
      ),
    );
    expect(rowHtml).toContain("thread-row-shell");
    expect(rowHtml).toContain("修复登录");
    expect(rowHtml).toContain('aria-label="更多会话操作"');
  });

  it("runs plugin callbacks without letting sync throws or rejections escape", async () => {
    expect(() => runPluginCallback("cb-plugin", "menu:sync", () => {
      throw new Error("sync boom");
    })).not.toThrow();
    runPluginCallback("cb-plugin", "menu:async", () => Promise.reject(new Error("async boom")));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const failed = getClientRenderErrors()["cb-plugin"]?.failedSlots;
    expect(failed?.["menu:sync"]).toBe("sync boom");
    expect(failed?.["menu:async"]).toBe("async boom");
  });
});

describe("key chords", () => {
  it("normalizes chord strings and keyboard events to the same canonical form", () => {
    expect(normalizeKeyChord("Cmd+Shift+K")).toBe("ctrl+shift+k");
    expect(normalizeKeyChord(" shift + ctrl + k ")).toBe("ctrl+shift+k");
    expect(normalizeKeyChord("Option+F2")).toBe("alt+f2");
    expect(normalizeKeyChord("Ctrl++")).toBe("ctrl++");
    expect(normalizeKeyChord("Ctrl+Space")).toBe("ctrl+space");
    expect(normalizeKeyChord("Ctrl+Shift")).toBe("");

    expect(keyChordFromEvent({ key: "K", code: "KeyK", ctrlKey: true, metaKey: false, altKey: false, shiftKey: true })).toBe("ctrl+shift+k");
    expect(keyChordFromEvent({ key: "!", code: "Digit1", ctrlKey: false, metaKey: false, altKey: false, shiftKey: true })).toBe("shift+1");
    expect(keyChordFromEvent({ key: "k", code: "KeyK", ctrlKey: false, metaKey: true, altKey: false, shiftKey: false })).toBe("ctrl+k");
    expect(keyChordFromEvent({ key: " ", code: "Space", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })).toBe("ctrl+space");
    expect(keyChordFromEvent({ key: "Shift", code: "ShiftLeft", ctrlKey: false, metaKey: false, altKey: false, shiftKey: true })).toBeNull();
  });

});

describe("settings pages and sections", () => {
  it("adds an 扩展 group to CoreSettingsShell sidebar, opens a plugin page, and isolates plugin section cards", async () => {
    const { root, registry } = await createCoreUiHarness();
    registry.register("settings.pages", {
      id: "sync",
      pluginId: "sync-plugin",
      tier: "user",
      key: "plugin:sync",
      meta: { label: "云同步", subtitle: "跨设备同步会话" },
      component: ({ cwd }) => createElement("div", { className: "sync-body" }, `同步页@${cwd}`),
    });
    registry.register("settings.sections", {
      id: "sync-extra",
      pluginId: "sync-plugin",
      tier: "user",
      component: ({ page }) => (page === "plugin:sync" ? createElement("span", null, `高级同步选项@${page}`) : null),
    });
    registry.register("settings.sections", {
      id: "backup",
      pluginId: "backup-plugin",
      tier: "user",
      component: ({ page }) => (page === "general" ? createElement("p", null, `备份设置@${page}`) : null),
    });

    root.navigationService.openSettings("plugin:sync");
    const syncHtml = renderToStaticMarkup(
      withQueryClient(
        createElement(
          SlotKernelProvider,
          { registry, ctx: root },
          createElement(SlotHost, {
            slotKey: "shell.modals",
            kind: "list",
            scope: "root",
            props: { cwd: "/repo", sessionFile: null },
          }),
        ),
      ),
    );
    expect(syncHtml).toContain('class="settings-nav-group-label">扩展</span>');
    expect(syncHtml).not.toContain('class="plugins-subtabs-bar"');
    expect(syncHtml).toContain("云同步");
    expect(syncHtml).toContain("跨设备同步会话");
    expect(syncHtml).toContain('class="settings-header-sub">跨设备同步会话</p>');
    expect(syncHtml).toContain("同步页@/repo");
    expect(syncHtml).toContain("高级同步选项@plugin:sync");
    expect(syncHtml).toContain('data-qj-plugin="sync-plugin"');
    expect(syncHtml).toContain('data-qj-slot="settings.sections"');
    expect(syncHtml).toMatch(/<button[^>]*class="active"[^>]*data-settings-page="advanced"/);
    expect(syncHtml).toContain('data-active-settings-page="plugin:sync"');

    root.navigationService.openSettings("general");
    const generalHtml = renderToStaticMarkup(
      withQueryClient(
        createElement(
          SlotKernelProvider,
          { registry, ctx: root },
          createElement(SlotHost, {
            slotKey: "shell.modals",
            kind: "list",
            scope: "root",
            props: { cwd: "/repo", sessionFile: null },
          }),
        ),
      ),
    );
    expect(generalHtml).toContain("备份设置@general");
    expect(generalHtml).toContain('data-qj-plugin="backup-plugin"');
    expect(generalHtml).toContain('data-qj-slot="settings.sections"');
  });

  it("searches all pages and links cards to the existing or generated settings page", async () => {
    const { root, registry } = await createCoreUiHarness();
    for (let i = 1; i <= 6; i += 1) {
      const page = {
        id: `ext-page-${i}`,
        pluginId: i === 1 ? "sync-plugin" : `ext-${i}`,
        tier: "user" as const,
        key: `plugin:ext-page-${i}`,
        meta: { label: `扩展设置 ${i}` },
        component: () => createElement("div", null, `页 ${i}`),
      };
      registry.register("settings.pages", page);
      // The plugin card list reads the app-wide registry.
      globalSlotDisposers.push(clientSlotsRegistry.register("settings.pages", page));
    }
    root.navigationService.openSettings("advanced");
    const settingsHtml = renderToStaticMarkup(
      withQueryClient(
        createElement(
          SlotKernelProvider,
          { registry, ctx: root },
          createElement(SlotHost, {
            slotKey: "shell.modals",
            kind: "list",
            scope: "root",
            props: { cwd: "/repo", sessionFile: null },
          }),
        ),
      ),
    );
    for (let i = 1; i <= 6; i += 1) {
      expect(settingsHtml).toContain(`data-settings-destination="plugin:ext-page-${i}"`);
    }
    expect(settingsHtml).toContain('class="settings-nav-filter-input"');
    expect(settingsHtml).toContain('aria-label="搜索设置"');

    const client = createQueryClient();
    const plugins: PluginInfo[] = [
      {
        id: "sync-plugin",
        name: "云同步扩展",
        version: "1.0.0",
        tier: "user",
        status: "active",
        enabled: true,
        overridesBuiltin: false,
        removable: true,
        hasHost: false,
        hasClient: true,
        watch: false,
        configSchema: {
          type: "object",
          properties: { endpoint: { type: "string" } },
        },
      },
      {
        id: "smart-rewind",
        name: "智能检查点回退",
        version: "1.0.0",
        tier: "builtin",
        status: "active",
        enabled: true,
        overridesBuiltin: false,
        removable: false,
        hasHost: true,
        hasClient: true,
        watch: false,
        dir: "/plugins/smart-rewind",
        configSchema: {
          type: "object",
          properties: { protectDraft: { type: "boolean" } },
        },
      },
      {
        id: "observability",
        name: "可观测性诊断",
        version: "0.1.0",
        tier: "builtin",
        status: "active",
        enabled: true,
        overridesBuiltin: false,
        removable: false,
        hasHost: true,
        hasClient: false,
        watch: false,
        dir: "/plugins/observability",
      },
    ];
    client.setQueryData(queryKeys.plugins("/repo"), plugins);
    client.setQueryData(queryKeys.mcpStatus(), []);
    client.setQueryData(queryKeys.skills("/repo"), []);
    const panel = (initialExpandPluginId?: string): string => renderToStaticMarkup(createElement(
      QueryClientProvider,
      { client },
      createElement(PluginsSettingsPanel, { cwd: "/repo", initialExpandPluginId }),
    ));
    // Bundled plugins stay folded until something links to one of them.
    expect(panel()).not.toContain('data-plugin-id="observability"');
    const panelHtml = panel("observability");

    const cardChunk = (id: string): string => {
      const marker = `data-plugin-id="${id}"`;
      const start = panelHtml.indexOf(marker);
      expect(start, `${id} card should render`).toBeGreaterThan(-1);
      const end = panelHtml.indexOf("</article>", start);
      return panelHtml.slice(start, end);
    };
    expect(cardChunk("sync-plugin")).toContain("qj-open-feature");
    expect(cardChunk("sync-plugin")).not.toContain("<span>配置</span>");
    expect(cardChunk("smart-rewind")).toContain("qj-open-feature");
    expect(cardChunk("smart-rewind")).not.toContain("<span>配置</span>");
    // Zero-config bundled plugin does not show an empty JSON 配置 button.
    expect(cardChunk("observability")).not.toContain("<span>配置</span>");
  });

  it("falls back to the general page when the requested plugin page is not registered", async () => {
    const { root, registry } = await createCoreUiHarness();
    root.navigationService.openSettings("plugin:missing");
    const html = await renderResolvedMarkup(
      withQueryClient(
        createElement(
          SlotKernelProvider,
          { registry, ctx: root },
          createElement(SlotHost, {
            slotKey: "shell.modals",
            kind: "list",
            scope: "root",
            props: { cwd: "/repo", sessionFile: null },
          }),
        ),
      ),
    );
    expect(html).toContain('data-settings-nav-group="偏好设置"');
    expect(html).toContain('data-settings-nav-group="扩展"');
    expect(html).not.toContain('data-settings-page="plugin:missing"');
    expect(html).toContain('aria-label="搜索设置"');
    expect(html).toContain("<h2>对话</h2>");
  });

  it("lists sidebar rows by order in one list, with unpinned rows waiting in the 更多 menu", async () => {
    const { root, registry } = await createCoreUiHarness();
    const page = (id: string, label: string): void => {
      registry.register("hub.pages", {
        id,
        pluginId: `ext-${id}`,
        tier: "user",
        key: id,
        meta: { label },
        component: () => null,
      });
    };
    page("p1", "扩展页一");
    page("p2", "扩展页二");
    // A page without a label is opened by its plugin's own command and gets no row.
    registry.register("hub.pages", { id: "p3", pluginId: "ext-p3", tier: "user", key: "p3", component: () => null });
    registry.register("sidebar.nav", {
      id: "own-row",
      pluginId: "ext-own",
      tier: "user",
      order: 50,
      component: () => createElement("button", { type: "button", className: "nav-item" }, "自绘入口"),
    });
    registry.register("sidebar.sections", {
      id: "sidebar-status-card",
      pluginId: "status-plugin",
      tier: "user",
      component: ({ cwd }) => createElement("div", { className: "plugin-sidebar-card" }, `状态:${cwd}`),
    });
    root.workspaceService.selectWorkspace("/repo");
    root.navigationService.openPluginPage("p2");

    const inKernel = (node: ReactNode): string => renderToStaticMarkup(
      withQueryClient(createElement(SlotKernelProvider, { registry, ctx: root }, node)),
    );
    const render = (): string => inKernel(createElement(SlotHost, {
      slotKey: "shell.sidebar",
      kind: "single",
      scope: "root",
      props: { visible: true, width: 260 },
    }));
    const navOf = (html: string): string => /<nav class="sidebar-main-nav"[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? "";
    const inOrder = (html: string, labels: readonly string[]): void => {
      const at = labels.map((label) => html.indexOf(`>${label}<`));
      expect(at.every((index) => index >= 0)).toBe(true);
      expect(at).toEqual([...at].sort((a, b) => a - b));
    };

    const html = render();
    const navHtml = navOf(html);
    inOrder(navHtml, ["自动化", "插件", "自绘入口", "扩展页一", "扩展页二", "更多"]);
    expect(navHtml).not.toContain("p3");
    expect(navHtml).toMatch(/class="nav-item pid-sidebar-plugin-nav-btn active" aria-current="page" data-qj-contributed-by="ext-p2"/);
    // The rail draws no pin buttons; New Session stays in the list column, not on it.
    expect(navHtml).not.toContain("固定");
    expect(navHtml).not.toContain("新会话");

    setSidebarPin("page:scheduled", false);
    setSidebarPin("page:p1", false);
    setSidebarPin("nav:own-row", false);
    const repinned = navOf(render());
    expect(repinned).not.toContain("扩展页一");
    expect(repinned).not.toContain("定时任务");
    expect(repinned).toContain(">扩展页二<");
    // A row the plugin draws itself stays mounted and is only hidden.
    expect(repinned).toMatch(/class="pid-sidebar-row pid-rail-own" hidden=""[\s\S]*?自绘入口/);

    const renderSlot = ((key: "sidebar.nav", props: Record<string, unknown>, options?: RenderSlotOptions) =>
      createElement(SlotHost, {
        slotKey: key,
        kind: "list",
        scope: "root",
        props,
        wrapEntry: options?.wrapEntry,
        hostItems: options?.hostItems,
      })) as unknown as BoundRenderSlotFn;
    const menu = inKernel(createElement(CoreSidebarMoreMenu, {
      ctx: root,
      renderSlot,
      slotProps: { cwd: "/repo", sessionFile: null },
      placement: { top: 0 },
      onClose: () => undefined,
    }));
    inOrder(menu, ["定时任务", "自绘入口", "扩展页一", "扩展页二", "浏览更多插件", "创建你的插件"]);
    // Each entry but the plugin hub is listed once, with a pin that says whether it is on the rail.
    expect(menu).toContain('aria-checked="false" aria-label="固定到图标栏：扩展页一"');
    expect(menu).toContain('aria-checked="true" aria-label="从图标栏移除：扩展页二"');
    expect(menu).toContain('aria-checked="false" aria-label="固定到图标栏：ext-own"');
    expect(menu).not.toContain("扩展插件");
    expect(menu.split(">扩展页二<").length).toBe(2);
    expect(menu).not.toContain("图标栏显示");

    const slotIdx = html.indexOf("pid-sidebar-plugin-slot");
    const footerIdx = html.indexOf("sidebar-footer");
    expect(slotIdx).toBeGreaterThan(-1);
    // The footer sits at the bottom of the rail, after the list column.
    expect(footerIdx).toBeGreaterThan(html.indexOf('class="pid-rail"'));
    expect(slotIdx).toBeGreaterThan(0);
    expect(footerIdx).toBeGreaterThan(slotIdx);
    expect(html).toContain("状态:/repo");
    expect(html).toContain('data-qj-slot="sidebar.sections"');
  });
});

describe("markdown code block renderers", () => {
  it("hands registered fences to the plugin and leaves the rest to the built-in renderers", () => {
    globalSlotDisposers.push(
      clientSlotsRegistry.register("conversation.markdown.codeBlock", {
        id: "chart-fence",
        pluginId: "chart-plugin",
        tier: "user",
        key: ["chart", "plantuml"],
        component: ({ language, code }) => createElement("figure", { className: "plugin-chart" }, `${language}:${code}`),
      }),
    );
    const chart = renderToStaticMarkup(withQueryClient(createElement(Markdown, {
      content: "```chart\nbar 1 2 3\n```",
    })));
    expect(chart).toContain('<figure class="plugin-chart">chart:bar 1 2 3</figure>');
    expect(chart).toContain('data-qj-slot="conversation.markdown.codeBlock"');
    expect(chart).toContain('data-qj-plugin="chart-plugin"');

    // Plugins may replace a built-in diagram renderer.
    const plantUml = renderToStaticMarkup(withQueryClient(createElement(Markdown, {
      content: "```plantuml\n@startuml\nA -> B\n@enduml\n```",
    })));
    expect(plantUml).toContain("plantuml:@startuml");
    expect(plantUml).not.toContain("PlantUML 图形");

    const typescript = renderToStaticMarkup(withQueryClient(createElement(Markdown, {
      content: "```ts\nconst value = 1;\n```",
    })));
    expect(typescript).toContain('class="markdown-code"');
    expect(typescript).not.toContain("plugin-chart");
  });
});

describe("shell navigation bridge", () => {
  it("resolves settings page ids", () => {
    expect(resolveSettingsPageId()).toBe("general");
    expect(resolveSettingsPageId(" appearance ")).toBe("appearance");
    expect(resolveSettingsPageId("sync")).toBe("plugin:sync");
    expect(resolveSettingsPageId("plugin:sync")).toBe("plugin:sync");
  });

  it("routes SDK navigation through the bound shell and reports when nothing is bound", () => {
    expect(qianjiClient.openSettingsPage("sync")).toBe(false);
    expect(requestOpenHubPage("board")).toBe(false);

    const openSettings = vi.fn();
    const openHubPage = vi.fn();
    const unbind = bindShellNavigation({ openSettings, openHubPage });
    expect(qianjiClient.openSettingsPage("sync")).toBe(true);
    expect(qianjiClient.openSettingsPage()).toBe(true);
    expect(openSettings.mock.calls).toEqual([["plugin:sync"], ["general"]]);
    expect(qianjiClient.openPluginPage("plugin:board")).toBe(true);
    expect(qianjiClient.openPluginPage("  ")).toBe(false);
    expect(openHubPage.mock.calls).toEqual([["board"]]);

    // A stale unbind must not detach a newer binding.
    const rebound = vi.fn();
    const unbindNewer = bindShellNavigation({ openSettings: rebound, openHubPage });
    unbind();
    expect(requestOpenSettings("plugins")).toBe(true);
    expect(rebound).toHaveBeenCalledWith("plugins");
    unbindNewer();
    expect(requestOpenSettings("plugins")).toBe(false);
  });
});

describe("offline plugin types", () => {
  it("type-check a plugin that uses every new extension point", () => {
    const tempBase = mkdtempSync(join(tmpdir(), "qj-plugin-ext-types-"));
    const typesDir = join(tempBase, "plugin-types");
    const pluginDir = join(tempBase, "ext-plugin");
    try {
      generatePluginTypes({ targetDir: typesDir });
      mkdirSync(pluginDir, { recursive: true });
      const relTypes = relative(pluginDir, typesDir).replace(/\\/g, "/");
      writeFileSync(join(pluginDir, "tsconfig.json"), JSON.stringify({
        extends: `${relTypes}/tsconfig.plugin.json`,
        compilerOptions: {
          baseUrl: ".",
          paths: {
            "react/jsx-runtime": [`${relTypes}/react/jsx-runtime.d.ts`],
            "react/jsx-dev-runtime": [`${relTypes}/react/jsx-dev-runtime.d.ts`],
            "*": [`${relTypes}/*/index.d.ts`, `${relTypes}/*`],
          },
        },
        include: ["client.tsx"],
      }), "utf8");
      writeFileSync(join(pluginDir, "client.tsx"), `import type { Context } from "@deepseek-ai/cordis";
import { Sparkles } from "lucide-react";
import { openPluginPage, openSettingsPage, openWorkspaceFile, showToast } from "@qianji/client";

export const name = "ext-client";
export const inject = ["slots", "menuService", "shortcutService"];
export function apply(ctx: Context) {
  ctx.slots.register("settings.pages", {
    id: "cloud-sync",
    key: "plugin:cloud-sync",
    meta: { label: "云同步", icon: <Sparkles size={15} /> },
    component: ({ page, closeSettings }) => <button type="button" onClick={closeSettings}>{page}</button>,
  });
  ctx.slots.register("settings.sections", {
    id: "cloud-sync-general",
    component: ({ page }) =>
      page === "general" ? <button type="button" onClick={() => openSettingsPage("cloud-sync")}>打开</button> : null,
  });
  ctx.menuService.register({
    id: "open-file-line",
    location: "file.context",
    label: "跳到该行",
    when: ({ line }) => line !== undefined,
    onSelect: ({ path, line }) => openWorkspaceFile(path, line),
  });
  ctx.menuService.register({
    id: "project-count",
    location: "sidebar.project",
    label: "统计对话",
    onSelect: ({ workspace, sessionFiles }) => showToast(workspace + ":" + sessionFiles.length),
  });
  ctx.menuService.register({
    id: "session-title",
    location: "sidebar.thread",
    label: "复制标题",
    onSelect: ({ title, sessionFile }) => showToast(title + sessionFile),
  });
  ctx.menuService.register({
    id: "tools-board",
    location: "menubar.tools",
    label: "看板",
    shortcut: "Ctrl+Alt+K",
    onSelect: () => { openPluginPage("board"); },
  });
  ctx.shortcutService.register({
    id: "board-key",
    key: "Ctrl+Alt+K",
    run: ({ cwd }) => showToast(String(cwd)),
  });
  ctx.slots.register("conversation.markdown.codeBlock", {
    id: "chart",
    key: "chart",
    component: ({ language, code }) => <pre data-lang={language}>{code}</pre>,
  });
}
`, "utf8");
      const configPath = join(pluginDir, "tsconfig.json");
      const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
      const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, pluginDir);
      const program = ts.createProgram(parsed.fileNames, parsed.options);
      const diagnostics = ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
      expect(diagnostics).toEqual([]);
    } finally {
      rmSync(tempBase, { recursive: true, force: true });
    }
  }, 90_000);
});
