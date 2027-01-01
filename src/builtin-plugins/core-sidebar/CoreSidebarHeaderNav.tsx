import { useCallback, useEffect, useRef, useState } from "react";
import { Pin, Search, X } from "lucide-react";
import {
  useFrontendService,
  useNavigationState,
  useThemeState,
} from "@qianji/client";
import type {
  SidebarHeaderSlotProps,
  SlotComponentProps,
} from "@qianji/client-slots";
import { handleSidebarSearchKey } from "./sidebarSearch";

function readIsNarrowViewport(): boolean {
  return typeof window !== "undefined" && window.innerWidth > 0 && window.innerWidth <= 760;
}

export function CoreSidebarHeader(props: SlotComponentProps<SidebarHeaderSlotProps, "root">) {
  const { ctx } = props;
  const navigationService = useFrontendService("navigationService", ctx);
  const navSnap = useNavigationState(ctx);
  const themeSnap = useThemeState(ctx);

  const [searchFocused, setSearchFocused] = useState(false);
  const [query, setQuery] = useState("");
  const [isNarrow, setIsNarrow] = useState(readIsNarrowViewport);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchOrigin = useRef<HTMLElement | null>(null);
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
    searchOrigin.current = null;
    updateQuery("");
    searchInputRef.current?.blur();
  }, [updateQuery]);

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
          focusSearch();
          return true;
        case "clear-search":
          closeSearch();
          return true;
        case "close-popovers":
          closeSearch();
          return true;
        default:
          return false;
      }
    });
  }, [closeSearch, focusSearch, navigationService]);

  return (
    <>
      <div className="sidebar-search-row">
        <label className={`session-search sidebar-search-field${searchFocused ? " focused" : ""}`}>
          <Search size={14} strokeWidth={1.75} aria-hidden="true" />
          <input
            ref={searchInputRef}
            data-sidebar-query=""
            value={query}
            aria-label="搜索会话与项目"
            title={query !== "" ? `搜索：${query} (Ctrl+K)` : "搜索会话与项目 (Ctrl+K)"}
            placeholder={searchFocused || query ? "搜索会话与项目" : "搜索"}
            onChange={(event) => updateQuery(event.target.value)}
            onFocus={(event) => {
              // Refining a search from a result must keep the original typing position.
              const from = event.relatedTarget;
              if (from instanceof HTMLElement && !from.closest('[data-slot="sidebar"]')) {
                searchOrigin.current = from;
              }
              setSearchFocused(true);
            }}
            onBlur={() => setSearchFocused(false)}
            onKeyDown={(event) => {
              handleSidebarSearchKey(event);
              if (event.key !== "Escape" || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
              event.preventDefault();
              event.stopPropagation();
              if (query !== "") updateQuery("");
              else {
                const origin = searchOrigin.current;
                closeSearch();
                if (isPreviewMode) navigationService?.emitSidebarCommand({ type: "close-preview" });
                if (origin?.isConnected) origin.focus({ preventScroll: true });
              }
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
        </div>
      </div>
    </>
  );
}
