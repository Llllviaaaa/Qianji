/**
 * Types, route helpers, and typed action channels for `navigationService`
 * (`src/kernel/services/navigationTypes.ts`).
 */
import type { BotTaskHandoffPayload, UiShellMode } from "@qianji/protocol";
import { localPathKey } from "@qianji/protocol";
import type { SettingsPageId } from "../../lib/shellBridge";
import type {
  AppNotification,
  ExtensionUIRequest,
  Toast,
} from "../../types";
import type { ServiceEmitter } from "./shared";

export interface NavigationInternalState {
  shellMode: UiShellMode;
  syncedInitialSettingsMode: boolean;
  activeBotHandoff: BotTaskHandoffPayload | null;
  handoffBannerText: string | null;
  handoffBannerTimer: ReturnType<typeof setTimeout> | null;
  activeRoute: NavigationRoute;
  hubView: NavigationHubView | null;
  draftMode: boolean;
  settingsOpen: boolean;
  settingsPage: SettingsPageId;
  sidebarVisible: boolean;
  sidebarWidth: number;
  backStack: NavigationRoute[];
  forwardStack: NavigationRoute[];
  forwardingShellBridge: boolean;
  readonly onSwitchSession: (cwd: string, file: string) => void | Promise<void>;
  snapshot: NavigationSnapshot;
  readonly emitter: ServiceEmitter;
  readonly actions: NavigationActionBus;
}

export type { BotTaskHandoffPayload, SettingsPageId, UiShellMode };

export type NavigationHubView = "scheduled" | "plugins" | `plugin:${string}`;

export type NavigationRoute =
  | { readonly kind: "home"; readonly workspace: string }
  | { readonly kind: "session"; readonly cwd: string; readonly file: string }
  | { readonly kind: "hub"; readonly view: NavigationHubView }
  | { readonly kind: "plugin-page"; readonly pageId: string };

export type SidebarUiCommand =
  | { readonly type: "pin" }
  | { readonly type: "close-preview" }
  | { readonly type: "toggle-request" }
  | { readonly type: "open-search" }
  | { readonly type: "focus-search" }
  | { readonly type: "set-search-active"; readonly active: boolean }
  | { readonly type: "set-search-query"; readonly query: string }
  | { readonly type: "clear-search" }
  | { readonly type: "close-popovers" };

export interface NavigationSnapshot {
  readonly shellMode: UiShellMode;
  readonly activeBotHandoff: BotTaskHandoffPayload | null;
  readonly handoffBannerText: string | null;
  readonly activeRoute: NavigationRoute;
  readonly hubView: NavigationHubView | null;
  readonly newTask: boolean;
  readonly draftMode: boolean;
  readonly settingsOpen: boolean;
  readonly settingsPage: SettingsPageId;
  readonly sidebarVisible: boolean;
  readonly sidebarWidth: number;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly toasts: readonly Toast[];
  readonly notifications: readonly AppNotification[];
  readonly extensionRequest: ExtensionUIRequest | null;
  readonly pendingExtensionCount: number;
  readonly extensionWidgets: Readonly<Record<string, string[]>>;
}

export interface NavigationServiceOptions {
  /** Optional hook invoked when navigating to a session route; defaults to `useAppStore.getState().switchSession`. */
  onSwitchSession?: (cwd: string, file: string) => void | Promise<void>;
}

export function routeKey(route: NavigationRoute): string {
  switch (route.kind) {
    case "home":
      return `home:${localPathKey(route.workspace)}`;
    case "session":
      return `session:${localPathKey(route.file)}`;
    case "hub":
      return `hub:${route.view}`;
    case "plugin-page":
      return `plugin-page:${route.pageId}`;
  }
}

export function normalizePluginPageId(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith("plugin:") ? trimmed.slice("plugin:".length) : trimmed;
}

/** Typed action & interceptor channel bus replacing `window` CustomEvents. */
export class NavigationActionBus {
  readonly settingsLeaveHandlers = new Set<(resume: () => void) => boolean>();
  readonly appQuitHandlers = new Set<() => void | Promise<void>>();
  readonly exportMarkdownHandlers = new Set<() => void | Promise<void>>();
  readonly botOpenSettingsHandlers = new Set<() => boolean | void>();
  readonly sidebarCommandHandlers = new Set<(command: SidebarUiCommand) => boolean | void>();
  sidebarSearchPending = false;

  async emitAsync(handlers: Set<() => void | Promise<void>>, label: string): Promise<boolean> {
    if (handlers.size === 0) return false;
    for (const handler of [...handlers]) {
      try {
        await handler();
      } catch (error) {
        console.error(`[qianji-service:navigationService] ${label} handler threw:`, error);
      }
    }
    return true;
  }

  emitCancelable<TArgs extends unknown[]>(
    handlers: Set<(...args: TArgs) => boolean | void>,
    label: string,
    ...args: TArgs
  ): boolean {
    let handled = false;
    for (const handler of [...handlers]) {
      try {
        if (handler(...args) === true) handled = true;
      } catch (error) {
        console.error(`[qianji-service:navigationService] ${label} handler threw:`, error);
      }
    }
    return handled;
  }

  clear(): void {
    this.settingsLeaveHandlers.clear();
    this.appQuitHandlers.clear();
    this.exportMarkdownHandlers.clear();
    this.botOpenSettingsHandlers.clear();
    this.sidebarCommandHandlers.clear();
    this.sidebarSearchPending = false;
  }
}

/**
 * Subscribe to the single native Tauri system tray bridge (`src-tauri/src/lib.rs`
 * dispatches `qianji:set-shell-mode`). Returns an unsubscribe callback.
 */
export function bindNativeShellModeListener(onMode: (mode: UiShellMode) => void): () => void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
    return () => undefined;
  }
  const onNativeShellMode = (event: Event) => {
    const detail = (event as CustomEvent<string>).detail;
    if (detail === "bot" || detail === "agent") {
      onMode(detail);
    }
  };
  window.addEventListener("qianji:set-shell-mode", onNativeShellMode);
  return () => window.removeEventListener("qianji:set-shell-mode", onNativeShellMode);
}
