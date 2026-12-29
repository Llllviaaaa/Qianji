/**
 * Frontend Cordis `navigationService` (ADR 0023 Phase 2).
 *
 * Owns main-stage route state (`home` / `session` / `hub` / `plugin-page`),
 * back/forward navigation history, settings modal/page state, primary sidebar
 * visibility/width, typed shell/sidebar/bot action bridges, and mirrors
 * `toasts`, `notifications`, `extensionRequest`, and `extensionWidgets`.
 */
import { Context, Service } from "@deepseek-ai/cordis";
import { clampSize, SIDEBAR_BOUNDS, SIDEBAR_WIDTH_KEY, writeStoredSidebarPinned, writeStoredSize } from "../../lib/panelLayout";
import { localPathKey } from "@qianji/protocol";
import { requestOpenHubPage, requestOpenSettings, resolveSettingsPageId } from "../../lib/shellBridge";
import { useAppStore } from "../../store";
import type { Toast } from "../../types";
import { notifyDesktop, type DesktopNotice } from "../../notifications";
import {
  bindNativeShellModeListener,
  normalizePluginPageId,
  routeKey,
  type BotTaskHandoffPayload,
  type NavigationHubView,
  type NavigationInternalState,
  type NavigationRoute,
  type NavigationServiceOptions,
  type NavigationSnapshot,
  type SettingsPageId,
  type SidebarUiCommand,
  type UiShellMode,
} from "./navigationTypes";
import { createNavigationState, rememberHandoff } from "./navigationState";
import { publishSnapshot, trackContextEffect } from "./shared";

export type {
  BotTaskHandoffPayload,
  NavigationHubView,
  NavigationRoute,
  NavigationServiceOptions,
  NavigationSnapshot,
  SettingsPageId,
  SidebarUiCommand,
  UiShellMode,
};

declare module "@deepseek-ai/cordis" {
  interface Context {
    navigationService: NavigationService;
  }
}

export class NavigationService extends Service {
  static provide = "navigationService";
  private readonly internal: NavigationInternalState;

  constructor(ctx: Context, options?: NavigationServiceOptions) {
    super(ctx, "navigationService");
    this.internal = createNavigationState(options);
    this.internal.snapshot = this.computeSnapshot();
    writeStoredSidebarPinned(this.internal.sidebarVisible);

    const offStore = useAppStore.subscribe(() => {
      const app = useAppStore.getState();
      if (!this.internal.syncedInitialSettingsMode && app.settings !== null) {
        this.internal.syncedInitialSettingsMode = true;
        this.internal.shellMode = app.settings.uiShellMode === "bot" ? "bot" : "agent";
      }
      if (!this.internal.draftMode && this.internal.hubView === null && app.sessionFile !== null) {
        if (
          this.internal.activeRoute.kind !== "session"
          || this.internal.activeRoute.file !== app.sessionFile
          || this.internal.activeRoute.cwd !== app.cwd
        ) {
          this.internal.activeRoute = { kind: "session", cwd: app.cwd, file: app.sessionFile };
        }
      }
      this.publish();
    });

    const offNativeShellMode = bindNativeShellModeListener((mode) => this.setShellMode(mode));

    ctx.effect(() => () => {
      offStore();
      offNativeShellMode();
      if (this.internal.handoffBannerTimer !== null) {
        clearTimeout(this.internal.handoffBannerTimer);
        this.internal.handoffBannerTimer = null;
      }
      this.internal.actions.clear();
      this.internal.emitter.clear();
    });
  }

  private computeSnapshot(): NavigationSnapshot {
    const app = useAppStore.getState();
    return {
      shellMode: this.internal.shellMode,
      activeBotHandoff: this.internal.activeBotHandoff,
      handoffBannerText: this.internal.handoffBannerText,
      activeRoute: this.internal.activeRoute,
      hubView: this.internal.hubView,
      newTask: this.internal.draftMode,
      draftMode: this.internal.draftMode,
      settingsOpen: this.internal.settingsOpen,
      settingsPage: this.internal.settingsPage,
      sidebarVisible: this.internal.sidebarVisible,
      sidebarWidth: this.internal.sidebarWidth,
      canGoBack: this.internal.backStack.length > 0,
      canGoForward: this.internal.forwardStack.length > 0,
      toasts: app.toasts,
      notifications: app.notifications,
      extensionRequest: app.extensionRequest,
      pendingExtensionCount: app.pendingExtensionCount,
      extensionWidgets: app.extensionWidgets,
    };
  }

  private publish(): void {
    const next = this.computeSnapshot();
    publishSnapshot(this.internal, next);
  }

