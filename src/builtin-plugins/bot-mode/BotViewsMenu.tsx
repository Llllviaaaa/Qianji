/** The `⋯` menu of the Bot on screen: its other views, its settings, and the Bot itself. */
import type { ReactElement } from "react";
import { patchBotUi, openBotConnector, openBotModal, type BotRailView } from "./botStore";
import { useSidebarMenuPosition } from "./BotSidebarMenus";
import type { BotMenuView } from "./botMenuViews";

export function BotViewsMenu(props: {
  readonly top: number;
  readonly items: readonly BotMenuView[];
  readonly activeView: BotRailView;
  /** Closes the menu and brings up the stage, where everything here is drawn. */
  readonly onStage: () => void;
  readonly onEdit: () => void;
  /** Absent for the first Bot, which is always there. */
  readonly onArchive?: () => void;
  readonly onDelete?: () => void;
}): ReactElement {
  const ref = useSidebarMenuPosition(props.top);
  const from = (open: () => void) => () => {
    props.onStage();
    open();
  };
  const manage = (act: () => void) => () => {
    patchBotUi({ moreMenuOpen: false });
    act();
  };
  return (
    <div ref={ref} className="qj-bot-more-popover" role="menu" aria-label="分身更多菜单" style={{ top: props.top }}>
      {props.items.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          role="menuitem"
          data-bot-nav={id}
          aria-current={props.activeView === id ? "page" : undefined}
          onClick={from(() => {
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
      <button type="button" role="menuitem" onClick={from(() => openBotModal("settings", "features"))}>
        <span>功能中心</span>
      </button>
      <button type="button" role="menuitem" onClick={from(() => openBotConnector(null))}>
        <span>连接器与应用</span>
      </button>
      <button type="button" role="menuitem" onClick={from(() => openBotModal("settings", "plugins"))}>
        <span>分身插件</span>
      </button>
      <button type="button" role="menuitem" onClick={from(() => openBotModal("shortcuts"))}>
        <span>键盘快捷键</span>
        <span className="qj-bot-menu-shortcut">Ctrl+/</span>
      </button>
      <button type="button" role="menuitem" onClick={from(() => openBotModal("report-issue"))}>
        <span>报告问题</span>
      </button>
      <div className="qj-bot-menu-sep" />
      <button type="button" role="menuitem" onClick={manage(props.onEdit)}>
        <span>编辑分身</span>
      </button>
      <button
        type="button"
        role="menuitem"
        className="qj-bot-menu-strong"
        onClick={from(() => openBotModal("settings", "general"))}
      >
        <span>分身设置</span>
        <span className="qj-bot-menu-shortcut">Ctrl+,</span>
      </button>
      {props.onArchive && (
        <button type="button" role="menuitem" onClick={manage(props.onArchive)}>
          <span>归档</span>
        </button>
      )}
      {props.onDelete && (
        <button type="button" role="menuitem" className="qj-bot-menu-danger" onClick={manage(props.onDelete)}>
          <span>删除…</span>
        </button>
      )}
    </div>
  );
}
