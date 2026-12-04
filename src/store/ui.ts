/** Dialogs the agent asks, toasts and notifications. */
import { respondToExtension } from "../lib/agent";
import { readStoredNotifications } from "../lib/notificationCenter";
import { sameLocalPath } from "../lib/pathIdentity";
import type { GetState, SetState, StoreContext } from "./context";
import type { UiSlice } from "./types";

export function createUiSlice(set: SetState, get: GetState, ctx: StoreContext): UiSlice {
  return {
    extensionRequest: null,
    pendingExtensionCount: 0,
    extensionStatuses: {},
    composerPrefill: null,
    toasts: [],
    notifications: readStoredNotifications(),
    answerExtension: async (response, requestId) => {
      const runtimeId = get().runtimeId;
      if (!runtimeId) return;
      const targetId = requestId ?? get().extensionRequest?.id;
      const taken = ctx.extensionQueues.take(runtimeId, targetId);
      let target = taken.target;
      let nextHead = taken.head;
      let nextCount = taken.count;
      // Fallback for tests or direct store state writes that set `extensionRequest`
      // without going through `handleEvent("ui-request")`.
      if (target === null) {
        const direct = get().extensionRequest;
        if (direct === null || (requestId !== undefined && requestId !== "" && direct.id !== requestId)) {
          return;
        }
        target = direct;
        nextHead = null;
        nextCount = 0;
      }
      set({ extensionRequest: nextHead, pendingExtensionCount: nextCount });
      ctx.updateRuntime(runtimeId, { extensionRequest: nextHead });
      await respondToExtension(runtimeId, target, response);
    },

    showToast: ctx.toast,

    addNotification: ctx.notices.addNotification,

    setViewedSession: (sessionFile) => {
      ctx.viewedSessionFile = sessionFile;
      if (!sessionFile || typeof document === "undefined" || !document.hasFocus()) return;
      ctx.notices.removeNotifications((notification) => sameLocalPath(notification.sessionFile, sessionFile));
    },

    markNotificationRead: (id) => {
      ctx.notices.removeNotifications((notification) => notification.id === id);
    },

    markAllNotificationsRead: () => {
      ctx.notices.removeNotifications(() => true);
    },

    dismissNotification: (id) => {
      ctx.notices.removeNotifications((notification) => notification.id === id);
    },
    clearComposerPrefill: () => set({ composerPrefill: null }),
    dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((item) => item.id !== id) })),
  };
}
