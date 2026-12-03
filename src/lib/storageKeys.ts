/**
 * Canonical `localStorage` / `sessionStorage` keys shared across the renderer
 * runtime, stores, bootstrap hooks, and frontend Cordis services.
 */
export const STORAGE_KEYS = {
  lastWorkspace: "qianji:last-workspace",
  activeRuntime: "qianji:active-runtime",
  lastTask: "qianji:last-task",
  workspacePanelWidth: "qianji:workspace-panel-width",
  bottomPanelHeight: "qianji:bottom-panel-height",
  sidebarWidth: "qianji:sidebar-width:v2",
  sidebarPinned: "qianji:sidebar-pinned:v1",
  legacyWorkspacePanelWidthV8: "qianji:workspace-panel-width:v8",
  legacyBottomPanelHeightV1: "qianji:bottom-panel-height:v1",
  webSettings: "qianji:settings:v1",
  projectEditors: "qianji:project-editors:v1",
  modelCatalog: "qianji:model-catalog:v1",
  notifications: "qianji:notifications:v1",
  safeMode: "qianji:safe-mode",
  slotOverrides: "qianji:slot-overrides",
} as const;

export type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

/** Clear persisted active runtime & last-task pointers (e.g. after archiving or deleting the active session). */
export function clearPersistedTaskState(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEYS.activeRuntime);
    window.localStorage.removeItem(STORAGE_KEYS.lastTask);
  } catch {
    // Ignore storage write errors in restricted webviews.
  }
}
