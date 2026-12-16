/**
 * The Bot's section of the sidebar (`bot.rail` factory), modelled on Orca's
 * Bots section: the Bot's row, its channels beneath it, and a `⋯` menu on the
 * row that holds the other Bot views and settings. It sits above the workspaces.
 */
import { useEffect, useState, type MouseEvent, type ReactElement } from "react";
import { Lightbulb, MoreHorizontal, Newspaper, Search, Shapes, SquareCheck, SquarePlus } from "lucide-react";
import { useFrontendService, useNavigationState } from "@qianji/client";
import type { SlotComponentProps } from "@qianji/client-slots";
import { BotCompanionAvatar } from "./BotAvatarArt";
import { botAvatarState } from "./avatar/botAvatarStatus";
import { HALFBEAT_STATE_LABELS } from "./avatar/halfbeatCoat";
import { useHalfbeatCelebration } from "./avatar/halfbeatHooks";
import { BotSidebarChannels, menuTop } from "./BotSidebarChannels";
import { featuresOf, viewAvailable } from "./botFeatures";
import { isChannelUnread, markChannelSeen } from "./botChannelsModel";
import {
  openBotConnector,
  openBotModal,
  patchBotUi,
  useBotSnapshot,
  useBotUiState,
  type BotRailView,
} from "./botStore";
import { useCloseOnScroll, useDismissMenu } from "./useDismissMenu";

type MenuNavId = Exclude<BotRailView, "chat"> | "search";

interface MenuNavItem {
  readonly id: MenuNavId;
  readonly label: string;
  readonly Icon: typeof Search;
}

const MENU_ITEMS: readonly MenuNavItem[] = [
  { id: "search", label: "搜索", Icon: Search },
  { id: "feed", label: "动态", Icon: Newspaper },
  { id: "ideas", label: "点子", Icon: Lightbulb },
  { id: "goals", label: "目标", Icon: SquareCheck },
  { id: "library", label: "资源库", Icon: Shapes },
  { id: "spaces", label: "创建空间", Icon: SquarePlus },
];

