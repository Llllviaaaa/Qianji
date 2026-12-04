/**
 * Wave 4 regression tests covering consolidated `LegacyContributionHost`,
 * shared `buildCodeReviewPrompt`, centralized `STORAGE_KEYS`, and typed
 * Cordis service bridges (`navigationService`, `workspaceService`,
 * `workbenchService`, `composerService`, `sessionService`).
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCodeReviewPrompt } from "../src/lib/codeReview";
import { clearPersistedTaskState, STORAGE_KEYS } from "../src/lib/storageKeys";
import {
  ComposerService,
  NavigationService,
  SessionService,
  WorkbenchService,
  WorkspaceService,
} from "../src/kernel/services";
import { trackContextEffect } from "../src/kernel/services/shared";
import { ClientSlotsService, LegacyContributionHost, SlotRegistry } from "../src/kernel/slots";

describe("Wave 4 frontend unification & typed Cordis service bridges", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders LegacyContributionHost with plugin/slot metadata and optional custom tag/className", () => {
    const html = renderToStaticMarkup(
      createElement(LegacyContributionHost<{ label: string }>, {
        pluginId: "demo-plugin",
        entryId: "entry-1",
        slotKey: "composer.toolbar",
        domSlot: "composerToolbar",
        legacySlot: "composerToolbar",
        renderFn: (ctx) => createElement("em", null, ctx.label),
        context: { label: "hello-legacy" },
        className: "composer-plugin-action",
        as: "span",
        compact: true,
      }),
    );

    expect(html).toContain('<span data-qj-plugin="demo-plugin"');
    expect(html).toContain('data-qj-slot="composerToolbar"');
    expect(html).toContain('data-qj-legacy-slot="composerToolbar"');
    expect(html).toContain('data-qj-entry="entry-1"');
    expect(html).toContain('class="composer-plugin-action"');
    expect(html).toContain("<em>hello-legacy</em>");
  });

  it("builds canonical uncommitted and base-branch AI code review prompts", () => {
    const uncommitted = buildCodeReviewPrompt();
    expect(uncommitted).toContain("审查当前未提交的代码更改");
    expect(uncommitted).toContain("::code-comment{");

    const branchPrompt = buildCodeReviewPrompt({ mode: "base-branch", baseBranch: "origin/master" });
    expect(branchPrompt).toContain("git merge-base HEAD origin/master");
    expect(branchPrompt).toContain("::code-comment{");
  });

  it("routes typed quit/export/bot-settings/sidebar actions through NavigationService and auto-cleans on dispose", async () => {
    const root = new Context();
    await root.plugin(NavigationService);
    const nav = root.navigationService;

    expect(await nav.requestAppQuit()).toBe(false);
    expect(await nav.requestExportMarkdown()).toBe(false);
    expect(nav.requestBotOpenSettings()).toBe(false);
    expect(nav.emitSidebarCommand({ type: "toggle-request" })).toBe(false);

    const calls: string[] = [];
    const offQuit = nav.onAppQuitRequest(() => {
      calls.push("quit");
    });
    const offExport = nav.onExportMarkdownRequest(() => {
      calls.push("export");
    });
    const offBotSettings = nav.onBotOpenSettings(() => {
      calls.push("bot-settings");
      return true;
    });
    const offSidebar = nav.onSidebarCommand((cmd) => {
      calls.push(`sidebar:${cmd.type}`);
      return cmd.type === "toggle-request";
    });

    expect(await nav.requestAppQuit()).toBe(true);
    expect(await nav.requestExportMarkdown()).toBe(true);
    expect(nav.requestBotOpenSettings()).toBe(true);
    expect(nav.emitSidebarCommand({ type: "toggle-request" })).toBe(true);
    expect(nav.emitSidebarCommand({ type: "close-preview" })).toBe(false);

    nav.markSidebarSearchPending();
    expect(nav.consumeSidebarSearchPending()).toBe(true);
    expect(nav.consumeSidebarSearchPending()).toBe(false);

    expect(calls).toEqual([
      "quit",
      "export",
      "bot-settings",
      "sidebar:toggle-request",
      "sidebar:close-preview",
    ]);

    offQuit();
    offExport();
    offBotSettings();
    offSidebar();

    expect(await nav.requestAppQuit()).toBe(false);
    expect(await nav.requestExportMarkdown()).toBe(false);
    expect(nav.requestBotOpenSettings()).toBe(false);

    // Also verify listener cleanup when root fiber disposes.
    nav.onAppQuitRequest(() => {
      calls.push("should-not-run-after-dispose");
    });
    await root.fiber.dispose();
    expect(await nav.requestAppQuit()).toBe(false);
  });

  it("routes composer focus requests via ComposerService and panel sizing + terminal shortcut via WorkbenchService", async () => {
    const root = new Context();
    await Promise.all([
      root.plugin(ComposerService),
      root.plugin(WorkbenchService),
      root.plugin(WorkspaceService),
      root.plugin(SessionService),
    ]);

    const focusedKeys: string[] = [];
    const offFocus = root.composerService.onFocusInput((key) => {
      focusedKeys.push(key);
    });
    expect(root.composerService.focusInput("session-42")).toBe(true);
    expect(focusedKeys).toEqual(["session-42"]);
    offFocus();
    expect(root.composerService.focusInput("session-42")).toBe(false);

    root.workbenchService.setWorkspacePanelWidth(540);
    expect(root.workbenchService.getSnapshot().workspacePanelWidth).toBe(540);
    root.workbenchService.setBottomPanelHeight(310);
    expect(root.workbenchService.getSnapshot().bottomPanelHeight).toBe(310);

    root.workspaceService.setWorkspaceEditors([
      { id: "vscode", name: "VS Code", supportsLine: true },
    ]);
    expect(root.workspaceService.getSnapshot().editors).toHaveLength(1);
    expect(root.workspaceService.getSnapshot().editors[0]?.id).toBe("vscode");

    // Verify clearPersistedTaskState removes centralized storage keys safely
    const removed: string[] = [];
    const origWindow = globalThis.window;
    (globalThis as Record<string, unknown>).window = {
      localStorage: {
        removeItem: (key: string) => {
          removed.push(key);
        },
      },
    };
    try {
      clearPersistedTaskState();
      expect(removed).toEqual([STORAGE_KEYS.activeRuntime, STORAGE_KEYS.lastTask]);
      removed.length = 0;
      root.sessionService.clearPersistedTaskState();
      expect(removed).toEqual([STORAGE_KEYS.activeRuntime, STORAGE_KEYS.lastTask]);
    } finally {
      if (origWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = origWindow;
      }
    }

    await root.fiber.dispose();
  });

  it("requires explicit true in emitCancelable, tolerates unloading Fibers in trackContextEffect/slots, and treats false from ComposerService.onFocusInput as unhandled", async () => {
    const root = new Context();
    const slotRegistry = new SlotRegistry();
    await Promise.all([
      root.plugin(NavigationService),
      root.plugin(ComposerService),
      root.plugin(ClientSlotsService, slotRegistry),
    ]);

    // 1. Passive `void` listener MUST NOT mark cancelable navigation commands as handled
    const passiveCalls: string[] = [];
    const offPassiveSidebar = root.navigationService.onSidebarCommand((cmd) => {
      passiveCalls.push(cmd.type);
    });
    const offPassiveBot = root.navigationService.onBotOpenSettings(() => {
      passiveCalls.push("bot-passive");
    });
    expect(root.navigationService.emitSidebarCommand({ type: "toggle-request" })).toBe(false);
    expect(root.navigationService.requestBotOpenSettings()).toBe(false);
    expect(passiveCalls).toEqual(["toggle-request", "bot-passive"]);

    const offTrueSidebar = root.navigationService.onSidebarCommand((cmd) => cmd.type === "toggle-request");
    const offTrueBot = root.navigationService.onBotOpenSettings(() => true);
    expect(root.navigationService.emitSidebarCommand({ type: "toggle-request" })).toBe(true);
    expect(root.navigationService.requestBotOpenSettings()).toBe(true);
    offPassiveSidebar();
    offPassiveBot();
    offTrueSidebar();
    offTrueBot();

    // 2. ComposerService.focusInput returns false when all mounted listeners return false, and true when one matches (or returns void)
    const offNonMatching = root.composerService.onFocusInput((key) => (key === "session-A" ? true : false));
    expect(root.composerService.focusInput("session-B")).toBe(false);
    expect(root.composerService.focusInput("session-A")).toBe(true);
    const offVoidListener = root.composerService.onFocusInput(() => undefined);
    expect(root.composerService.focusInput("session-B")).toBe(true);
    offVoidListener();
    offNonMatching();

    // 3. Subscriptions during an unloading Fiber's async microtask window cleanly dispose instead of throwing INACTIVE_EFFECT
    let capturedChildCtx: Context | undefined;
    const childFiber = await root.plugin({
      name: "unloading-child",
      inject: ["slots", "navigationService"],
      apply(ctx: Context) {
        capturedChildCtx = ctx;
      },
    });
    expect(capturedChildCtx).toBeDefined();

    const disposePromise = childFiber.dispose();
    let effectDisposed = 0;
    expect(() => {
      if (capturedChildCtx !== undefined) {
        const offEffect = trackContextEffect(capturedChildCtx, () => {
          effectDisposed += 1;
        });
        offEffect();
        const offSlot = capturedChildCtx.slots.register("shell.statusbar", {
          id: "late-registration",
          pluginId: "unloading-child",
          component: () => null,
        });
        offSlot();
      }
    }).not.toThrow();
    expect(effectDisposed).toBe(1);
    expect(slotRegistry.getEntries("shell.statusbar")).toHaveLength(0);

    await disposePromise;
    slotRegistry.dispose();
    await root.fiber.dispose();
  });
});
