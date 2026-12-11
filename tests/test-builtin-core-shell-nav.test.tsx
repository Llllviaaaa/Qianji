import { act, createElement, type MouseEvent as ReactMouseEvent } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { Context } from "@deepseek-ai/cordis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CORE_HOME_PLUGIN_ID,
  coreHomePlugin,
} from "../src/builtin-plugins/core-home";
import {
  CORE_HUBS_PLUGIN_ID,
  coreHubsPlugin,
} from "../src/builtin-plugins/core-hubs";
import {
  CORE_SHELL_PLUGIN_ID,
  coreShellPlugin,
} from "../src/builtin-plugins/core-shell";
import { clampPopoverTop, computeMenuPlacement, CORE_SIDEBAR_PLUGIN_ID, coreSidebarPlugin, openSidebarProjectMenu, openSidebarSessionMenu, resolvePopoverContainer, type SidebarMenuPlacement } from "../src/builtin-plugins/core-sidebar";
import { SidebarContextMenus } from "../src/builtin-plugins/core-sidebar/CoreSidebarMenus";
import { CoreSidebarProjectSection } from "../src/builtin-plugins/core-sidebar/CoreSidebarProjectSection";
import { CoreSidebarSessionRow } from "../src/builtin-plugins/core-sidebar/CoreSidebarSessionRow";
import { registerStubHostViews } from "./helpers/stubHostViews";
import {
  registerFrontendServices,
  type HostStatus,
  type RpcTransport,
} from "../src/kernel/services";
import {
  AbdicationTracker,
  ClientSlotsService,
  SlotKernelErrorBoundary,
  SlotRegistry,
  SlotRoot,
} from "../src/kernel/slots";
import { SlotStoreRegistry } from "../src/kernel/store";
import { clientContributions } from "../src/lib/clientContributions";
import { useAppStore } from "../src/store";
import { useWorkbenchLayoutStore } from "../src/store/workbenchLayoutStore";
import { useWorkbenchStore } from "../src/store/workbenchStore";
import type { SessionInfo } from "../src/types";

function createMockRpcTransport() {
  let status: HostStatus = "connected";
  const statusListeners = new Set<(next: HostStatus) => void>();
  const notifListeners = new Map<string, Set<(params: unknown) => void>>();
  const callSpy = vi.fn(async (method: string) => {
    if (method === "schedule.list") return { tasks: [] };
    if (method === "schedule.runs") return { runs: [] };
    if (method === "plugin.list") return { plugins: [] };
    return {};
  });

  const transport: RpcTransport = {
    call<T>(method: string) {
      return callSpy(method) as Promise<T>;
    },
    onNotification(method: string, listener: (params: unknown) => void) {
      const set = notifListeners.get(method) ?? new Set<(params: unknown) => void>();
      notifListeners.set(method, set);
      set.add(listener);
      return () => {
        set.delete(listener);
      };
    },
    onHostStatus(listener: (next: HostStatus) => void) {
      statusListeners.add(listener);
      listener(status);
      return () => {
        statusListeners.delete(listener);
      };
    },
    reconnectNow() {
      // No-op in unit tests.
    },
  };

  return {
    transport,
    callSpy,
    setStatus(next: HostStatus) {
      status = next;
      for (const listener of [...statusListeners]) listener(next);
    },
  };
}

function makeKeyEvent(init: {
  key: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}): KeyboardEvent {
  const event = new Event("keydown", { cancelable: true }) as KeyboardEvent;
  const target = { closest: () => null };
  Object.defineProperty(event, "target", { value: target, configurable: true });
  Object.assign(event, {
    key: init.key,
    code: "",
    ctrlKey: init.ctrlKey ?? false,
    metaKey: false,
    altKey: init.altKey ?? false,
    shiftKey: init.shiftKey ?? false,
    isComposing: false,
  });
  return event;
}

function resetStores(): void {
  useAppStore.setState({
    runtimeId: null,
    runtimes: {},
    connection: "disconnected",
    hostStatus: "connected",
    cwd: "",
    sessionFile: null,
    sessionId: null,
    sessionName: null,
    messages: [],
    isStreaming: false,
    isCompacting: false,
    isSwitchingModel: false,
    retryStatus: null,
    stats: null,
    model: null,
    thinkingLevel: "off",
    availableModels: [],
    availableThinkingLevels: [],
    commands: [],
    sessions: [],
    sessionTree: [],
    sessionTreeLeafId: null,
    sessionTreeLoading: false,
    sessionTreeError: null,
    lastError: null,
    git: null,
    settings: null,
    toasts: [],
    notifications: [],
    extensionRequest: null,
    extensionWidgets: {},
    composerPrefill: null,
    managedFollowUpQueue: [],
    steeringQueue: [],
    followUpQueue: [],
  });
  useWorkbenchStore.setState({
    rightOpen: false,
    rightMaximized: false,
    bottomOpen: false,
    activeBottomTab: "terminal",
    activeTab: "files",
    openFiles: [],
    activeFilePath: null,
    activeFileCwd: null,
  });
  useWorkbenchLayoutStore.setState({
    inspectorOpen: false,
    openPanes: [],
    layoutTree: null,
    maximizedPaneId: null,
    fileDrawerOpen: false,
  });
}

async function mountCoreShellNavStack() {
  const root = new Context();
  const abdication = new AbdicationTracker({
    getCycle: () => ({ etag: "test-etag", configKey: "{}", reloadEpoch: 0 }),
    recordError: () => undefined,
    getLockout: () => ({ locked: false }),
    subscribeErrors: () => () => undefined,
  });
  const registry = new SlotRegistry({
    abdication,
    stores: new SlotStoreRegistry(),
  });
  const rpc = createMockRpcTransport();

  await root.plugin(ClientSlotsService, registry);
  await registerFrontendServices(root, {
    shortcutTarget: null,
    rpcTransport: rpc.transport,
    onSwitchSession: () => undefined,
  });

  registerStubHostViews(registry);
  const shellFiber = root.plugin(coreShellPlugin);
  const sidebarFiber = root.plugin(coreSidebarPlugin);
  const homeFiber = root.plugin(coreHomePlugin);
  const hubsFiber = root.plugin(coreHubsPlugin);
  await Promise.all([shellFiber, sidebarFiber, homeFiber, hubsFiber]);

  const renderApp = (props?: Record<string, unknown>) =>
    renderToStaticMarkup(createElement(SlotRoot, { registry, ctx: root, props }));

  return {
    root,
    registry,
    abdication,
    rpc,
    fibers: { shellFiber, sidebarFiber, homeFiber, hubsFiber },
    renderApp,
    async dispose() {
      await Promise.all([
        hubsFiber.dispose(),
        homeFiber.dispose(),
        sidebarFiber.dispose(),
        shellFiber.dispose(),
      ]);
      registry.dispose();
    },
  };
}