export function BotLeftRail(
  props: SlotComponentProps<{ readonly active?: boolean }, "root">,
): ReactElement {
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const navigationService = useFrontendService("navigationService", props.ctx);
  const navState = useNavigationState(props.ctx);
  const onStage = props.active === true || navState?.shellMode === "bot";
  const [menuAt, setMenuAt] = useState(0);
  const avatarState = useHalfbeatCelebration(botAvatarState(snapshot));

  const closeMenu = () => patchBotUi({ moreMenuOpen: false });
  useDismissMenu(ui.moreMenuOpen, ".qj-bot-rail-more-anchor", closeMenu);
  useCloseOnScroll(ui.moreMenuOpen, ".qj-bot-rail-more-anchor .qj-bot-more-popover", closeMenu);

  /** Everything the section opens is drawn on the Bot stage. */
  const showStage = () => {
    navigationService?.emitSidebarCommand({ type: "close-popovers" });
    navigationService?.emitSidebarCommand({ type: "close-preview" });
    navigationService?.setShellMode("bot");
  };

  // Reading a channel clears its unread dot.
  const openThread =
    onStage && ui.activeView === "chat"
      ? snapshot.sideThreads.find((th) => th.sessionId === ui.activeSessionId)
      : undefined;
  useEffect(() => {
    if (openThread && isChannelUnread(openThread, ui.channelView)) {
      patchBotUi({ channelView: markChannelSeen(ui.channelView, openThread) });
    }
  }, [openThread, ui.channelView]);

  const name = snapshot.profile.displayName;
  const pendingCount = snapshot.pendingApprovals.length;
  const features = featuresOf(snapshot);
  const menuItems = MENU_ITEMS.filter(({ id }) => viewAvailable(features, id)).map((item) =>
    item.id === "library" && !features.files ? { ...item, label: "空间" } : item,
  );
  const openView = onStage ? menuItems.find((item) => item.id === ui.activeView) : undefined;
  const isMainActive =
    onStage &&
    ui.activeView === "chat" &&
    (ui.activeSessionId === null || ui.activeSessionId === snapshot.mainSessionId);

  const toggleMenu = (event: MouseEvent<HTMLButtonElement>) => {
    setMenuAt(menuTop(event.currentTarget));
    patchBotUi({ moreMenuOpen: !ui.moreMenuOpen });
  };
  const openFromMenu = (open: () => void) => () => {
    patchBotUi({ moreMenuOpen: false });
    showStage();
    open();
  };

  const botRow = (
    <div className="qj-bot-rail-more-anchor">
      <div className={`qj-chan-row qj-chan-bot${isMainActive ? " active" : ""}`}>
        <button
          type="button"
          data-bot-nav="chat"
          className="qj-chan-link"
          title={`和${name}聊天（${HALFBEAT_STATE_LABELS[avatarState]}）`}
          aria-label="主聊天"
          aria-current={isMainActive ? "page" : undefined}
          onClick={() => {
            showStage();
            patchBotUi({ activeSessionId: null, activeView: "chat", modal: null, moreMenuOpen: false });
          }}
        >
          <BotCompanionAvatar
            preset={snapshot.profile.avatarPreset}
            customDataUrl={snapshot.profile.customAvatarDataUrl}
            size={40}
            status={avatarState}
          />
          <span className="qj-chan-lead-text">
            <span className="qj-chan-name">{name}</span>
            <span className="qj-chan-sub">{openView ? openView.label : "主聊天"}</span>
          </span>
          {pendingCount > 0 && <span className="qj-chan-dot" aria-label="有待审批事项" />}
        </button>
        <button
          type="button"
          data-bot-nav="more"
          className="qj-chan-more"
          title="分身菜单"
          aria-label="分身菜单"
          aria-haspopup="menu"
          aria-expanded={ui.moreMenuOpen}
          onClick={toggleMenu}
        >
          <MoreHorizontal size={14} strokeWidth={1.9} aria-hidden="true" />
        </button>
      </div>

      {ui.moreMenuOpen && (
        <div className="qj-bot-more-popover" role="menu" aria-label="Bot 更多菜单" style={{ top: menuAt }}>
          {menuItems.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              role="menuitem"
              data-bot-nav={id}
              aria-current={ui.activeView === id ? "page" : undefined}
              onClick={openFromMenu(() => {
                if (id === "search") openBotModal("search");
                else patchBotUi({ activeView: id, modal: null });
              })}
            >
              <span className="qj-chan-menu-label">
                <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
                {label}
              </span>
            </button>
          ))}
          <div className="qj-bot-menu-sep" />
          <button type="button" role="menuitem" onClick={openFromMenu(() => openBotModal("settings", "features"))}>
            <span>功能中心</span>
          </button>
          <button type="button" role="menuitem" onClick={openFromMenu(() => openBotConnector(null))}>
            <span>连接器与应用</span>
          </button>
          <button type="button" role="menuitem" onClick={openFromMenu(() => openBotModal("settings", "plugins"))}>
            <span>分身插件</span>
          </button>
          <button type="button" role="menuitem" onClick={openFromMenu(() => openBotModal("shortcuts"))}>
            <span>键盘快捷键</span>
            <span className="qj-bot-menu-shortcut">Ctrl+/</span>
          </button>
          <button type="button" role="menuitem" onClick={openFromMenu(() => openBotModal("report-issue"))}>
            <span>报告问题</span>
          </button>
          <div className="qj-bot-menu-sep" />
          <button
            type="button"
            role="menuitem"
            className="qj-bot-menu-strong"
            onClick={openFromMenu(() => openBotModal("settings", "general"))}
          >
            <span>分身设置</span>
            <span className="qj-bot-menu-shortcut">Ctrl+,</span>
          </button>
        </div>
      )}
    </div>
  );

  return (
    <section className="qj-chan-sidebar" aria-label="分身" data-testid="bot-left-rail">
      <BotSidebarChannels
        ctx={props.ctx}
        lead={botRow}
        onStage={onStage}
        onShow={showStage}
        open={!ui.sidebarCollapsed}
        onToggle={() => patchBotUi({ sidebarCollapsed: !ui.sidebarCollapsed, moreMenuOpen: false })}
      />
    </section>
  );
}
