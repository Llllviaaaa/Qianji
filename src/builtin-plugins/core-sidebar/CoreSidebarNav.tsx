/**
 * Sidebar navigation: New Session above the list column, and the panel entries
 * on the icon rail, then More. Every entry but the plugin hub can be taken off
 * the rail; More lists those and holds the switches.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { Boxes, Check, Clock3, LayoutGrid, Plus, Puzzle, Store } from "lucide-react";
import { useFrontendService, useNavigationState, useThemeState } from "@qianji/client";
import type { BoundRenderSlotFn, RenderSlotOptions, SidebarNavSlotProps } from "@qianji/client-slots";
import type { Context } from "@deepseek-ai/cordis";
import {
  isSidebarPinned,
  listSidebarPages,
  navRowKey,
  pageRowKey,
  setSidebarPin,
  useSidebarPins,
} from "./sidebarPins";
import { useClampedPopover, type SidebarMenuPlacement } from "./sidebarPopover";

const CREATE_PLUGIN_PROMPT = "帮我做一个千机插件，在左侧栏加一个入口。我想要的功能是：";

interface PanelRow {
  readonly key: string;
  readonly order: number;
  readonly label: string;
  readonly icon: ReactNode;
  readonly pluginId?: string;
  /** The plugin hub cannot be unpinned. */
  readonly fixed?: boolean;
  readonly active: boolean;
  readonly open: () => void;
}

/** Whether the stage shows the Bot; a remembered Bot mode without the Bot plugin does not. */
export function useBotStageOpen(ctx: Context | undefined): boolean {
  const mode = useNavigationState(ctx)?.shellMode;
  const registry = ctx?.get("slots")?.registry;
  return mode === "bot" && (registry?.getFactoryCandidates("bot.stage").length ?? 0) > 0;
}

/** The rows the host draws: its own two panels and every named plugin page. */
function usePanelRows(ctx: Context | undefined): readonly PanelRow[] {
  const navigationService = useFrontendService("navigationService", ctx);
  const hubView = useNavigationState(ctx)?.hubView ?? null;
  const settingsOpen = useNavigationState(ctx)?.settingsOpen ?? false;
  const botStage = useBotStageOpen(ctx);
  // A page left open behind the Bot stage or settings is not the current one.
  const activeHub = botStage || settingsOpen ? null : hubView;
  const registry = ctx?.get("slots")?.registry;
  const subscribeSlots = useCallback(
    (listener: () => void) => registry?.subscribe(listener) ?? (() => undefined),
    [registry],
  );
  const slotsVersion = () => registry?.getVersion() ?? 0;
  useSyncExternalStore(subscribeSlots, slotsVersion, slotsVersion);

  const leaveFor = (go: () => void) => () => {
    navigationService?.emitSidebarCommand({ type: "close-popovers" });
    navigationService?.emitSidebarCommand({ type: "close-preview" });
    go();
  };
  return [
    {
      key: pageRowKey("plugins"),
      order: 0,
      label: "扩展插件",
      icon: <Boxes size={15} strokeWidth={1.75} aria-hidden="true" />,
      fixed: true,
      active: activeHub === "plugins",
      open: leaveFor(() => navigationService?.navigate({ kind: "hub", view: "plugins" })),
    },
    {
      key: pageRowKey("scheduled"),
      order: 10,
      label: "定时任务",
      icon: <Clock3 size={15} strokeWidth={1.75} aria-hidden="true" />,
      active: activeHub === "scheduled",
      open: leaveFor(() => navigationService?.navigate({ kind: "hub", view: "scheduled" })),
    },
    ...listSidebarPages(registry).map((page): PanelRow => ({
      key: pageRowKey(page.id),
      order: page.order,
      label: page.label,
      icon: page.icon ?? <Puzzle size={15} strokeWidth={1.75} aria-hidden="true" />,
      pluginId: page.pluginId,
      active: activeHub === `plugin:${page.id}`,
      open: leaveFor(() => navigationService?.openPluginPage(page.id)),
    })),
  ];
}

