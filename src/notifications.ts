import { redactSensitiveText } from "@qianji/protocol";
import type { AppNotification, Toast } from "./types";
import {
  appendNotification,
  persistNotifications,
  type NotificationDraft,
} from "./lib/notificationCenter";
import type { NotificationPlan } from "./lib/eventNotifications";
import { bringWindowForward, flashTaskbar } from "./lib/windowAttention";

/** Toast and notification operations, kept out of the conversation module.
 *  The shell store still owns the fields so existing selectors keep working. */
export interface NoticeState {
  toasts: Toast[];
  notifications: AppNotification[];
}

export interface NoticeDeps {
  get: () => NoticeState & { settings: { notificationsEnabled: boolean; notifyOnApproval: boolean; notifyOnCompletion: boolean; notifyOnlyWhenUnfocused: boolean; notifyShowTaskName?: boolean; notifyOnInterrupt?: boolean; notifyApprovalSound?: boolean } | null };
  set: (partial: Partial<NoticeState> | ((state: NoticeState) => Partial<NoticeState>)) => void;
  dismissToast: (id: string) => void;
  sessionIsBeingViewed: (sessionFile: string | null) => boolean;
}

type NoticeApi = ReturnType<typeof createNotices>;
let active: NoticeApi | null = null;

/** Components that only need a toast call this. The shell store registers the implementation. */
export function showToast(message: string, kind: Toast["kind"] = "info") {
  active?.showToast(message, kind);
}

/** A desktop notification for something done while the window was in the background. */
export interface DesktopNotice {
  /** One per thing told about: a newer notice with the same id replaces the shown one. */
  readonly id: string;
  readonly title: string;
  readonly body: string;
  /** Runs after the window is brought forward when the notice is clicked. */
  readonly onClick?: () => void;
}

/** Shows `notice` if notifications are on and the window is not in front; says whether it did. */
export function notifyDesktop(notice: DesktopNotice): Promise<boolean> {
  return active?.desktop(notice) ?? Promise.resolve(false);
}

/** Asked once, when there is something to show: the desktop shell grants it without a prompt. */
async function notificationsAllowed(): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window)) return false;
  if (Notification.permission === "default") {
    try {
      await Notification.requestPermission();
    } catch {
      return false;
    }
  }
  return Notification.permission === "granted";
}

const inFront = () => typeof document !== "undefined" && document.visibilityState === "visible" && document.hasFocus();

export function createNotices(deps: NoticeDeps) {
  const systemNotifications = new Map<string, Notification>();

  const showToast = (message: string, kind: Toast["kind"] = "info") => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const safeMessage = redactSensitiveText(message);
    let added = false;
    deps.set((state) => {
      if (state.toasts.some((item) => item.kind === kind && item.message === safeMessage)) return state;
      added = true;
      return { toasts: [...state.toasts.slice(-3), { id, message: safeMessage, kind }] };
    });
    if (added) window.setTimeout(() => deps.dismissToast(id), 5500);
  };

  const closeSystemNotification = (id: string) => {
    systemNotifications.get(id)?.close();
    systemNotifications.delete(id);
  };

  const removeNotifications = (predicate: (notification: NotificationDraft) => boolean) => {
    const removedIds: string[] = [];
    deps.set((state) => {
      const notifications = state.notifications.filter((item) => {
        if (!predicate(item)) return true;
        removedIds.push(item.id);
        return false;
      });
      if (notifications.length === state.notifications.length) return state;
      persistNotifications(notifications);
      return { notifications };
    });
    removedIds.forEach(closeSystemNotification);
  };

  const addNotification = (notification: NotificationDraft): boolean => {
    if (deps.sessionIsBeingViewed(notification.sessionFile)) return false;
    let added = false;
    deps.set((state) => {
      const notifications = appendNotification(state.notifications, {
        ...notification,
        title: redactSensitiveText(notification.title),
        body: redactSensitiveText(notification.body),
      });
      if (notifications === state.notifications) return state;
      added = true;
      persistNotifications(notifications);
      return { notifications };
    });
    return added;
  };

  const show = (id: string, title: string, body: string, onClick?: () => void, silent?: boolean): boolean => {
    closeSystemNotification(id);
    let notification: Notification;
    try {
      notification = new Notification(redactSensitiveText(title), { body: redactSensitiveText(body), tag: id, ...(silent === undefined ? {} : { silent }) });
    } catch {
      // An embedded webview may expose Notification without supporting the constructor.
      return false;
    }
    systemNotifications.set(id, notification);
    notification.onclose = () => systemNotifications.delete(id);
    notification.onclick = () => {
      closeSystemNotification(id);
      void bringWindowForward().then(() => onClick?.());
    };
    return true;
  };

  const notify = async (plan: NotificationPlan) => {
    const settings = deps.get().settings;
    if (!settings?.notificationsEnabled) return;
    const interrupted = plan.draft.kind === "completion" && plan.draft.outcome !== "done";
    const enabled = plan.requiresApproval ? settings.notifyOnApproval
      : interrupted ? settings.notifyOnInterrupt ?? settings.notifyOnCompletion : settings.notifyOnCompletion;
    if (!enabled) return;
    if (settings.notifyOnlyWhenUnfocused && document.hasFocus()) return;
    if (!(await notificationsAllowed())) return;
    const body = settings.notifyShowTaskName && plan.draft.kind === "completion" ? plan.draft.body : plan.osBody;
    const silent = !plan.requiresApproval || !settings.notifyApprovalSound;
    if (show(plan.draft.id, plan.osTitle, body, undefined, silent)) void flashTaskbar();
  };

  const desktop = async (notice: DesktopNotice): Promise<boolean> => {
    const settings = deps.get().settings;
    if (!settings?.notificationsEnabled || !settings.notifyOnCompletion || inFront()) return false;
    if (!(await notificationsAllowed()) || inFront()) return false;
    if (!show(notice.id, notice.title, notice.body, notice.onClick)) return false;
    void flashTaskbar();
    return true;
  };

  const raise = (plan: NotificationPlan | null) => {
    if (!plan) return;
    if (addNotification(plan.draft)) {
      void notify(plan);
    }
  };

  const api = { showToast, addNotification, raise, removeNotifications, desktop };
  active = api;
  return api;
}
