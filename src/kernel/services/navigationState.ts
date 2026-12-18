/**
 * The `navigationService` state on construction: the route the app store is
 * on, the stored sidebar layout and empty history.
 */
import {
  readStoredSidebarPinned,
  readStoredSize,
  SIDEBAR_BOUNDS,
  SIDEBAR_WIDTH_KEY,
} from "../../lib/panelLayout";
import { useAppStore } from "../../store";
import {
  NavigationActionBus,
  type NavigationInternalState,
  type NavigationRoute,
  type NavigationServiceOptions,
  type NavigationSnapshot,
} from "./navigationTypes";
import { ServiceEmitter } from "./shared";

/** `snapshot` is a placeholder: the service computes the first one right after. */
export function createNavigationState(options?: NavigationServiceOptions): NavigationInternalState {
  const app = useAppStore.getState();
  const activeRoute: NavigationRoute = app.sessionFile === null
    ? { kind: "home", workspace: app.cwd }
    : { kind: "session", cwd: app.cwd, file: app.sessionFile };
  return {
    shellMode: app.settings?.uiShellMode === "bot" ? "bot" : "agent",
    syncedInitialSettingsMode: app.settings !== null,
    activeBotHandoff: null,
    handoffBannerText: null,
    handoffBannerTimer: null,
    activeRoute,
    hubView: null,
    draftMode: app.sessionFile === null,
    settingsOpen: false,
    settingsPage: "general",
    sidebarVisible: readStoredSidebarPinned(),
    sidebarWidth: typeof window !== "undefined"
      ? readStoredSize(SIDEBAR_WIDTH_KEY, SIDEBAR_BOUNDS)
      : SIDEBAR_BOUNDS.fallback,
    backStack: [],
    forwardStack: [],
    forwardingShellBridge: false,
    onSwitchSession: options?.onSwitchSession
      ?? ((cwd, file) => useAppStore.getState().switchSession(cwd, file)),
    snapshot: null as unknown as NavigationSnapshot,
    emitter: new ServiceEmitter("navigationService"),
    actions: new NavigationActionBus(),
  };
}