export function CoreSidebarNewSession({ ctx, cwd }: { readonly ctx?: Context; readonly cwd: string }) {
  const navigationService = useFrontendService("navigationService", ctx);
  const navSnap = useNavigationState(ctx);
  const botStage = useBotStageOpen(ctx);
  const shortcut = useThemeState(ctx)?.shortcutNewChat || "Ctrl+Shift+N";
  const active = !botStage && (navSnap?.newTask ?? true) && (navSnap?.hubView ?? null) === null;

  return (
    <div className="pid-sidebar-new-session">
      <button
        type="button"
        className={`nav-item dsh-claude-new-session ${active ? "active" : ""}`}
        onClick={() => {
          navigationService?.emitSidebarCommand({ type: "close-popovers" });
          navigationService?.emitSidebarCommand({ type: "close-preview" });
          navigationService?.navigate({ kind: "home", workspace: cwd });
        }}
      >
        <Plus size={15} strokeWidth={1.85} aria-hidden="true" />
        <span className="dsh-claude-new-session-label">新会话</span>
        <span className="dsh-claude-new-session-shortcut" aria-hidden="true">{shortcut}</span>
      </button>
    </div>
  );
}

export function CoreSidebarNavList({
  ctx,
  renderSlot,
  slotProps,
  moreOpen,
  onToggleMore,
}: {
  readonly ctx?: Context;
  readonly renderSlot: BoundRenderSlotFn;
  readonly slotProps: SidebarNavSlotProps;
  readonly moreOpen: boolean;
  readonly onToggleMore: (event: ReactMouseEvent<HTMLButtonElement>) => void;
}) {
  const rows = usePanelRows(ctx);
  const choices = useSidebarPins();
  const hostItems = rows
    .filter((row) => row.fixed === true || isSidebarPinned(choices, row.key))
    .map((row) => ({
      key: row.key,
      order: row.order,
      node: (
        <div className="pid-sidebar-row">
          <button
            type="button"
            className={`nav-item${row.pluginId === undefined ? "" : " pid-sidebar-plugin-nav-btn"}${row.active ? " active" : ""}`}
            aria-current={row.active ? "page" : undefined}
            data-qj-contributed-by={row.pluginId}
            title={row.label}
            onClick={row.open}
          >
            {row.icon}
            <span className="pid-sidebar-plugin-nav-label">{row.label}</span>
          </button>
        </div>
      ),
    }));
  // A row the plugin draws stays mounted while unpinned, so the entry keeps running.
  const wrapEntry: RenderSlotOptions["wrapEntry"] = (entry, node) => {
    return (
      <div className="pid-sidebar-row pid-rail-own" hidden={!isSidebarPinned(choices, navRowKey(entry))} title={entry.meta?.label}>
        {node}
        {/* Shown by the stylesheet when the plugin's row draws no icon of its own. */}
        <Puzzle className="pid-rail-fallback" size={15} strokeWidth={1.75} aria-hidden="true" />
      </div>
    );
  };

  return (
    <nav className="sidebar-main-nav" aria-label="主导航">
      {renderSlot("sidebar.nav", slotProps, { hostItems, wrapEntry })}
      <button
        type="button"
        className="nav-item pid-sidebar-more-btn"
        aria-haspopup="menu"
        aria-expanded={moreOpen}
        data-sidebar-menu-trigger=""
        title="更多"
        onClick={onToggleMore}
      >
        <LayoutGrid size={15} strokeWidth={1.75} aria-hidden="true" />
        <span className="pid-sidebar-plugin-nav-label">更多</span>
      </button>
    </nav>
  );
}

