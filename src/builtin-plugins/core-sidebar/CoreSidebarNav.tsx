/**
 * Sidebar navigation: New Session above the list column, and the panel entries
 * on the icon rail, then More. Every entry but the plugin hub can be taken off
 * the rail; More lists each of them once, with a pin that puts it on the rail or takes it off.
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
import { Check, Clock3, Ellipsis, LayoutGrid, Pin, Plus, Puzzle, SquarePen, Store } from "lucide-react";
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
      icon: <LayoutGrid size={15} strokeWidth={1.75} aria-hidden="true" />,
      fixed: true,
      active: activeHub === "plugins",
      open: leaveFor(() => navigationService?.navigate({ kind: "hub", view: "plugins" })),
    },
    {
      key: pageRowKey("scheduled"),
      order: -1,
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

/** An action, not a place: an icon beside the search field, with the shortcut in its tooltip. */
export function CoreSidebarNewSession({ ctx, cwd }: { readonly ctx?: Context; readonly cwd: string }) {
  const navigationService = useFrontendService("navigationService", ctx);
  const shortcut = useThemeState(ctx)?.shortcutNewChat || "Ctrl+Shift+N";

  return (
    <button
      type="button"
      className="pid-sidebar-compose"
      aria-label="新会话"
      title={`新建对话 (${shortcut})`}
      onClick={() => {
        navigationService?.emitSidebarCommand({ type: "close-popovers" });
        navigationService?.emitSidebarCommand({ type: "close-preview" });
        navigationService?.navigate({ kind: "home", workspace: cwd });
      }}
    >
      <SquarePen size={17} strokeWidth={1.75} aria-hidden="true" />
      <span>新建对话</span><kbd aria-hidden="true">{shortcut.replaceAll("+", " ")}</kbd>
    </button>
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
        <div className="pid-sidebar-row" data-entry={row.key}>
          <button
            type="button"
            className={`nav-item${row.pluginId === undefined ? "" : " pid-sidebar-plugin-nav-btn"}${row.active ? " active" : ""}`}
            aria-current={row.active ? "page" : undefined}
            data-qj-contributed-by={row.pluginId}
            title={row.label}
            aria-label={row.label}
            onClick={row.open}
          >
            {row.icon}
            <span className="pid-sidebar-plugin-nav-label">
              {row.key === pageRowKey("plugins") ? "插件" : row.key === pageRowKey("scheduled") ? "自动化" : row.label}
            </span>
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
        <Ellipsis size={16} strokeWidth={1.75} aria-hidden="true" />
        <span className="pid-sidebar-plugin-nav-label">更多</span>
      </button>
    </nav>
  );
}

/** Every entry but the plugin hub, each with its rail pin, then the two ways to get another plugin. */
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
  const ownEntries = ctx?.get("slots")?.registry.getListEntries("sidebar.nav") ?? [];
  const hostItems = switchable.map((row) => ({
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
        <RailPinButton rowKey={row.key} label={row.label} pinned={isSidebarPinned(choices, row.key)} />
      </div>
    ),
  }));
  const wrapEntry: RenderSlotOptions["wrapEntry"] = (entry, node) => {
    const key = navRowKey(entry);
    return (
      <div className="pid-sidebar-more-row">
        {/* The plugin's own button runs first; the click then closes the menu. */}
        <div className="pid-sidebar-more-own" onClick={onClose}>{node}</div>
        <RailPinButton rowKey={key} label={entry.meta?.label ?? entry.pluginId} pinned={isSidebarPinned(choices, key)} />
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
      {(switchable.length > 0 || ownEntries.length > 0) && <div className="sidebar-popover-separator" />}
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
    </div>
  );
}

/** Pins an entry to the icon rail, or takes it off; shown on hover, and always while pinned. */
function RailPinButton({ rowKey, label, pinned }: { readonly rowKey: string; readonly label: string; readonly pinned: boolean }) {
  const title = pinned ? `从图标栏移除：${label}` : `固定到图标栏：${label}`;
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={pinned}
      aria-label={title}
      title={pinned ? "从图标栏移除" : "固定到图标栏"}
      className="pid-rail-pin"
      onClick={(event) => {
        event.stopPropagation();
        setSidebarPin(rowKey, !pinned);
      }}
    >
      <Pin size={13} strokeWidth={1.75} aria-hidden="true" />
    </button>
  );
}
