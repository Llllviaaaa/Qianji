/**
 * The 40px icon rail, modelled on Orca's app rail: sessions, the pages, More,
 * and the sidebar footer (Settings) at the bottom. It stays when the list
 * column beside it is folded away.
 */
import type { MouseEvent as ReactMouseEvent } from "react";
import { MessagesSquare } from "lucide-react";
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
}: {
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
      <div className="pid-rail-group">
        <button
          type="button"
          className={`nav-item${sessionsActive ? " active" : ""}`}
          aria-label="会话"
          aria-current={sessionsActive ? "page" : undefined}
          title="会话"
          data-sidebar-toggle=""
          onClick={openSessions}
        >
          <MessagesSquare size={15} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <CoreSidebarNotifications ctx={ctx} />
        <CoreSidebarNavList
          ctx={ctx}
          renderSlot={renderSlot}
          slotProps={slotProps}
          moreOpen={moreOpen}
          onToggleMore={onToggleMore}
        />
      </div>
      <div className="pid-rail-group">
        {renderSlot("sidebar.footer", {
          cwd: slotProps.cwd,
          sessionFile: slotProps.sessionFile,
          onOpenSettings: (page?: string) => navigationService?.openSettings(page ?? "general"),
        })}
      </div>
    </div>
  );
}