  private syncDraftWorkspace(workspace: string): void {
    const trimmed = workspace.trim();
    if (trimmed === "") return;
    const ws = (this.ctx as { get?(name: string): unknown }).get?.("workspaceService") as
      | { syncDraftWorkspace?(path: string): void }
      | undefined;
    ws?.syncDraftWorkspace?.(trimmed);
  }

  private resolveDraftWorkspace(): string {
    const ws = (this.ctx as { get?(name: string): unknown }).get?.("workspaceService") as
      | { getSnapshot?(): { draftWorkspace: string; cwd: string } }
      | undefined;
    const snap = ws?.getSnapshot?.();
    return snap?.draftWorkspace || snap?.cwd || useAppStore.getState().cwd || "";
  }

  private applyRoute(target: NavigationRoute, syncStore: boolean): void {
    switch (target.kind) {
      case "home":
        this.internal.activeRoute = { kind: "home", workspace: target.workspace };
        this.internal.hubView = null;
        this.internal.draftMode = true;
        this.syncDraftWorkspace(target.workspace);
        if (syncStore) useAppStore.getState().prepareNewTask();
        break;
      case "session":
        this.internal.activeRoute = { kind: "session", cwd: target.cwd, file: target.file };
        this.internal.hubView = null;
        this.internal.draftMode = false;
        this.syncDraftWorkspace(target.cwd);
        if (syncStore) {
          const current = useAppStore.getState();
          if (current.sessionFile !== target.file || current.connection !== "running") {
            void Promise.resolve(this.internal.onSwitchSession(target.cwd, target.file)).catch(() => undefined);
          }
        }
        break;
      case "hub":
        if (target.view.startsWith("plugin:")) {
          const pageId = normalizePluginPageId(target.view);
          this.internal.activeRoute = { kind: "plugin-page", pageId };
          this.internal.hubView = `plugin:${pageId}`;
        } else {
          this.internal.activeRoute = { kind: "hub", view: target.view };
          this.internal.hubView = target.view;
        }
        break;
      case "plugin-page": {
        const pageId = normalizePluginPageId(target.pageId);
        this.internal.activeRoute = { kind: "plugin-page", pageId };
        this.internal.hubView = `plugin:${pageId}`;
        this.internal.settingsOpen = false;
        break;
      }
    }
    this.publish();
  }

  getSnapshot(): NavigationSnapshot {
    return this.internal.snapshot;
  }

  subscribe(listener: () => void): () => void {
    const rawUnsub = this.internal.emitter.add(listener);
    return trackContextEffect(this.ctx, rawUnsub);
  }

  /** Every route is drawn on the Agent stage, so going to one uncovers it: no Bot stage, no settings. */
  private uncoverStage(): void {
    this.setShellMode("agent");
    if (this.internal.settingsOpen) {
      this.internal.settingsOpen = false;
      this.publish();
    }
  }

  navigate(target: NavigationRoute, options?: { syncStore?: boolean }): void {
    if (this.deferSettingsLeave(() => this.navigate(target, options))) return;
    this.uncoverStage();
    const current = this.internal.activeRoute;
    const normalized: NavigationRoute = target.kind === "hub" && target.view.startsWith("plugin:")
      ? { kind: "plugin-page", pageId: normalizePluginPageId(target.view) }
      : target.kind === "plugin-page"
        ? { kind: "plugin-page", pageId: normalizePluginPageId(target.pageId) }
        : target;
    if (routeKey(current) === routeKey(normalized)) return;
    this.internal.backStack = [...this.internal.backStack, current];
    this.internal.forwardStack = [];
    this.applyRoute(normalized, options?.syncStore !== false);
  }

  goBack(options?: { syncStore?: boolean }): boolean {
    if (this.internal.backStack.length === 0 || this.deferSettingsLeave(() => this.goBack(options))) return false;
    this.uncoverStage();
    const nextBack = [...this.internal.backStack];
    const target = nextBack.pop();
    if (!target) return false;
    this.internal.backStack = nextBack;
    this.internal.forwardStack = [...this.internal.forwardStack, this.internal.activeRoute];
    this.applyRoute(target, options?.syncStore !== false);
    return true;
  }

  goForward(options?: { syncStore?: boolean }): boolean {
    if (this.internal.forwardStack.length === 0 || this.deferSettingsLeave(() => this.goForward(options))) return false;
    this.uncoverStage();
    const nextForward = [...this.internal.forwardStack];
    const target = nextForward.pop();
    if (!target) return false;
    this.internal.forwardStack = nextForward;
    this.internal.backStack = [...this.internal.backStack, this.internal.activeRoute];
    this.applyRoute(target, options?.syncStore !== false);
    return true;
  }