/** Entries off the rail, the two ways to get another plugin, then the rail switches. */
export function CoreSidebarMoreMenu({
  ctx,
  renderSlot,
  slotProps,
  placement,
  onClose,
}: {
  readonly ctx?: Context;
  readonly renderSlot: BoundRenderSlotFn;
  readonly slotProps: SidebarNavSlotProps;
  readonly placement: SidebarMenuPlacement;
  readonly onClose: () => void;
}) {
  const navigationService = useFrontendService("navigationService", ctx);
  const composerService = useFrontendService("composerService", ctx);
  const menuRef = useRef<HTMLDivElement>(null);
  useClampedPopover(menuRef, placement, onClose);
  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, []);
  // The other menus' triggers are exempt from the outside-click close; they still replace this menu.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const trigger = event.target instanceof Element ? event.target.closest("[data-sidebar-menu-trigger]") : null;
      if (trigger !== null && !trigger.classList.contains("pid-sidebar-more-btn")) onClose();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [onClose]);
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const opener = menu?.parentElement?.querySelector<HTMLButtonElement>(".pid-sidebar-more-btn");
    return () => {
      if (menu?.contains(document.activeElement)) opener?.focus();
    };
  }, []);

  const choices = useSidebarPins();
  const switchable = usePanelRows(ctx).filter((row) => row.fixed !== true);
  const unpinned = switchable.filter((row) => !isSidebarPinned(choices, row.key));
  const ownEntries = ctx?.get("slots")?.registry.getListEntries("sidebar.nav") ?? [];
  const unpinnedOwnRows = ownEntries.some((entry) => !isSidebarPinned(choices, navRowKey(entry)));
  const switches = [
    ...switchable.map((row) => ({ key: row.key, label: row.label })),
    ...ownEntries.map((entry) => ({ key: navRowKey(entry), label: entry.meta?.label ?? entry.pluginId })),
  ];
  const hostItems = unpinned.map((row) => ({
    key: row.key,
    order: row.order,
    node: (
      <div className="pid-sidebar-more-row">
        <button
          type="button"
          role="menuitem"
          className="pid-sidebar-more-item"
          aria-current={row.active ? "page" : undefined}
          onClick={() => {
            onClose();
            row.open();
          }}
        >
          {row.icon}
          <span className="pid-sidebar-plugin-nav-label">{row.label}</span>
          {row.active && <Check size={14} aria-hidden="true" />}
        </button>
      </div>
    ),
  }));
  const wrapEntry: RenderSlotOptions["wrapEntry"] = (entry, node) => {
    if (isSidebarPinned(choices, navRowKey(entry))) return null;
    return (
      <div className="pid-sidebar-more-row">
        {/* The plugin's own button runs first; the click then closes the menu. */}
        <div className="pid-sidebar-more-own" onClick={onClose}>{node}</div>
      </div>
    );
  };

  const moveFocus = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
    const step = event.key === "ArrowDown" ? 1 : -1;
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(at + step + items.length) % items.length]?.focus();
  };

  return (
    <div
      ref={menuRef}
      className="sidebar-popover pid-sidebar-more-menu"
      role="menu"
      aria-label="更多"
      data-sidebar-popover=""
      tabIndex={-1}
      style={{ top: placement.top }}
      onKeyDown={moveFocus}
      data-testid="sidebar-more-menu"
    >
      {renderSlot("sidebar.nav", slotProps, { hostItems, wrapEntry })}
      {(unpinned.length > 0 || unpinnedOwnRows) && <div className="sidebar-popover-separator" />}
      <button
        type="button"
        role="menuitem"
        className="pid-sidebar-more-item"
        onClick={() => {
          onClose();
          navigationService?.navigate({ kind: "hub", view: "plugins" });
        }}
      >
        <Store size={15} strokeWidth={1.75} aria-hidden="true" />
        <span className="pid-sidebar-plugin-nav-label">浏览更多插件</span>
      </button>
      <button
        type="button"
        role="menuitem"
        className="pid-sidebar-more-item"
        onClick={() => {
          onClose();
          navigationService?.navigate({ kind: "home", workspace: slotProps.cwd ?? "" });
          // The request is drafted, never sent; an existing draft is kept.
          const draft = composerService?.getDraft() ?? "";
          composerService?.setDraft(draft === "" ? CREATE_PLUGIN_PROMPT : `${draft}\n\n${CREATE_PLUGIN_PROMPT}`);
          composerService?.focusInput();
        }}
      >
        <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
        <span className="pid-sidebar-plugin-nav-label">创建你的插件</span>
      </button>
      {switches.length > 0 && (
        <>
          <div className="sidebar-popover-separator" />
          <div className="pid-rail-switch-caption" role="presentation">图标栏显示</div>
          {switches.map(({ key, label }) => {
            const shown = isSidebarPinned(choices, key);
            return (
              <button
                key={key}
                type="button"
                role="menuitemcheckbox"
                aria-checked={shown}
                aria-label={`在图标栏显示：${label}`}
                className="pid-sidebar-more-item pid-rail-switch"
                onClick={() => setSidebarPin(key, !shown)}
              >
                <span className="pid-rail-switch-check">{shown && <Check size={14} aria-hidden="true" />}</span>
                <span className="pid-sidebar-plugin-nav-label">{label}</span>
              </button>
            );
          })}
        </>
      )}
    </div>
  );
}
