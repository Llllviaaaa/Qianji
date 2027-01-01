import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from "react";
import { Settings } from "lucide-react";
import {
  useFrontendService,
  useNavigationState,
  useSessionState,
  useThemeState,
  useWorkspaceState,
} from "@qianji/client";
import {
  type CoreShellSidebarProps,
  type SidebarFooterSlotProps,
  type SlotComponentProps,
} from "@qianji/client-slots";
import { CoreSidebarMoreMenu, CoreSidebarNewSession, useBotStageOpen } from "./CoreSidebarNav";
import { CoreSidebarRail } from "./CoreSidebarRail";
import type { SidebarMenuPlacement } from "./sidebarPopover";
import { bindSidebarScroll } from "./sidebarScroll";

const NOOP_UNSUB = (): void => undefined;

export function CoreSidebarFooter(props: SlotComponentProps<SidebarFooterSlotProps, "root">) {
  const { ctx } = props;
  const navigationService = useFrontendService("navigationService", ctx);
  const themeSnap = useThemeState(ctx);
  const settingsShortcut = themeSnap?.shortcutSettings || "Ctrl+,";
  const settingsOpen = useNavigationState(ctx)?.settingsOpen ?? false;

  const handleOpenSettings = () => {
    navigationService?.emitSidebarCommand({ type: "close-popovers" });
    navigationService?.emitSidebarCommand({ type: "close-preview" });
    if (props.onOpenSettings !== undefined) {
      props.onOpenSettings("general");
    } else {
      navigationService?.openSettings("general");
    }
  };

  return (
    <div className="sidebar-footer codex-footer">
      <button
        type="button"
        className={`footer-account dsh-claude-account-btn${settingsOpen ? " active" : ""}`}
        aria-current={settingsOpen ? "page" : undefined}
        onClick={handleOpenSettings}
        title={settingsShortcut ? `设置 (${settingsShortcut})` : "设置"}
        aria-label="设置"
      >
        <Settings size={15} strokeWidth={1.7} aria-hidden="true" />
        <span className="dsh-claude-account-user">设置</span>
        {settingsShortcut !== "" && (
          <span className="sidebar-footer-shortcut" aria-hidden="true">
            {settingsShortcut}
          </span>
        )}
      </button>
    </div>
  );
}

type CoreSidebarRootProps = SlotComponentProps<CoreShellSidebarProps, "root">;