  forgetSessions(sessionFiles: readonly string[]): void {
    if (sessionFiles.length === 0) return;
    const dropped = new Set(sessionFiles.map(localPathKey));
    const keep = (route: NavigationRoute) =>
      route.kind !== "session" || !dropped.has(localPathKey(route.file));
    this.internal.backStack = this.internal.backStack.filter(keep);
    this.internal.forwardStack = this.internal.forwardStack.filter(keep);
    // A hub overlays the current task. Detach that task without closing the hub
    // or touching a different session selected while the removal was in flight.
    const app = useAppStore.getState();
    const current = this.internal.activeRoute;
    const removed = app.sessionFile !== null && dropped.has(localPathKey(app.sessionFile));
    if (this.internal.hubView !== null && removed) {
      this.internal.draftMode = true;
      this.syncDraftWorkspace(app.cwd);
      app.prepareNewTask();
    } else if (current.kind === "session" && !keep(current)) {
      // Replace in place. navigate() would push the just-removed route back onto history.
      this.applyRoute({ kind: "home", workspace: current.cwd || this.resolveDraftWorkspace() }, removed);
      return;
    }
    this.publish();
  }

  openSettings(page?: string): void {
    const resolved = resolveSettingsPageId(page);
    if (resolved !== this.internal.settingsPage && this.deferSettingsLeave(() => this.openSettings(page))) return;
    this.internal.settingsPage = resolved;
    this.internal.settingsOpen = true;
    this.publish();
    if (!this.internal.forwardingShellBridge) {
      this.internal.forwardingShellBridge = true;
      try {
        requestOpenSettings(resolved);
      } finally {
        this.internal.forwardingShellBridge = false;
      }
    }
  }

  onBeforeSettingsLeave(handler: (resume: () => void) => boolean): () => void {
    return this.registerAction(this.internal.actions.settingsLeaveHandlers, handler);
  }

  private deferSettingsLeave(resume: () => void): boolean {
    const { settingsOpen, actions } = this.internal;
    return settingsOpen && actions.emitCancelable(actions.settingsLeaveHandlers, "beforeSettingsLeave", resume);
  }

  closeSettings(afterClose?: () => void): void {
    if (this.deferSettingsLeave(() => this.closeSettings(afterClose))) return;
    if (this.internal.settingsOpen) {
      this.internal.settingsOpen = false;
      this.publish();
    }
    afterClose?.();
  }

  openPluginPage(pageId: string): boolean {
    const cleanId = normalizePluginPageId(pageId);
    if (cleanId === "" || this.deferSettingsLeave(() => this.openPluginPage(pageId))) return false;
    this.internal.settingsOpen = false;
    this.navigate({ kind: "plugin-page", pageId: cleanId });
    this.publish();
    if (!this.internal.forwardingShellBridge) {
      this.internal.forwardingShellBridge = true;
      try {
        requestOpenHubPage(cleanId);
      } finally {
        this.internal.forwardingShellBridge = false;
      }
    }
    return true;
  }

  setHubView(view: NavigationHubView | null): void {
    if (view === null) {
      const app = useAppStore.getState();
      this.internal.hubView = null;
      this.internal.activeRoute = !this.internal.draftMode && app.sessionFile !== null
        ? { kind: "session", cwd: app.cwd, file: app.sessionFile }
        : { kind: "home", workspace: this.resolveDraftWorkspace() };
      this.publish();
      return;
    }
    this.navigate({ kind: "hub", view });
  }

  setDraftMode(draftMode: boolean): void {
    this.internal.draftMode = draftMode;
    const app = useAppStore.getState();
    if (draftMode) {
      this.internal.hubView = null;
      this.internal.activeRoute = { kind: "home", workspace: this.resolveDraftWorkspace() };
    } else if (this.internal.hubView === null) {
      this.internal.activeRoute = { kind: "session", cwd: app.cwd, file: app.sessionFile ?? "" };
    }
    this.publish();
  }

  setSidebarVisible(visible: boolean): void {
    if (this.internal.sidebarVisible === visible) return;
    this.internal.sidebarVisible = visible;
    writeStoredSidebarPinned(visible);
    this.publish();
  }

  toggleSidebar(): void {
    this.setSidebarVisible(!this.internal.sidebarVisible);
  }

  setSidebarWidth(width: number): void {
    const clamped = clampSize(width, SIDEBAR_BOUNDS);
    if (this.internal.sidebarWidth === clamped) return;
    this.internal.sidebarWidth = clamped;
    if (typeof window !== "undefined") {
      writeStoredSize(SIDEBAR_WIDTH_KEY, clamped);
    }
    this.publish();
  }

