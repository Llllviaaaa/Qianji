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
import { loadDraft, saveDraft } from "./draftStorage";
import type { BotTaskHandoffPayload } from "@qianji/protocol";

const activeKey = "bot:pending-return";
export function rememberHandoff(payload: BotTaskHandoffPayload | null): void {
  // Store just the return address for this window, never tool output or files.
  saveDraft(activeKey, payload?.mainSessionId ? JSON.stringify({
    id: payload.id, botId: payload.botId, returnSessionId: payload.returnSessionId, title: payload.title, mainSessionId: payload.mainSessionId,
  }) : "");
}

function restoreHandoff(): BotTaskHandoffPayload | null {
  const value = loadDraft(activeKey);
  if (!value) return null;
  try {
    const { id, botId, returnSessionId, title, mainSessionId } = JSON.parse(value);
    if (typeof id !== "string" || typeof title !== "string" || typeof mainSessionId !== "string"
      || (returnSessionId !== undefined && typeof returnSessionId !== "string")
      || !mainSessionId || (botId !== undefined && typeof botId !== "string")) return null;
    return { id, title, mainSessionId, ...(returnSessionId ? { returnSessionId } : {}), ...(botId ? { botId } : {}), summary: "", kindLabel: "任务", targetCwd: "" };
  } catch {
    return null;
  }
}

/** `snapshot` is a placeholder: the service computes the first one right after. */
export function createNavigationState(options?: NavigationServiceOptions): NavigationInternalState {
  const app = useAppStore.getState();
  const activeRoute: NavigationRoute = app.sessionFile === null
    ? { kind: "home", workspace: app.cwd }
    : { kind: "session", cwd: app.cwd, file: app.sessionFile };
  return {
    shellMode: app.settings?.uiShellMode === "bot" ? "bot" : "agent",
    syncedInitialSettingsMode: app.settings !== null,
    activeBotHandoff: restoreHandoff(),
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
