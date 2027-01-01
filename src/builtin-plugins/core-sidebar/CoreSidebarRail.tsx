/**
 * The 40px icon rail, modelled on Orca's app rail: sessions, the pages, More,
 * and the sidebar footer (Settings) at the bottom. It stays when the list
 * column beside it is folded away.
 */
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
import { Bot, ChevronDown, MessagesSquare } from "lucide-react";
import { useFrontendService, useNavigationState } from "@qianji/client";
import type { BoundRenderSlotFn, SidebarNavSlotProps } from "@qianji/client-slots";
import type { Context } from "@deepseek-ai/cordis";
import { CoreSidebarNavList, useBotStageOpen } from "./CoreSidebarNav";
import { CoreSidebarNotifications } from "./CoreSidebarNotifications";

export function CoreSidebarRail({
  ctx,
  renderSlot,
  slotProps,
  moreOpen,
  onToggleMore,
  onToggleBots,
  showBots,
  header,
  children,
}: {
  readonly onToggleBots?: () => void;
  readonly showBots: boolean;
  readonly header?: ReactNode;
  readonly children?: ReactNode;
  readonly ctx?: Context;
  readonly renderSlot: BoundRenderSlotFn;
  readonly slotProps: SidebarNavSlotProps;
  readonly moreOpen: boolean;
  readonly onToggleMore: (event: ReactMouseEvent<HTMLButtonElement>) => void;
}) {
  const navigationService = useFrontendService("navigationService", ctx);
  const botStage = useBotStageOpen(ctx);
  const navSnap = useNavigationState(ctx);
  const settingsOpen = navSnap?.settingsOpen ?? false;
  const sessionsActive = !settingsOpen && ((navSnap?.hubView ?? null) === null || botStage);

  // From a page or settings this returns to the conversation; on the conversation it folds the list.
  const openSessions = () => {
    navigationService?.emitSidebarCommand({ type: "close-popovers" });
    if (settingsOpen) {
      navigationService?.closeSettings();
      if ((navSnap?.hubView ?? null) !== null) navigationService?.setHubView(null);
      return;
    }
    if (navigationService?.emitSidebarCommand({ type: "toggle-request" }) !== true) {
      navigationService?.toggleSidebar();
    }
  };

  return (
    <div className="pid-rail" role="toolbar" aria-orientation="vertical" aria-label="应用工具">
      {header}
      <div className="pid-rail-group" data-navigation="">
        {!header && <button
          type="button"
          className={`nav-item${sessionsActive ? " active" : ""}`}
          aria-label="会话"
          aria-current={sessionsActive ? "page" : undefined}
          title="会话"
          data-sidebar-toggle=""
          onClick={openSessions}
        >
          <MessagesSquare size={15} strokeWidth={1.75} aria-hidden="true" />
        </button>}
        {onToggleBots && <button type="button" className="nav-item qj-roster-toggle" title="分身"
          aria-label="分身" aria-expanded={showBots} onClick={onToggleBots}>
          <Bot size={16} strokeWidth={1.7} aria-hidden="true" />
          <span className="pid-sidebar-plugin-nav-label">分身</span>
          <ChevronDown className="qj-roster-indicator" size={13} aria-hidden="true" />
        </button>}
        <CoreSidebarNavList
          ctx={ctx}
          renderSlot={renderSlot}
          slotProps={slotProps}
          moreOpen={moreOpen}
          onToggleMore={onToggleMore}
        />
      </div>
      {children}
      <div className="pid-rail-group" data-footer="">
        <CoreSidebarNotifications ctx={ctx} />
        {renderSlot("sidebar.footer", {
          cwd: slotProps.cwd,
          sessionFile: slotProps.sessionFile,
          onOpenSettings: (page?: string) => navigationService?.openSettings(page ?? "general"),
        })}
      </div>
    </div>
  );
}