  setShellMode(mode: UiShellMode, options?: { persist?: boolean }): void {
    if (this.internal.shellMode === mode) return;
    this.internal.shellMode = mode;
    this.internal.syncedInitialSettingsMode = true;
    this.publish();
    if (options?.persist !== false) {
      const app = useAppStore.getState();
      if (app.settings !== null && app.settings.uiShellMode !== mode) {
        void app.saveSettings({ ...app.settings, uiShellMode: mode });
      }
    }
  }

  toggleShellMode(): void {
    this.setShellMode(this.internal.shellMode === "agent" ? "bot" : "agent");
  }

  private flashHandoffBanner(text: string): void {
    if (this.internal.handoffBannerTimer !== null) {
      clearTimeout(this.internal.handoffBannerTimer);
    }
    this.internal.handoffBannerText = text;
    this.internal.handoffBannerTimer = setTimeout(() => {
      this.internal.handoffBannerTimer = null;
      this.internal.handoffBannerText = null;
      this.publish();
    }, 2400);
  }

  beginBotHandoff(payload: BotTaskHandoffPayload): void {
    rememberHandoff(payload);
    this.internal.activeBotHandoff = payload;
    this.flashHandoffBanner(`已携带任务上下文切入工作台 · ${payload.title}`);
    this.setShellMode("agent");
    this.publish();
  }

  finishBotHandoff(bannerText?: string): void {
    rememberHandoff(null);
    this.internal.activeBotHandoff = null;
    this.flashHandoffBanner(bannerText ?? "已将完成摘要回传千机 Bot");
    this.setShellMode("bot");
    this.publish();
  }

  private registerAction<T>(set: Set<T>, handler: T): () => void {
    set.add(handler);
    return trackContextEffect(this.ctx, () => {
      set.delete(handler);
    });
  }

  onAppQuitRequest(handler: () => void | Promise<void>): () => void {
    return this.registerAction(this.internal.actions.appQuitHandlers, handler);
  }

  requestAppQuit(): Promise<boolean> {
    return this.internal.actions.emitAsync(this.internal.actions.appQuitHandlers, "appQuit");
  }

  onExportMarkdownRequest(handler: () => void | Promise<void>): () => void {
    return this.registerAction(this.internal.actions.exportMarkdownHandlers, handler);
  }

  requestExportMarkdown(): Promise<boolean> {
    return this.internal.actions.emitAsync(this.internal.actions.exportMarkdownHandlers, "exportMarkdown");
  }

  onBotOpenSettings(handler: () => boolean | void): () => void {
    return this.registerAction(this.internal.actions.botOpenSettingsHandlers, handler);
  }

  requestBotOpenSettings(): boolean {
    return this.internal.actions.emitCancelable(this.internal.actions.botOpenSettingsHandlers, "botOpenSettings");
  }

  onSidebarCommand(handler: (command: SidebarUiCommand) => boolean | void): () => void {
    return this.registerAction(this.internal.actions.sidebarCommandHandlers, handler);
  }

  emitSidebarCommand(command: SidebarUiCommand): boolean {
    return this.internal.actions.emitCancelable(
      this.internal.actions.sidebarCommandHandlers,
      `sidebar:${command.type}`,
      command,
    );
  }

  markSidebarSearchPending(): void {
    this.internal.actions.sidebarSearchPending = true;
  }

  consumeSidebarSearchPending(): boolean {
    const pending = this.internal.actions.sidebarSearchPending;
    this.internal.actions.sidebarSearchPending = false;
    return pending;
  }

  showToast(message: string, kind: Toast["kind"] | "success" = "info"): void {
    useAppStore.getState().showToast(message, kind === "success" ? "info" : kind);
  }

  /**
   * A desktop notification, shown only while the window is in the background and the user's
   * notification settings allow it. Resolves to whether it was shown.
   */
  notifyDesktop(notice: DesktopNotice): Promise<boolean> {
    return notifyDesktop(notice);
  }

  dismissToast(id: string): void {
    useAppStore.getState().dismissToast(id);
  }

  markNotificationRead(id: string): void {
    useAppStore.getState().markNotificationRead(id);
  }

  markAllNotificationsRead(): void {
    useAppStore.getState().markAllNotificationsRead();
  }

  dismissNotification(id: string): void {
    useAppStore.getState().dismissNotification(id);
  }

  async answerExtension(
    response: {
      value?: string;
      confirmed?: boolean;
      cancelled?: true;
    },
    requestId?: string,
  ): Promise<void> {
    await useAppStore.getState().answerExtension(response, requestId);
  }
}