/** The list column beside the rail: brand, New Session, the Bot, then workspaces. */
function CoreSidebarList({
  ctx,
  renderSlot,
  renderFactory,
  preview,
  showBots,
}: Pick<CoreSidebarRootProps, "ctx" | "renderSlot" | "renderFactory"> & { readonly preview: boolean; readonly showBots: boolean }) {
  const navigation = useFrontendService("navigationService", ctx);
  const sessionSnap = useSessionState(ctx);
  const workspaceSnap = useWorkspaceState(ctx);
  const botStage = useBotStageOpen(ctx);

  const cwd = workspaceSnap?.cwd ?? sessionSnap?.cwd ?? "";
  const sessionFile = sessionSnap?.sessionFile ?? null;
  const hasPluginSections = (ctx?.slots?.registry.getEntries("sidebar.sections").length ?? 0) > 0;

  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => (scrollRef.current === null ? undefined : bindSidebarScroll(scrollRef.current)), []);

  return (
    <aside
      className={`sidebar codex-sidebar${preview ? " sidebar-hover-preview" : ""}`}
      data-slot="sidebar"
      data-sidebar-mode={preview ? "preview" : "pinned"}
    >
      {preview && <div className="pid-sidebar-top">
        <CoreSidebarNewSession ctx={ctx} cwd={cwd} />
        {renderSlot("sidebar.header", { cwd, onNewTask: () => navigation?.navigate({ kind: "home", workspace: cwd }) })}
      </div>}

      {/* One viewport: the Bot scrolls away first, then the session list scrolls. */}
      <div ref={scrollRef} className="pid-sidebar-scroll-area">
        <div className="qj-roster-section" hidden={!showBots}>
          {renderFactory("bot.rail", { active: botStage })}
        </div>

        <div className="pid-sidebar-region">
          {renderSlot("sidebar.threads", {
            cwd,
            activeSessionFile: sessionFile,
          })}

          {hasPluginSections && (
            <div className="pid-sidebar-plugin-slot" data-slot="sidebar-plugins">
              {renderSlot("sidebar.sections", { cwd, sessionFile })}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

export function CoreSidebarRoot(props: CoreSidebarRootProps) {
  const { renderSlot, renderFactory, ctx } = props;
  const navigationService = useFrontendService("navigationService", ctx);
  const navSnap = useNavigationState(ctx);
  const sessionSnap = useSessionState(ctx);
  const workspaceSnap = useWorkspaceState(ctx);

  const slotsRegistry = ctx?.slots?.registry;
  const subscribeSlots = useCallback(
    (listener: () => void) => (slotsRegistry === undefined ? NOOP_UNSUB : slotsRegistry.subscribe(listener)),
    [slotsRegistry],
  );
  const getSlotsVersion = useCallback(
    () => (slotsRegistry === undefined ? 0 : slotsRegistry.getVersion()),
    [slotsRegistry],
  );
  useSyncExternalStore(subscribeSlots, getSlotsVersion, getSlotsVersion);

  const cwd = workspaceSnap?.cwd ?? sessionSnap?.cwd ?? "";
  const sessionFile = sessionSnap?.sessionFile ?? null;
  const navProps = { cwd, sessionFile, activeView: navSnap?.hubView ?? null };
  const listOpen = props.listOpen ?? true;
  const preview = listOpen && props.visible === false;

  const botStage = useBotStageOpen(ctx);
  const canShowBots = (slotsRegistry?.getFactoryCandidates("bot.rail").length ?? 0) > 0;
  const [roster, setRoster] = useState<boolean | null>(() => {
    try {
      const saved = window.sessionStorage.getItem("qianji.sidebar.roster");
      return saved === null ? null : saved === "open";
    } catch { return null; }
  });
  const showBots = roster ?? botStage;
  const [moreAt, setMoreAt] = useState<SidebarMenuPlacement | null>(null);
  const closeMore = useCallback(() => setMoreAt(null), []);
  useEffect(() => navigationService?.onSidebarCommand((command) => {
    if (command.type === "close-popovers") setMoreAt(null);
    return false;
  }), [navigationService]);
  const toggleMore = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (moreAt !== null) return closeMore();
    const button = event.currentTarget.getBoundingClientRect();
    const host = event.currentTarget.closest(".pid-shell-sidebar")?.getBoundingClientRect();
    navigationService?.emitSidebarCommand({ type: "close-popovers" });
    setMoreAt({ top: Math.round(button.top - (host?.top ?? 0)) });
  };

  return (
    <div
      className="pid-shell-sidebar"
      data-core-plugin="core-sidebar"
      data-list-state={preview ? "preview" : listOpen ? "docked" : "closed"}
    >
      <CoreSidebarRail
        ctx={ctx}
        header={listOpen && !preview && <div className="pid-sidebar-top">
          <CoreSidebarNewSession ctx={ctx} cwd={cwd} />
          {renderSlot("sidebar.header", { cwd, onNewTask: () => navigationService?.navigate({ kind: "home", workspace: cwd }) })}
        </div>}
        showBots={showBots}
        onToggleBots={canShowBots ? () => {
          if (!listOpen) navigationService?.emitSidebarCommand({ type: "toggle-request" });
          const open = !listOpen || !showBots;
          setRoster(open);
          try { window.sessionStorage.setItem("qianji.sidebar.roster", open ? "open" : "closed"); }
          catch { /* The disclosure still works when storage is unavailable. */ }
        } : undefined}
        renderSlot={renderSlot}
        slotProps={navProps}
        moreOpen={moreAt !== null}
        onToggleMore={toggleMore}
      >
        {listOpen && !preview && <CoreSidebarList ctx={ctx} renderSlot={renderSlot} renderFactory={renderFactory}
          showBots={showBots} preview={false} />}
      </CoreSidebarRail>
      {preview && <CoreSidebarList ctx={ctx} renderSlot={renderSlot} renderFactory={renderFactory}
        showBots={showBots} preview />}

      {moreAt !== null && (
        <CoreSidebarMoreMenu
          ctx={ctx}
          renderSlot={renderSlot}
          slotProps={navProps}
          placement={moreAt}
          onClose={closeMore}
        />
      )}
    </div>
  );
}
