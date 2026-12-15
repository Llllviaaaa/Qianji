import { sameLocalPath } from "@qianji/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell,
  Check,
  CheckCircle2,
  MessageCircleQuestion,
  Pin,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  useFrontendService,
  useNavigationState,
  useSessionState,
  useThemeState,
} from "@qianji/client";
import type {
  SidebarHeaderSlotProps,
  SlotComponentProps,
} from "@qianji/client-slots";
import {
  compactTimestamp,
} from "./sidebarHelpers";

function readIsNarrowViewport(): boolean {
  return typeof window !== "undefined" && window.innerWidth > 0 && window.innerWidth <= 760;
}

export function CoreSidebarHeader(props: SlotComponentProps<SidebarHeaderSlotProps, "root">) {
  const { ctx } = props;
  const navigationService = useFrontendService("navigationService", ctx);
  const navSnap = useNavigationState(ctx);
  const sessionSnap = useSessionState(ctx);
  const themeSnap = useThemeState(ctx);

  const [searchFocused, setSearchFocused] = useState(false);
  const [query, setQuery] = useState("");
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [isNarrow, setIsNarrow] = useState(readIsNarrowViewport);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const focusSearch = useCallback(() => {
    const focus = () => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(focus);
    } else {
      focus();
    }
  }, []);
  const updateQuery = useCallback((next: string) => {
    setQuery(next);
    navigationService?.emitSidebarCommand({ type: "set-search-query", query: next });
  }, [navigationService]);
  const closeSearch = useCallback(() => {
    updateQuery("");
    searchInputRef.current?.blur();
  }, [updateQuery]);

  const notifications = navSnap?.notifications ?? [];
  const sessions = sessionSnap?.sessions ?? [];
  const unreadCount = notifications.filter((item) => !item.read).length;
  const sidebarPinned = navSnap?.sidebarVisible ?? true;
  const isPreviewMode = !sidebarPinned || isNarrow;
  const toggleSidebarShortcut = themeSnap?.shortcutToggleSidebar || "Ctrl+B";

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onResize = () => setIsNarrow(readIsNarrowViewport());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Ctrl+K may have opened this list in order to search it.
  useEffect(() => {
    if (navigationService?.consumeSidebarSearchPending() === true) focusSearch();
  }, [focusSearch, navigationService]);

  useEffect(() => {
    navigationService?.emitSidebarCommand({ type: "set-search-active", active: searchFocused });
  }, [navigationService, searchFocused]);

  useEffect(() => {
    if (navigationService === undefined) return undefined;
    return navigationService.onSidebarCommand((command) => {
      switch (command.type) {
        case "focus-search":
          navigationService.consumeSidebarSearchPending();
          setNotificationsOpen(false);
          focusSearch();
          return true;
        case "clear-search":
          closeSearch();
          return true;
        case "close-popovers":
          closeSearch();
          setNotificationsOpen(false);
          return true;
        default:
          return false;
      }
    });
  }, [closeSearch, focusSearch, navigationService]);

  useEffect(() => {
    if (!notificationsOpen || typeof document === "undefined") return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target === null) return;
      if (notificationsOpen && target.closest("[data-sidebar-popover], .sidebar-search-actions") === null) {
        setNotificationsOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      if (notificationsOpen) {
        event.preventDefault();
        event.stopPropagation();
        setNotificationsOpen(false);
      }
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
      <div className="sidebar-search-row">
        <label className={`session-search sidebar-search-field${searchFocused ? " focused" : ""}`}>
          <Search size={14} strokeWidth={1.75} aria-hidden="true" />
          <input
            ref={searchInputRef}
            value={query}
            aria-label="搜索会话与项目"
            title={query !== "" ? `搜索：${query} (Ctrl+K)` : "搜索会话与项目 (Ctrl+K)"}
            placeholder="搜索会话与项目"
            onChange={(event) => updateQuery(event.target.value)}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setSearchFocused(false)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.stopPropagation();
              if (query !== "") updateQuery("");
              else event.currentTarget.blur();
            }}
          />
          {query !== "" ? (
            <button
              type="button"
              className="session-search-clear"
              aria-label="清空搜索"
              onClick={() => { updateQuery(""); searchInputRef.current?.focus(); }}
            >
              <X size={12} />
            </button>
          ) : (
            !searchFocused && <kbd className="session-search-hint" aria-hidden="true">Ctrl K</kbd>
          )}
        </label>

        <div className="sidebar-search-actions">
          {isPreviewMode && !isNarrow && (
            <button
              type="button"
              className="icon-button sidebar-pin-button"
              title={`固定侧栏 (${toggleSidebarShortcut})`}
              aria-label="固定侧栏"
              onClick={() => {
                navigationService?.emitSidebarCommand({ type: "pin" });
              }}
            >
              <Pin size={14} strokeWidth={1.75} />
            </button>
          )}
          {isPreviewMode && isNarrow && (
            <button
              type="button"
              className="icon-button sidebar-close-button"
              title="收起侧栏"
              aria-label="收起侧栏"
              onClick={() => {
                navigationService?.emitSidebarCommand({ type: "close-preview" });
              }}
            >
              <X size={14} strokeWidth={1.75} />
            </button>
          )}
          <button
            type="button"
            className={`icon-button notification-button ${notificationsOpen ? "active" : ""}`}
            title="通知"
            aria-label="通知"
            aria-expanded={notificationsOpen}
            onClick={() => {
              const next = !notificationsOpen;
              navigationService?.emitSidebarCommand({ type: "close-popovers" });
              setNotificationsOpen(next);
            }}
          >
            <Bell size={15} strokeWidth={1.7} />
            {unreadCount > 0 && <span className="notification-dot" />}
          </button>
        </div>
      </div>

      {notificationsOpen && (
        <div className="sidebar-popover sidebar-notifications" data-sidebar-popover="">
          <div className="sidebar-popover-heading">
            <strong>通知</strong>
            {unreadCount > 0 && (
              <button type="button" onClick={() => navigationService?.markAllNotificationsRead()} title="全部标为已读">
                <Check size={13} />
                全部已读
              </button>
            )}
          </div>
          {notifications.length === 0 ? (
            <div className="sidebar-notification-empty">暂无新通知</div>
          ) : (
            notifications.map((notification) => {
              const timeLabel = compactTimestamp(notification.createdAt);
              return (
                <div key={notification.id} className={`sidebar-notification-row${notification.read ? "" : " unread"}`}>
                  <button
                    type="button"
                    className="sidebar-notification-open"
                    onClick={() => {
                      setNotificationsOpen(false);
                      navigationService?.emitSidebarCommand({ type: "close-preview" });
                      navigationService?.markNotificationRead(notification.id);
                      const targetSession = notification.sessionFile
                        ? sessions.find((item) => sameLocalPath(item.file, notification.sessionFile))
                        : undefined;
                      if (targetSession !== undefined) {
                        navigationService?.navigate({ kind: "session", cwd: targetSession.cwd, file: targetSession.file });
                      } else if (notification.cwd) {
                        navigationService?.navigate({ kind: "home", workspace: notification.cwd });
                      } else {
                        navigationService?.showToast("该会话已不存在", "info");
                      }
                    }}
                  >
                    <span className={`sidebar-notification-icon ${notification.kind}`}>
                      {notification.kind === "completion" ? <CheckCircle2 size={15} /> : notification.kind === "approval" ? <ShieldCheck size={15} /> : <MessageCircleQuestion size={15} />}
                    </span>
                    <span className="sidebar-notification-copy">
                      <strong>
                        <span>{notification.title}</span>
                        {timeLabel !== "" && <span className="sidebar-notification-time">{timeLabel}</span>}
                      </strong>
                      <small>{notification.body}</small>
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
