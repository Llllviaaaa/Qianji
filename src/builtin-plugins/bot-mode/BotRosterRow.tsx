/** One Bot in the sidebar: its face, name, latest activity, and what it needs from you. */
import type { ReactElement, ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import type { BotRosterEntry } from "@qianji/protocol";
import { BotCompanionAvatar } from "./BotAvatarArt";
import { HALFBEAT_STATE_LABELS } from "./avatar/halfbeatCoat";
import type { HalfbeatState } from "./avatar/halfbeatData";
import { sidebarTimeLabel } from "./botChannelsModel";

/** What stands at the end of the row: someone is waiting, work is going on, or when it last did something. */
function RowStatus({ bot }: { readonly bot: BotRosterEntry }): ReactElement | null {
  if (bot.archived) return null;
  if (bot.pendingApprovals > 0) return <span className="qj-bot-row-status waiting">{bot.pendingApprovals} 待批准</span>;
  if (bot.status === "running") return <span className="qj-bot-row-status">运行中</span>;
  return bot.updatedAt > 0 ? <span className="qj-chan-time">{sidebarTimeLabel(bot.updatedAt)}</span> : null;
}

export function BotRosterRow(props: {
  readonly bot: BotRosterEntry;
  readonly avatarState: HalfbeatState;
  /** The second line. */
  readonly sub: ReactNode;
  /** This Bot's channels and sessions are listed below the row. */
  readonly expanded: boolean;
  /** The Bot's main chat is on screen. */
  readonly active: boolean;
  readonly menuOpen: boolean;
  readonly onOpen: () => void;
  readonly onMenu: (trigger: HTMLButtonElement) => void;
}): ReactElement {
  const { bot, avatarState, expanded, active } = props;
  const openable = bot.loadError === undefined && !bot.archived;
  return (
    <div
      className={`qj-chan-row qj-chan-bot${active ? " active" : ""}${bot.archived ? " archived" : ""}`}
      data-testid="bot-roster-row"
      data-bot-id={bot.id}
    >
      <button
        type="button"
        data-bot-nav={expanded ? "chat" : undefined}
        className="qj-chan-link"
        title={bot.loadError ?? `和${bot.displayName}聊天（${HALFBEAT_STATE_LABELS[avatarState]}）`}
        aria-label={`${bot.displayName} 主聊天`}
        aria-current={active ? "page" : undefined}
        disabled={!openable}
        onClick={props.onOpen}
      >
        <BotCompanionAvatar preset={bot.avatarPreset} customDataUrl={bot.customAvatarDataUrl} size={40} status={avatarState} />
        <span className="qj-chan-lead-text">
          <span className="qj-bot-row-top">
            <span className="qj-chan-name">{bot.displayName}</span>
            <RowStatus bot={bot} />
          </span>
          <span className="qj-chan-sub">{props.sub}</span>
        </span>
      </button>
      <button
        type="button"
        data-bot-nav={expanded ? "more" : undefined}
        className="qj-chan-more qj-chan-menu-trigger"
        title={expanded ? "分身菜单" : undefined}
        aria-label={expanded ? "分身菜单" : `更多操作 ${bot.displayName}`}
        aria-haspopup="menu"
        aria-expanded={props.menuOpen}
        onClick={(event) => props.onMenu(event.currentTarget)}
      >
        <MoreHorizontal size={14} strokeWidth={1.9} aria-hidden="true" />
      </button>
    </div>
  );
}
