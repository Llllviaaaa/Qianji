/**
 * Bot left sidebar (`bot.rail` factory).
 *
 * Avatar and name, the main chat, the channel section, and a `更多` menu that
 * holds the other Bot views and settings. `Ctrl+B` (`Cmd+B`) folds it to a
 * narrow strip.
 */
import { useEffect, type ReactElement } from "react";
import {
  Equal,
  Lightbulb,
  MessageCircle,
  Newspaper,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Shapes,
  SquareCheck,
  SquarePlus,
} from "lucide-react";
import { useNavigationState } from "@qianji/client";
import type { SlotComponentProps } from "@qianji/client-slots";
import { BotCompanionAvatar } from "./BotAvatarArt";
import { BotSidebarChannels } from "./BotSidebarChannels";
import { featuresOf, viewAvailable } from "./botFeatures";
import { isChannelUnread, markChannelSeen } from "./botChannelsModel";
import {
  botUiStore,
  openBotConnector,
  openBotModal,
  patchBotUi,
  useBotSnapshot,
  useBotUiState,
  type BotRailView,
} from "./botStore";
import { useDismissMenu } from "./useDismissMenu";

type MenuNavId = Exclude<BotRailView, "chat"> | "search";

interface MenuNavItem {
  readonly id: MenuNavId;
  readonly label: string;
  readonly Icon: typeof MessageCircle;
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
  const navState = useNavigationState(props.ctx);
  const isBotShellActive = props.active === true || navState?.shellMode === "bot";

  useDismissMenu(ui.moreMenuOpen, ".qj-bot-rail-more-anchor", () => patchBotUi({ moreMenuOpen: false }));

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onShortcut = (event: KeyboardEvent) => {
      const domBotActive =
        typeof document !== "undefined" &&
        document.querySelector('.app-shell[data-shell-mode="bot"]') !== null;
      if (!isBotShellActive && !domBotActive) return;
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "b"
      ) {
        event.preventDefault();
        event.stopPropagation();
        patchBotUi({ sidebarCollapsed: !botUiStore.get().sidebarCollapsed });
      }
    };
    window.addEventListener("keydown", onShortcut, true);
    return () => window.removeEventListener("keydown", onShortcut, true);
  }, [isBotShellActive]);

  // Reading a channel clears its unread dot.
  const openThread =
    isBotShellActive && ui.activeView === "chat"
      ? snapshot.sideThreads.find((th) => th.sessionId === ui.activeSessionId)
      : undefined;
  useEffect(() => {
    if (openThread && isChannelUnread(openThread, ui.channelView)) {
      patchBotUi({ channelView: markChannelSeen(ui.channelView, openThread) });
    }
  }, [openThread, ui.channelView]);

  const collapsed = ui.sidebarCollapsed;
  const pendingCount = snapshot.pendingApprovals.length;
  const features = featuresOf(snapshot);
  const menuItems = MENU_ITEMS.filter(({ id }) => viewAvailable(features, id)).map((item) =>
    item.id === "library" && !features.files ? { ...item, label: "空间" } : item,
  );
  const openView = menuItems.find((item) => item.id === ui.activeView);
  const isMainActive =
    ui.activeView === "chat" &&
    (ui.activeSessionId === null || ui.activeSessionId === snapshot.mainSessionId);

  return (
    <aside
      className={`qj-bot-island-dock qj-chan-sidebar${collapsed ? " is-collapsed" : ""}`}
      aria-label="千机分身导航栏"
      data-testid="bot-left-rail"
    >
      <div className="qj-chan-top">
        {!collapsed && (
          <button
            type="button"
            className="qj-chan-identity"
            title={`回到${snapshot.profile.displayName}聊天`}
            aria-label="打开完整聊天"
            onClick={() => patchBotUi({ activeView: "chat", modal: null, moreMenuOpen: false })}
          >
            <BotCompanionAvatar
              preset={snapshot.profile.avatarPreset}
              customDataUrl={snapshot.profile.customAvatarDataUrl}
              size={28}
              shape="circle"
            />
            <span>{snapshot.profile.displayName}</span>
          </button>
        )}
        <button
          type="button"
          className="qj-chan-action"
          title={collapsed ? "展开侧栏 (Ctrl+B)" : "收起侧栏 (Ctrl+B)"}
          aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
          onClick={() => patchBotUi({ sidebarCollapsed: !collapsed, moreMenuOpen: false })}
        >
          {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
        </button>
      </div>

      <button
        type="button"
        data-bot-nav="chat"
        className={`qj-chan-main${isMainActive ? " active" : ""}`}
        aria-label="主聊天"
        aria-current={isMainActive ? "page" : undefined}
        onClick={() => patchBotUi({ activeSessionId: null, activeView: "chat", modal: null, moreMenuOpen: false })}
      >
        <MessageCircle size={16} strokeWidth={1.75} aria-hidden="true" />
        {!collapsed && <span>主聊天</span>}
      </button>

      {collapsed ? <div className="qj-chan-spacer" /> : <BotSidebarChannels ctx={props.ctx} />}

      <div className="qj-chan-bottom">
        <div className="qj-bot-rail-more-anchor">
          <button
            type="button"
            data-bot-nav="more"
            title="更多与设置"
            aria-label="更多与设置"
            className={`qj-chan-main${ui.moreMenuOpen || openView ? " active" : ""}`}
            onClick={() => patchBotUi({ moreMenuOpen: !ui.moreMenuOpen })}
          >
            <Equal size={16} strokeWidth={1.85} aria-hidden="true" />
            {!collapsed && <span>{openView ? `更多 · ${openView.label}` : "更多"}</span>}
            {pendingCount > 0 && <span className="qj-chan-dot" aria-hidden="true" />}
          </button>

          {ui.moreMenuOpen && (
            <div className="qj-bot-more-popover" role="menu" aria-label="Bot 更多菜单">
              {menuItems.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  role="menuitem"
                  data-bot-nav={id}
                  aria-current={ui.activeView === id ? "page" : undefined}
                  onClick={() => {
                    if (id === "search") {
                      openBotModal("search");
                      return;
                    }
                    patchBotUi({ activeView: id, modal: null, moreMenuOpen: false });
                  }}
                >
                  <span className="qj-chan-menu-label">
                    <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
                    {label}
                  </span>
                </button>
              ))}
              <div className="qj-bot-menu-sep" />
              <button type="button" role="menuitem" onClick={() => openBotModal("settings", "features")}>
                <span>功能中心</span>
              </button>
              <button type="button" role="menuitem" onClick={() => openBotConnector(null)}>
                <span>连接器与应用</span>
              </button>
              <button type="button" role="menuitem" onClick={() => openBotModal("settings", "plugins")}>
                <span>分身插件</span>
              </button>
              <button type="button" role="menuitem" onClick={() => openBotModal("shortcuts")}>
                <span>键盘快捷键</span>
                <span className="qj-bot-menu-shortcut">Ctrl+/</span>
              </button>
              <button type="button" role="menuitem" onClick={() => openBotModal("report-issue")}>
                <span>报告问题</span>
              </button>
              <div className="qj-bot-menu-sep" />
              <button
                type="button"
                role="menuitem"
                className="qj-bot-menu-strong"
                onClick={() => openBotModal("settings", "general")}
              >
                <span>设置</span>
                <span className="qj-bot-menu-shortcut">Ctrl+,</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