describe("ADR 0023 Wave 2B built-in core-shell / core-sidebar / core-home / core-hubs", () => {
  const cleanups: Array<() => Promise<void> | void> = [];
  const prevWindow = globalThis.window;

  beforeEach(() => {
    const storage = new Map<string, string>();
    const pendingTimers: ReturnType<typeof setTimeout>[] = [];
    const mockWindow = {
      innerWidth: 1440,
      setTimeout: (fn: () => void, ms?: number) => {
        const timer = globalThis.setTimeout(fn, ms);
        pendingTimers.push(timer);
        return timer as unknown as number;
      },
      clearTimeout: (id: number) => {
        globalThis.clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
      },
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storage.set(key, value);
        },
        removeItem: (key: string) => {
          storage.delete(key);
        },
      },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => true,
    };
    (globalThis as Record<string, unknown>).window = mockWindow;
    cleanups.push(() => {
      for (const timer of pendingTimers) globalThis.clearTimeout(timer);
    });
    resetStores();
  });

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn !== undefined) await fn();
    }
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      globalThis.window = prevWindow;
    }
    resetStores();
  });

  it("mounts all 4 core plugins onto a real Cordis root and renders full desktop shell, sidebar, and home", async () => {
    const stack = await mountCoreShellNavStack();
    cleanups.push(() => stack.dispose());

    expect(CORE_SHELL_PLUGIN_ID).toBe("core-shell");
    expect(CORE_SIDEBAR_PLUGIN_ID).toBe("core-sidebar");
    expect(CORE_HOME_PLUGIN_ID).toBe("core-home");
    expect(CORE_HUBS_PLUGIN_ID).toBe("core-hubs");

    const html = stack.renderApp();
    // Shell chrome & structural classes
    expect(html).toContain('class="app-shell codex-shot"');
    expect(html).toContain('class="window-menubar"');
    expect(html).toContain('class="workspace-shell"');
    expect(html).toContain('class="sidebar-resizer"');
    expect(html).toContain('class="work-surface"');
    expect(html).toContain('class="work-body"');
    expect(html).toContain('class="main-stage"');
    expect(html).toContain('class="client-plugin-overlay-slot"');
    expect(html).toContain("pointer-events:none");
    expect(html).toContain('class="toast-stack"');

    // Sidebar chrome
    expect(html).toContain('class="sidebar codex-sidebar"');
    expect(html).toContain('data-slot="sidebar"');
    expect(html).toContain("千机");
    expect(html).toContain("新会话");
    expect(html).toContain("定时任务");
    expect(html).toContain("扩展插件");
    expect(html).toContain("设置");

    // Home view default
    expect(html).toContain("new-task-screen");
    expect(html).toContain("接下来聊些什么？");
    expect(html).toContain("dsh-claude-home-composer-wrap");

    // Workspace-specific headline when cwd is selected
    stack.root.workspaceService.selectWorkspace("/projects/alpha-repo");
    const withWorkspaceHtml = stack.renderApp();
    expect(withWorkspaceHtml).toContain("接下来在 alpha-repo 做什么？");

    // Inspect declared core slot tree
    const slotKeys = new Set(stack.registry.inspectAllSlots().map((item) => item.slotKey));
    for (const expectedSlot of [
      "root",
      "shell.menubar",
      "shell.sidebar",
      "shell.topbar",
      "shell.stage",
      "shell.workbench.right",
      "shell.workbench.bottom",
      "shell.statusbar",
      "shell.overlays",
      "shell.modals",
      "sidebar.header",
      "sidebar.nav",
      "sidebar.threads",
      "sidebar.sessionRow",
      "sidebar.sections",
      "sidebar.footer",
      "home.hero",
      "home.quickActions",
      "home.sections",
      "hub.pages",
      "workbench.topbarControls",
    ]) {
      expect(slotKeys.has(expectedSlot)).toBe(true);
    }
  });

  it("renders sidebar threads, plugin nav overflow, leftSidebar sections, and home quickActions/composer.main", async () => {
    const stack = await mountCoreShellNavStack();
    cleanups.push(() => stack.dispose());

    const sampleSessions: SessionInfo[] = [
      {
        file: "harness:s1",
        sessionId: "s1",
        cwd: "/work/qianji",
        name: "重构前端微内核",
        firstMessage: "重构前端微内核",
        messageCount: 4,
        updatedAt: Date.now(),
      },
      {
        file: "harness:s2",
        sessionId: "s2",
        cwd: "/work/docs",
        name: "撰写 ADR 0023",
        firstMessage: "撰写 ADR 0023",
        messageCount: 2,
        updatedAt: Date.now() - 60_000,
      },
    ];
    useAppStore.setState({ sessions: sampleSessions, cwd: "/work/qianji" });

    // Register 4 legacy plugin pages to verify SidebarPluginNavItems overflow collapse ("更多扩展 (2)")
    const disposePages = [1, 2, 3, 4].map((num) =>
      clientContributions.registerPage({
        id: `ext-page-${num}`,
        pluginId: `ext-${num}`,
        label: `扩展页 ${num}`,
        render: () => createElement("div", null, `Legacy Page ${num}`),
      }),
    );
    const disposeLegacySidebar = clientContributions.registerLeftSidebar({
      id: "legacy-sidebar-widget",
      pluginId: "demo-plugin",
      render: () => createElement("div", null, "Legacy Sidebar Widget"),
    });
    const disposeLegacyQuick = clientContributions.registerHomeQuickAction({
      id: "legacy-quick-starter",
      pluginId: "demo-plugin",
      label: "运行巡检脚本",
      prompt: "/audit",
    });
    cleanups.push(() => {
      for (const off of disposePages) off();
      disposeLegacySidebar();
      disposeLegacyQuick();
    });

    // Register typed slots onto sidebar.sections, home.quickActions, home.sections, composer.main
    const offTypedSection = stack.registry.register("sidebar.sections", {
      id: "typed-sidebar-sec",
      pluginId: "typed-ext",
      tier: "user",
      component: () => createElement("div", null, "Typed Sidebar Section"),
    });
    const offTypedQuick = stack.registry.register("home.quickActions", {
      id: "typed-quick-action",
      pluginId: "typed-ext",
      tier: "user",
      component: () => createElement("button", { type: "button" }, "Typed Quick Starter"),
    });
    const offTypedHomeSec = stack.registry.register("home.sections", {
      id: "typed-home-sec",
      pluginId: "typed-ext",
      tier: "user",
      component: () => createElement("section", null, "Typed Home Extra Section"),
    });
    const offComposer = stack.registry.register("composer.main", {
      id: "test-composer-main",
      pluginId: "core-composer",
      tier: "builtin",
      select: () => true,
      component: ({ variant }) => createElement("div", { "data-testid": "composer-outlet" }, `composer:${String(variant)}`),
    });
    cleanups.push(() => {
      offTypedSection();
      offTypedQuick();
      offTypedHomeSec();
      offComposer();
    });

    const html = stack.renderApp();
    expect(html).toContain("重构前端微内核");
    expect(html).toContain("撰写 ADR 0023");
    expect(html).toContain("扩展页 1");
    expect(html).toContain("扩展页 2");
    expect(html).toContain("更多扩展 (2)");
    expect(html).toContain('data-slot="sidebar-plugins"');
    expect(html).toContain("Typed Sidebar Section");
    expect(html).toContain("Legacy Sidebar Widget");
    expect(html).toContain("dsh-home-starters");
    expect(html).toContain("运行巡检脚本");
    expect(html).toContain("Typed Quick Starter");
    expect(html).toContain("Typed Home Extra Section");
    expect(html).toContain("composer:task-start");
  });

  it("routes hub views (scheduled, plugins, keyed hub.pages, legacy plugin pages) and active thread topbar/statusbar/overlays", async () => {
    const stack = await mountCoreShellNavStack();
    cleanups.push(() => stack.dispose());

    // Scheduled hub
    stack.root.navigationService.setHubView("scheduled");
    const scheduledHtml = stack.renderApp();
    expect(scheduledHtml).toContain('data-host-view="host.hub.scheduled"');
    expect(scheduledHtml).not.toContain("new-task-screen");

    // Plugins hub
    stack.root.navigationService.setHubView("plugins");
    const pluginsHtml = stack.renderApp();
    expect(pluginsHtml).toContain('data-host-view="host.hub.plugins"');

    // Keyed hub.pages plugin page
    const offCustomHub = stack.registry.register("hub.pages", {
      id: "custom-analytics-page",
      pluginId: "analytics-plugin",
      tier: "user",
      key: "analytics",
      meta: { label: "数据分析页" },
      component: ({ pageId }) => createElement("article", null, `Analytics Hub:${pageId}`),
    });
    cleanups.push(offCustomHub);

    stack.root.navigationService.openPluginPage("analytics");
    const keyedPageHtml = stack.renderApp();
    expect(keyedPageHtml).toContain('class="pid-plugin-page-stage"');
    expect(keyedPageHtml).toContain("Analytics Hub:analytics");
    // A `hub.pages` entry that names itself is listed in the sidebar.
    expect(keyedPageHtml).toContain('<span class="pid-sidebar-plugin-nav-label">数据分析页</span>');

    // Legacy contributions.pages resolution
    const offLegacyPage = clientContributions.registerPage({
      id: "legacy-notes",
      pluginId: "notes-plugin",
      label: "笔记",
      render: ({ cwd }) => createElement("section", null, `Legacy Notes Page (${cwd})`),
    });
    cleanups.push(offLegacyPage);

    useAppStore.setState({ cwd: "/repo/notes" });
    stack.root.navigationService.openPluginPage("legacy-notes");
    const legacyPageHtml = stack.renderApp();
    expect(legacyPageHtml).toContain("Legacy Notes Page (/repo/notes)");

    // Active session view + topbar + workbench.topbarControls + statusbar + overlays + modals + host banner + toast
    const offStatus = stack.registry.register("shell.statusbar", {
      id: "test-status",
      pluginId: "status-ext",
      tier: "user",
      component: () => createElement("span", null, "Status: Healthy"),
    });
    const offOverlay = stack.registry.register("shell.overlays", {
      id: "test-overlay",
      pluginId: "pet-ext",
      tier: "user",
      component: () => createElement("div", { style: { pointerEvents: "auto" } }, "Floating Pet"),
    });
    const offModal = stack.registry.register("shell.modals", {
      id: "test-modal",
      pluginId: "modal-ext",
      tier: "user",
      component: () => createElement("div", { role: "dialog" }, "Test Modal Content"),
    });
    const offTopbarCtrl = stack.registry.register("workbench.topbarControls", {
      id: "test-wb-toggle",
      pluginId: "core-workbench",
      tier: "builtin",
      component: () => createElement("button", { type: "button" }, "Toggle Files"),
    });
    cleanups.push(() => {
      offStatus();
      offOverlay();
      offModal();
      offTopbarCtrl();
    });

    useAppStore.setState({
      connection: "running",
      cwd: "/repo/notes",
      sessionFile: "harness:s99",
      sessionId: "s99",
      sessionName: "Fix Bug #42",
    });
    stack.root.navigationService.navigate(
      { kind: "session", cwd: "/repo/notes", file: "harness:s99" },
      { syncStore: false },
    );
    stack.root.navigationService.showToast("已同步工作区", "info");
    stack.rpc.setStatus("failed");

    const sessionHtml = stack.renderApp();
    expect(sessionHtml).toContain("Fix Bug #42");
    expect(sessionHtml).toContain("Toggle Files");
    expect(sessionHtml).toContain('class="qj-workspace-statusbar"');
    expect(sessionHtml).toContain("Status: Healthy");
    expect(sessionHtml).toContain("Floating Pet");
    expect(sessionHtml).toContain("Test Modal Content");
    expect(sessionHtml).toContain("已同步工作区");
    expect(sessionHtml).toContain("Harness 多次崩溃，已停止自动重启");
    expect(sessionHtml).not.toContain("new-task-screen");
  });

  it("allows higher-priority plugins to replace shell.sidebar and home.hero, and restores builtins on dispose", async () => {
    const stack = await mountCoreShellNavStack();
    cleanups.push(() => stack.dispose());

    // Replace shell.sidebar with a user-tier plugin
    const customSidebarFiber = stack.root.plugin({
      name: "custom-sidebar-plugin",
      inject: ["slots"],
      apply(ctx: Context) {
        ctx.slots.register("shell.sidebar", {
          id: "custom-sidebar-entry",
          pluginId: "custom-sidebar-plugin",
          tier: "user",
          priority: 10,
          component: () => createElement("aside", { "data-custom": "sidebar" }, "Custom Pro Sidebar"),
        });
      },
    });
    await customSidebarFiber;

    const overriddenSidebarHtml = stack.renderApp();
    expect(overriddenSidebarHtml).toContain("Custom Pro Sidebar");
    expect(overriddenSidebarHtml).not.toContain('data-core-plugin="core-sidebar"');

    // Disposing the override restores core-sidebar
    await customSidebarFiber.dispose();
    const restoredSidebarHtml = stack.renderApp();
    expect(restoredSidebarHtml).toContain('data-core-plugin="core-sidebar"');
    expect(restoredSidebarHtml).not.toContain("Custom Pro Sidebar");

    // Replace home.hero with a higher-priority plugin
    const customHeroFiber = stack.root.plugin({
      name: "custom-hero-plugin",
      inject: ["slots"],
      apply(ctx: Context) {
        ctx.slots.register("home.hero", {
          id: "custom-hero-entry",
          pluginId: "custom-hero-plugin",
          tier: "user",
          priority: 20,
          component: () => createElement("h1", { className: "custom-hero" }, "Welcome Custom Hero"),
        });
      },
    });
    await customHeroFiber;

    const overriddenHeroHtml = stack.renderApp();
    expect(overriddenHeroHtml).toContain("Welcome Custom Hero");
    expect(overriddenHeroHtml).not.toContain("接下来聊些什么？");

    await customHeroFiber.dispose();
    const restoredHeroHtml = stack.renderApp();
    expect(restoredHeroHtml).toContain("接下来聊些什么？");
    expect(restoredHeroHtml).not.toContain("Welcome Custom Hero");
  });

  it("abdicates crashing shell.sidebar, home.hero, and shell.stage overrides back to builtin core plugins", async () => {
    const stack = await mountCoreShellNavStack();
    cleanups.push(() => stack.dispose());

    // 1. Crashing user override on shell.sidebar
    const offBadSidebar = stack.registry.register("shell.sidebar", {
      id: "broken-sidebar-entry",
      pluginId: "broken-sidebar-plugin",
      tier: "user",
      priority: 50,
      component: () => {
        throw new Error("sidebar boom");
      },
    });
    cleanups.push(offBadSidebar);

    expect(stack.registry.inspectSlot("shell.sidebar").winner?.pluginId).toBe("broken-sidebar-plugin");

    // Trigger SlotKernelErrorBoundary crash capture as React does on render error
    const sidebarBoundary = new SlotKernelErrorBoundary({
      pluginId: "broken-sidebar-plugin",
      entryId: "broken-sidebar-entry",
      slotKey: "shell.sidebar",
      hasFallbackCandidate: true,
      onCrash: (error) => {
        stack.abdication.abdicate({
          slotKey: "shell.sidebar",
          entryId: "broken-sidebar-entry",
          pluginId: "broken-sidebar-plugin",
          error,
          fallbackEntryId: `${CORE_SIDEBAR_PLUGIN_ID}:sidebar`,
          fallbackPluginId: CORE_SIDEBAR_PLUGIN_ID,
        });
      },
      children: null,
    });
    const sidebarCrash = new Error("sidebar boom");
    sidebarBoundary.state = SlotKernelErrorBoundary.getDerivedStateFromError(sidebarCrash);
    sidebarBoundary.componentDidCatch(sidebarCrash, { componentStack: "" });

    expect(stack.abdication.isAbdicated("shell.sidebar", "broken-sidebar-entry", "broken-sidebar-plugin")).toBe(true);
    const afterSidebarAbdicateHtml = stack.renderApp();
    expect(afterSidebarAbdicateHtml).toContain('data-core-plugin="core-sidebar"');
    expect(afterSidebarAbdicateHtml).toContain("千机");
    // Core shell's onAbdicate toast notifies user non-blockingly
    expect(
      stack.root.navigationService.getSnapshot().toasts.some((toast) =>
        toast.message.includes("broken-sidebar-plugin") && toast.message.includes("shell.sidebar"),
      ),
    ).toBe(true);

    // 2. Crashing user override on home.hero
    const offBadHero = stack.registry.register("home.hero", {
      id: "broken-hero-entry",
      pluginId: "broken-hero-plugin",
      tier: "user",
      priority: 50,
      component: () => {
        throw new Error("hero boom");
      },
    });
    cleanups.push(offBadHero);

    const heroBoundary = new SlotKernelErrorBoundary({
      pluginId: "broken-hero-plugin",
      entryId: "broken-hero-entry",
      slotKey: "home.hero",
      hasFallbackCandidate: true,
      onCrash: (error) => {
        stack.abdication.abdicate({
          slotKey: "home.hero",
          entryId: "broken-hero-entry",
          pluginId: "broken-hero-plugin",
          error,
          fallbackEntryId: `${CORE_HOME_PLUGIN_ID}:hero`,
          fallbackPluginId: CORE_HOME_PLUGIN_ID,
        });
      },
      children: null,
    });
    const heroCrash = new Error("hero boom");
    heroBoundary.state = SlotKernelErrorBoundary.getDerivedStateFromError(heroCrash);
    heroBoundary.componentDidCatch(heroCrash, { componentStack: "" });

    expect(stack.abdication.isAbdicated("home.hero", "broken-hero-entry", "broken-hero-plugin")).toBe(true);
    const afterHeroAbdicateHtml = stack.renderApp();
    expect(afterHeroAbdicateHtml).toContain("接下来聊些什么？");

    // 3. Throwing chain selector on shell.stage abdicates immediately during render back to core-home
    const offBadStage = stack.registry.register("shell.stage", {
      id: "broken-stage-chain",
      pluginId: "broken-stage-plugin",
      tier: "user",
      priority: 99,
      select: () => {
        throw new Error("stage select exploded");
      },
      component: () => createElement("div", null, "never rendered"),
    });
    cleanups.push(offBadStage);

    const afterStageAbdicateHtml = stack.renderApp();
    expect(stack.abdication.isAbdicated("shell.stage", "broken-stage-chain", "broken-stage-plugin")).toBe(true);
    expect(afterStageAbdicateHtml).toContain("new-task-screen");
    expect(afterStageAbdicateHtml).toContain("接下来聊些什么？");
  });

  it("wires core shell shortcuts via shortcutService and disposes all registrations cleanly on Fiber teardown", async () => {
    const stack = await mountCoreShellNavStack();
    cleanups.push(() => stack.dispose());

    const initialSidebar = stack.root.navigationService.getSnapshot().sidebarVisible;
    expect(stack.root.shortcutService.dispatch(makeKeyEvent({ key: "b", ctrlKey: true }))).toBe(true);
    expect(stack.root.navigationService.getSnapshot().sidebarVisible).toBe(!initialSidebar);

    expect(stack.root.shortcutService.dispatch(makeKeyEvent({ key: ",", ctrlKey: true }))).toBe(true);
    expect(stack.root.navigationService.getSnapshot().settingsOpen).toBe(true);

    // Tear down all 4 plugin fibers and verify zero leftover entries or shortcuts
    await stack.fibers.hubsFiber.dispose();
    await stack.fibers.homeFiber.dispose();
    await stack.fibers.sidebarFiber.dispose();
    await stack.fibers.shellFiber.dispose();

    expect(stack.registry.getEntries("root")).toHaveLength(0);
    expect(stack.registry.getEntries("shell.sidebar")).toHaveLength(0);
    expect(stack.registry.getEntries("shell.stage")).toHaveLength(0);
    expect(stack.registry.getEntries("hub.pages")).toHaveLength(0);
    expect(stack.root.shortcutService.getSnapshot().shortcuts).toHaveLength(0);
  });

  it("computes sidebar menu position eagerly before deferred React state updaters and handles null currentTarget safely", () => {
    const createMockMenuEvent = (opts: {
      clientY: number;
      sidebarTop?: number;
      currentTargetNull?: boolean;
      targetNull?: boolean;
    }) => {
      const sidebarEl =
        opts.sidebarTop === undefined
          ? null
          : { getBoundingClientRect: () => ({ top: opts.sidebarTop }) };
      const anchorEl = {
        closest: (selector: string) => (selector === "[data-slot='sidebar']" ? sidebarEl : null),
      };
      const preventDefault = vi.fn();
      const stopPropagation = vi.fn();
      const raw = {
        clientY: opts.clientY,
        currentTarget: opts.currentTargetNull === true ? null : anchorEl,
        target: opts.targetNull === true ? null : anchorEl,
        preventDefault,
        stopPropagation,
      };
      return {
        raw,
        event: raw as unknown as ReactMouseEvent<HTMLElement>,
        preventDefault,
        stopPropagation,
      };
    };

    let projectMenu: ({ workspace: string } & SidebarMenuPlacement) | null = null;
    let threadMenu: ({ session: SessionInfo } & SidebarMenuPlacement) | null = null;
    let filterMenuOpen = true;
    const queuedProjectUpdaters: Array<
      (
        prev: ({ workspace: string } & SidebarMenuPlacement) | null,
      ) => ({ workspace: string } & SidebarMenuPlacement) | null
    > = [];
    const queuedThreadUpdaters: Array<
      (
        prev: ({ session: SessionInfo } & SidebarMenuPlacement) | null,
      ) => ({ session: SessionInfo } & SidebarMenuPlacement) | null
    > = [];

    const flushUpdaters = () => {
      while (queuedProjectUpdaters.length > 0) {
        const updater = queuedProjectUpdaters.shift();
        if (updater !== undefined) projectMenu = updater(projectMenu);
      }
      while (queuedThreadUpdaters.length > 0) {
        const updater = queuedThreadUpdaters.shift();
        if (updater !== undefined) threadMenu = updater(threadMenu);
      }
    };

    const projectHandlers = {
      setThreadMenu: (next: null) => {
        threadMenu = next;
      },
      setFilterMenuOpen: (next: boolean) => {
        filterMenuOpen = next;
      },
      setProjectMenu: (
        updater: (
          prev: ({ workspace: string } & SidebarMenuPlacement) | null,
        ) => ({ workspace: string } & SidebarMenuPlacement) | null,
      ) => {
        queuedProjectUpdaters.push(updater);
      },
    };
    const sessionHandlers = {
      setProjectMenu: (next: null) => {
        projectMenu = next;
      },
      setFilterMenuOpen: (next: boolean) => {
        filterMenuOpen = next;
      },
      setThreadMenu: (
        updater: (
          prev: ({ session: SessionInfo } & SidebarMenuPlacement) | null,
        ) => ({ session: SessionInfo } & SidebarMenuPlacement) | null,
      ) => {
        queuedThreadUpdaters.push(updater);
      },
    };

    // 1. Project `...` click: mutate currentTarget -> null BEFORE flushing updater (reproducing React event nulling)
    const firstProjClick = createMockMenuEvent({ clientY: 220, sidebarTop: 40 });
    openSidebarProjectMenu(firstProjClick.event, "/work/qianji", projectHandlers);
    firstProjClick.raw.currentTarget = null;
    expect(() => flushUpdaters()).not.toThrow();
    expect(filterMenuOpen).toBe(false);
    expect(projectMenu).toEqual({ workspace: "/work/qianji", top: 173 });

    // Second click on same project toggles closed
    const secondProjClick = createMockMenuEvent({ clientY: 220, sidebarTop: 40 });
    openSidebarProjectMenu(secondProjClick.event, "/work/qianji", projectHandlers);
    secondProjClick.raw.currentTarget = null;
    flushUpdaters();
    expect(projectMenu).toBeNull();

    // 2. Session `...` click (toggle: true): opens cleanly even after currentTarget is nulled, then toggles closed
    const sampleSession: SessionInfo = {
      file: "harness:s-menu",
      sessionId: "s-menu",
      cwd: "/work/qianji",
      name: "Menu Test Session",
      firstMessage: "Menu Test Session",
      messageCount: 1,
      updatedAt: Date.now(),
    };
    const firstSessionClick = createMockMenuEvent({ clientY: 180, sidebarTop: 30 });
    openSidebarSessionMenu(firstSessionClick.event, sampleSession, sessionHandlers, { toggle: true });
    firstSessionClick.raw.currentTarget = null;
    expect(firstSessionClick.preventDefault).toHaveBeenCalledTimes(1);
    expect(firstSessionClick.stopPropagation).toHaveBeenCalledTimes(1);
    expect(() => flushUpdaters()).not.toThrow();
    expect(threadMenu).toEqual({ session: sampleSession, top: 143 });

    const secondSessionClick = createMockMenuEvent({ clientY: 180, sidebarTop: 30 });
    openSidebarSessionMenu(secondSessionClick.event, sampleSession, sessionHandlers, { toggle: true });
    secondSessionClick.raw.currentTarget = null;
    flushUpdaters();
    expect(threadMenu).toBeNull();

    // 3. Session right-click (toggle: false) updates position on an already-open session
    const ctxClick1 = createMockMenuEvent({ clientY: 160, sidebarTop: 20 });
    openSidebarSessionMenu(ctxClick1.event, sampleSession, sessionHandlers, { toggle: false });
    ctxClick1.raw.currentTarget = null;
    flushUpdaters();
    expect(threadMenu).toEqual({ session: sampleSession, top: 142 });

    const ctxClick2 = createMockMenuEvent({ clientY: 310, sidebarTop: 20 });
    openSidebarSessionMenu(ctxClick2.event, sampleSession, sessionHandlers, { toggle: false });
    ctxClick2.raw.currentTarget = null;
    flushUpdaters();
    expect(threadMenu).toEqual({ session: sampleSession, top: 292 });

    // 4. computeMenuPlacement handles null currentTarget via target.closest(...) and null target safely
    const fallbackTargetEv = createMockMenuEvent({
      clientY: 200,
      sidebarTop: 50,
      currentTargetNull: true,
    });
    expect(computeMenuPlacement(fallbackTargetEv.event, "button")).toEqual({ top: 143 });

    const bothNullEv = createMockMenuEvent({
      clientY: 120,
      currentTargetNull: true,
      targetNull: true,
    });
    expect(computeMenuPlacement(bothNullEv.event, "button")).toEqual({ top: 113 });

    const clampedEv = createMockMenuEvent({
      clientY: 20,
      currentTargetNull: true,
      targetNull: true,
    });
    expect(computeMenuPlacement(clampedEv.event, "button")).toEqual({ top: 54 });
  });

  it("skips useClampedPopover pointerdown close when clicking a [data-sidebar-menu-trigger] and closes on outside clicks", () => {
    // 1. Verify project and session `...` trigger buttons carry data-sidebar-menu-trigger attributes
    const session: SessionInfo = {
      file: "harness:s-trig",
      sessionId: "s-trig",
      cwd: "/work/demo",
      name: "Trigger Row",
      firstMessage: "Trigger Row",
      messageCount: 1,
      updatedAt: Date.now(),
    };
    const projectHtml = renderToStaticMarkup(
      createElement(CoreSidebarProjectSection, {
        workspace: "/work/demo",
        projectName: "demo",
        projectPinned: false,
        isCurrentWorkspace: true,
        isMenuOpen: false,
        collapsed: false,
        expanded: false,
        trimmedQuery: "",
        isEditing: false,
        aliasDraft: "",
        runningSessionFiles: [],
        approvalSessionFiles: [],
        isImportantSession: () => false,
        chats: [session],
        onToggleCollapse: () => undefined,
        onSelectProject: () => undefined,
        onChangeAliasDraft: () => undefined,
        onCommitRename: () => undefined,
        onCancelRename: () => undefined,
        onNewProjectSession: () => undefined,
        onOpenProjectMenu: () => undefined,
        onToggleExpand: () => undefined,
        renderSessionRow: (item) =>
          createElement(CoreSidebarSessionRow, {
            key: item.file,
            session: item,
            active: false,
            pinned: false,
            running: false,
            approval: false,
            onSelect: () => undefined,
            onOpenMenu: () => undefined,
            scope: { scope: "root", scopeKey: "root" },
            renderSlot: () => null,
            renderSlotChain: () => null,
            renderFactory: () => null,
            store: undefined,
          }),
      }),
    );
    expect(projectHtml).toContain('data-sidebar-menu-trigger="project"');
    expect(projectHtml).toContain('data-sidebar-menu-trigger="thread"');

    // 2. Mount SidebarContextMenus with a lightweight DOM harness to verify pointerdown capture filtering
    class MiniNode {
      readonly nodeType: number;
      readonly nodeName: string;
      ownerDocument: MiniDoc | null;
      parentNode: MiniNode | null = null;
      readonly childNodes: MiniNode[] = [];
      textValue = "";
      constructor(nodeType: number, nodeName: string, ownerDocument: MiniDoc | null) {
        this.nodeType = nodeType;
        this.nodeName = nodeName;
        this.ownerDocument = ownerDocument;
      }
      get firstChild(): MiniNode | null { return this.childNodes[0] ?? null; }
      get nextSibling(): MiniNode | null {
        const idx = this.parentNode?.childNodes.indexOf(this) ?? -1;
        return idx >= 0 ? (this.parentNode?.childNodes[idx + 1] ?? null) : null;
      }
      get parentElement(): MiniEl | null { return this.parentNode instanceof MiniEl ? this.parentNode : null; }
      get nodeValue(): string | null { return this.nodeType === 3 || this.nodeType === 8 ? this.textValue : null; }
      set nodeValue(v: string | null) { this.textValue = v ?? ""; }
      get data(): string { return this.textValue; }
      set data(v: string) { this.textValue = v; }
      contains(target: MiniNode | null): boolean {
        let cur: MiniNode | null = target;
        while (cur !== null) {
          if (cur === this) return true;
          cur = cur.parentNode;
        }
        return false;
      }
      appendChild<T extends MiniNode>(child: T): T {
        if (child.parentNode !== null) child.parentNode.removeChild(child);
        child.parentNode = this;
        this.childNodes.push(child);
        return child;
      }
      insertBefore<T extends MiniNode>(child: T, ref: MiniNode | null): T {
        if (ref === null) return this.appendChild(child);
        if (child.parentNode !== null) child.parentNode.removeChild(child);
        const idx = this.childNodes.indexOf(ref);
        if (idx < 0) return this.appendChild(child);
        child.parentNode = this;
        this.childNodes.splice(idx, 0, child);
        return child;
      }
      removeChild<T extends MiniNode>(child: T): T {
        const idx = this.childNodes.indexOf(child);
        if (idx >= 0) { this.childNodes.splice(idx, 1); child.parentNode = null; }
        return child;
      }
    }
    class MiniEl extends MiniNode {
      readonly tagName: string;
      readonly attributes = new Map<string, string>();
      readonly style: Record<string, string> = {};
      clientHeight = 600;
      offsetHeight = 140;
      constructor(tag: string, ownerDocument: MiniDoc) {
        super(1, tag.toUpperCase(), ownerDocument);
        this.tagName = tag.toUpperCase();
      }
      setAttribute(k: string, v: string): void { this.attributes.set(k.toLowerCase(), String(v)); }
      setAttributeNS(_ns: string | null, k: string, v: string): void { this.attributes.set(k.toLowerCase(), String(v)); }
      getAttribute(k: string): string | null { return this.attributes.get(k.toLowerCase()) ?? null; }
      removeAttribute(k: string): void { this.attributes.delete(k.toLowerCase()); }
      addEventListener(): void {}
      removeEventListener(): void {}
      closest(selector: string): MiniEl | null {
        const attrMatch = /^\[([^=\]]+)\]$/.exec(selector.trim());
        if (attrMatch === null) return null;
        const attr = (attrMatch[1] ?? "").toLowerCase();
        if (this.attributes.has(attr)) return this;
        for (let cur = this.parentNode; cur !== null; cur = cur.parentNode) {
          if (cur instanceof MiniEl && cur.attributes.has(attr)) return cur;
        }
        return null;
      }
    }
    class MiniIframe extends MiniEl {}
    class MiniDoc extends MiniNode {
      readonly documentElement: MiniEl;
      readonly body: MiniEl;
      readonly docListeners = new Map<string, Array<(e: unknown) => void>>();
      readonly defaultView = {
        addEventListener(): void {},
        removeEventListener(): void {},
        navigator: { userAgent: "node" },
        HTMLIFrameElement: MiniIframe,
        HTMLElement: MiniEl,
        Element: MiniEl,
        Node: MiniNode,
      };
      constructor() {
        super(9, "#document", null);
        this.documentElement = new MiniEl("html", this);
        this.body = new MiniEl("body", this);
        this.documentElement.appendChild(this.body);
      }
      createElement(tag: string): MiniEl { return new MiniEl(tag, this); }
      createElementNS(_ns: string, tag: string): MiniEl { return new MiniEl(tag, this); }
      createTextNode(text: string): MiniNode { const n = new MiniNode(3, "#text", this); n.textValue = text; return n; }
      createComment(text: string): MiniNode { const n = new MiniNode(8, "#comment", this); n.textValue = text; return n; }
      addEventListener(type: string, fn: (e: unknown) => void): void {
        const list = this.docListeners.get(type) ?? [];
        list.push(fn);
        this.docListeners.set(type, list);
      }
      removeEventListener(type: string, fn: (e: unknown) => void): void {
        const list = this.docListeners.get(type);
        if (list !== undefined) this.docListeners.set(type, list.filter((item) => item !== fn));
      }
      emitPointerDown(target: unknown): void {
        for (const fn of [...(this.docListeners.get("pointerdown") ?? [])]) {
          fn({ target });
        }
      }
    }

    const g = globalThis as Record<string, unknown>;
    const savedKeys = ["window", "document", "Node", "Element", "HTMLElement", "HTMLIFrameElement", "IS_REACT_ACT_ENVIRONMENT"] as const;
    const saved: Record<string, unknown> = {};
    for (const key of savedKeys) saved[key] = g[key];

    const doc = new MiniDoc();
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    Object.assign(g, {
      window: doc.defaultView,
      document: doc,
      Node: MiniNode,
      Element: MiniEl,
      HTMLElement: MiniEl,
      HTMLIFrameElement: MiniIframe,
      IS_REACT_ACT_ENVIRONMENT: true,
    });

    const onCloseProjectMenu = vi.fn();
    let root: Root | null = null;
    try {
      act(() => {
        root = createRoot(container as unknown as HTMLElement);
        root.render(
          createElement(SidebarContextMenus, {
            projectMenu: { workspace: "/work/demo", top: 120 },
            projectPinned: false,
            projectItems: [],
            onTogglePinProject: () => undefined,
            onOpenProjectFolder: () => undefined,
            onCreateWorktree: () => undefined,
            onBeginRenameProject: () => undefined,
            onArchiveProject: () => undefined,
            onRemoveProject: () => undefined,
            onCloseProjectMenu,
            threadMenu: null,
            threadItems: [],
            pinnedFiles: [],
            onBeginRenameSession: () => undefined,
            onTogglePinned: () => undefined,
            onArchiveSession: () => undefined,
            onDeleteSession: () => undefined,
            onCloseThreadMenu: () => undefined,
          }),
        );
      });

      // Clicking a child icon inside `[data-sidebar-menu-trigger="project"]` MUST NOT close on pointerdown
      const triggerBtn = doc.createElement("button");
      triggerBtn.setAttribute("data-sidebar-menu-trigger", "project");
      const iconInside = doc.createElement("span");
      triggerBtn.appendChild(iconInside);
      doc.body.appendChild(triggerBtn);
      doc.emitPointerDown(iconInside);
      expect(onCloseProjectMenu).not.toHaveBeenCalled();

      // Clicking inside the open `.sidebar-popover` MUST NOT close
      const popoverEl = container.childNodes[0];
      expect(popoverEl).toBeDefined();
      doc.emitPointerDown(popoverEl);
      expect(onCloseProjectMenu).not.toHaveBeenCalled();

      // Clicking a non-Element target (document) closes safely without throwing
      expect(() => doc.emitPointerDown(doc)).not.toThrow();
      expect(onCloseProjectMenu).toHaveBeenCalledTimes(1);

      // Clicking an unrelated outside element closes the popover
      const outsideEl = doc.createElement("div");
      doc.body.appendChild(outsideEl);
      doc.emitPointerDown(outsideEl);
      expect(onCloseProjectMenu).toHaveBeenCalledTimes(2);
    } finally {
      act(() => { root?.unmount(); });
      for (const key of savedKeys) {
        if (saved[key] === undefined) delete g[key];
        else g[key] = saved[key];
      }
    }
  });

  it("resolves sidebar popover container past display:contents slot wrappers, clamps/flips top accurately, and anchors button vs right-click menus", () => {
    // 1. resolvePopoverContainer skips 0px display:contents slot wrappers and resolves <aside data-slot="sidebar">
    const sidebarAside = {
      clientHeight: 900,
      parentElement: null,
      offsetParent: null,
      closest: () => null,
    } as unknown as HTMLElement;
    const slotWrapper = {
      clientHeight: 0,
      parentElement: sidebarAside,
      offsetParent: null,
      closest: (sel: string) => (sel === "[data-slot='sidebar']" ? sidebarAside : null),
    } as unknown as HTMLElement;
    const popoverEl = {
      clientHeight: 230,
      parentElement: slotWrapper,
      offsetParent: null,
      closest: (sel: string) => (sel === "[data-slot='sidebar']" ? sidebarAside : null),
    } as unknown as HTMLElement;

    expect(resolvePopoverContainer(popoverEl)).toBe(sidebarAside);
    expect(resolvePopoverContainer(popoverEl)?.clientHeight).toBe(900);

    // Fallback without [data-slot='sidebar']: skips 0px wrapper to first parent with clientHeight > 0
    const popoverNoClosest = {
      clientHeight: 230,
      parentElement: {
        clientHeight: 0,
        parentElement: sidebarAside,
      },
      offsetParent: null,
      closest: () => null,
    } as unknown as HTMLElement;
    expect(resolvePopoverContainer(popoverNoClosest)).toBe(sidebarAside);

    // 2. clampPopoverTop: mid-sidebar stays at 445 (NOT 54), near-bottom flips above anchorTop (830 - 230 - 4 = 596)
    expect(
      clampPopoverTop({ top: 445, anchorTop: 415, menuHeight: 230, containerHeight: 900 }),
    ).toBe(445);
    expect(
      clampPopoverTop({ top: 860, anchorTop: 830, menuHeight: 230, containerHeight: 900 }),
    ).toBe(596);
    expect(
      clampPopoverTop({ top: 445, anchorTop: 415, menuHeight: 230, containerHeight: 0 }),
    ).toBe(445);

    // 3. Button clicks anchor 4px below anchor.getBoundingClientRect().bottom with anchorTop, while right-click computes cursor (top, left)
    const mockSidebarRect = { top: 40, left: 0, width: 260, height: 900 };
    const mockSidebarEl = { getBoundingClientRect: () => mockSidebarRect };
    const mockButtonEl = {
      closest: (sel: string) => (sel === "[data-slot='sidebar']" ? mockSidebarEl : null),
      getBoundingClientRect: () => ({ top: 455, bottom: 481, height: 26 }),
    };
    const btnEvent = {
      clientX: 240,
      clientY: 468,
      currentTarget: mockButtonEl,
      target: mockButtonEl,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    } as unknown as ReactMouseEvent<HTMLElement>;

    expect(computeMenuPlacement(btnEvent, "button")).toEqual({ top: 445, anchorTop: 415 });

    let capturedProject: ({ workspace: string } & SidebarMenuPlacement) | null = null;
    openSidebarProjectMenu(btnEvent, "/work/pid_work", {
      setThreadMenu: () => undefined,
      setFilterMenuOpen: () => undefined,
      setProjectMenu: (updater) => {
        capturedProject = updater(capturedProject);
      },
    });
    expect(capturedProject).toEqual({ workspace: "/work/pid_work", top: 445, anchorTop: 415 });

    const sampleSession: SessionInfo = {
      file: "harness:s-pos",
      sessionId: "s-pos",
      cwd: "/work/pid_work",
      name: "Pos Session",
      firstMessage: "Pos Session",
      messageCount: 1,
      updatedAt: Date.now(),
    };
    let capturedThread: ({ session: SessionInfo } & SidebarMenuPlacement) | null = null;
    openSidebarSessionMenu(
      btnEvent,
      sampleSession,
      {
        setProjectMenu: () => undefined,
        setFilterMenuOpen: () => undefined,
        setThreadMenu: (updater) => {
          capturedThread = updater(capturedThread);
        },
      },
      { toggle: true },
    );
    expect(capturedThread).toEqual({ session: sampleSession, top: 445, anchorTop: 415 });

    const rightClickEvent = {
      clientX: 120,
      clientY: 310,
      currentTarget: mockButtonEl,
      target: mockButtonEl,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    } as unknown as ReactMouseEvent<HTMLElement>;
    openSidebarSessionMenu(
      rightClickEvent,
      sampleSession,
      {
        setProjectMenu: () => undefined,
        setFilterMenuOpen: () => undefined,
        setThreadMenu: (updater) => {
          capturedThread = updater(capturedThread);
        },
      },
      { toggle: false },
    );
    // top = 310 - 40 + 2 = 272; left = min(120 - 0, 260 - 204) = 56
    expect(capturedThread).toEqual({ session: sampleSession, top: 272, left: 56 });
  });
});
