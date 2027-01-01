import { redactSensitiveText, sameLocalPath, sessionTitlePreview } from "@qianji/protocol";
import { useEffect, useState } from "react";
import { Bell, Check, CheckCircle2, CircleAlert, CircleStop, MessageCircleQuestion, ShieldCheck, X } from "lucide-react";
import { useFrontendService, useNavigationState, useSessionState } from "@qianji/client";
import type { Context } from "@deepseek-ai/cordis";
import { compactTimestamp } from "./sidebarHelpers";

/**
 * The notification bell, one icon in the rail (as in Orca) with its list opening beside the rail.
 * It lives in the rail rather than in the list column so it is there whether the list is open or
 * folded, and so the search field above the list is only a search field.
 */
export function CoreSidebarNotifications({ ctx }: { readonly ctx?: Context }) {
  const navigationService = useFrontendService("navigationService", ctx);
  const navSnap = useNavigationState(ctx);
  const sessionSnap = useSessionState(ctx);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [attentionOnly, setAttentionOnly] = useState(false);

  const notifications = navSnap?.notifications ?? [];
  const sessions = sessionSnap?.sessions ?? [];
  const unreadCount = notifications.filter((item) => !item.read).length;
  const attention = notifications.filter((item) => !item.read && (
    item.kind === "approval" || item.kind === "question" ||
    item.outcome === "error" || item.outcome === "max-turns" || item.outcome === "unknown"
  ));
  const visible = attentionOnly ? attention : notifications;

  // Other popovers and Ctrl+K close it. It only observes: it never claims the command, so the
  // list column's own handlers (search, popovers) still run.
  useEffect(() => {
    if (navigationService === undefined) return undefined;
    return navigationService.onSidebarCommand((command) => {
      if (command.type === "focus-search" || command.type === "close-popovers") setNotificationsOpen(false);
      return false;
    });
  }, [navigationService]);

  useEffect(() => {
    if (!notificationsOpen || typeof document === "undefined") return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target === null) return;
      if (target.closest("[data-sidebar-popover], .notification-button") === null) setNotificationsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      setNotificationsOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [notificationsOpen]);

  return (
    <>
      <button
        type="button"
        className={`nav-item notification-button${notificationsOpen ? " active" : ""}`}
        title="通知"
        aria-label="通知"
        aria-expanded={notificationsOpen}
        onClick={() => {
          const next = !notificationsOpen;
          navigationService?.emitSidebarCommand({ type: "close-popovers" });
          setAttentionOnly(false);
          setNotificationsOpen(next);
        }}
      >
        <Bell size={15} strokeWidth={1.75} aria-hidden="true" />
        <span className="pid-sidebar-plugin-nav-label">通知</span>
        {unreadCount > 0 && <span className="notification-dot" />}
      </button>

    {notificationsOpen && (
      <div className="sidebar-popover sidebar-notifications" data-sidebar-popover="">
        <div className="sidebar-popover-heading">
          <strong>{attentionOnly ? "需关注 " + attention.length : "通知"}</strong>
          {(attentionOnly || attention.length > 0) && (
            <button type="button" onClick={() => setAttentionOnly(!attentionOnly)}>
              {attentionOnly ? "显示全部 " + notifications.length : "需关注 " + attention.length}
            </button>
          )}
          {!attentionOnly && unreadCount > 0 && (
            <button type="button" onClick={() => navigationService?.markAllNotificationsRead()} title="全部标为已读">
              <Check size={13} />
              全部已读
            </button>
          )}
        </div>
        {visible.length === 0 ? (
          <div className="sidebar-notification-empty">{attentionOnly ? "暂无需要关注的通知" : "暂无新通知"}</div>
        ) : (
          visible.map((notification) => {
            const timeLabel = compactTimestamp(notification.createdAt);
            const targetSession = notification.sessionFile
              ? sessions.find((item) => sameLocalPath(item.file, notification.sessionFile))
              : undefined;
            const body = notification.body ||
              (targetSession && redactSensitiveText(sessionTitlePreview(targetSession)).slice(0, 120)) ||
              "打开对话查看详情。";
            const stopped = notification.outcome === "aborted";
            const incomplete = notification.outcome !== undefined && notification.outcome !== "done";
            const tone = notification.outcome === "error" ? "danger" : "warning";
            return (
              <div key={notification.id} className={`sidebar-notification-row${notification.read ? "" : " unread"}`} data-outcome={notification.outcome}>
                <button
                  type="button"
                  className="sidebar-notification-open"
                  onClick={() => {
                    setNotificationsOpen(false);
                    navigationService?.emitSidebarCommand({ type: "close-preview" });
                    navigationService?.markNotificationRead(notification.id);
                    if (targetSession !== undefined) {
                      navigationService?.navigate({ kind: "session", cwd: targetSession.cwd, file: targetSession.file });
                    } else if (notification.cwd) {
                      navigationService?.navigate({ kind: "home", workspace: notification.cwd });
                    } else {
                      navigationService?.showToast("该会话已不存在", "info");
                    }
                  }}
                >
                  <span className={`sidebar-notification-icon ${incomplete ? "incomplete" : notification.kind}`}>
                    {stopped ? <CircleStop size={15} color="var(--qj-text-muted)" />
                      : incomplete ? <CircleAlert size={15} color={`var(--qj-status-${tone})`} />
                      : notification.kind === "completion" ? <CheckCircle2 size={15} />
                      : notification.kind === "approval" ? <ShieldCheck size={15} /> : <MessageCircleQuestion size={15} />}
                  </span>
                  <span className="sidebar-notification-copy">
                    <strong>
                      <span>{notification.title}</span>
                      {timeLabel !== "" && <span className="sidebar-notification-time"> · {timeLabel}</span>}
                    </strong>
                    <small>{body}</small>
                  </span>
                </button>
                <button type="button" className="sidebar-notification-dismiss" title="移除通知" aria-label="移除通知" onClick={() => navigationService?.dismissNotification(notification.id)}>
                  <X size={13} />
                </button>
              </div>
            );
          })
        )}
      </div>
    )}
    </>
  );
}
