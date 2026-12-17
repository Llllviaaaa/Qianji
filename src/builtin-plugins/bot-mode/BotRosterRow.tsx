/** One Bot in the sidebar: its face, name, latest activity, and what it needs from you. */
import type { ReactElement, ReactNode } from "react";
import { ChevronDown, MoreHorizontal, SquarePen } from "lucide-react";
import type { BotRosterEntry } from "@qianji/protocol";
import { BotCompanionAvatar } from "./BotAvatarArt";
import { HALFBEAT_STATE_LABELS } from "./avatar/halfbeatCoat";
import type { HalfbeatState } from "./avatar/halfbeatData";
import { sidebarTimeLabel } from "./botSessionsModel";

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
  /** This is the Bot on screen: its menu holds its views. */
  readonly current: boolean;
  readonly menuOpen: boolean;
  readonly onOpen: () => void;
  /** Absent for a Bot that cannot take a new chat (archived). */
  readonly onNewSession?: () => void;
  readonly onMenu: (trigger: HTMLButtonElement) => void;
  /** Whether its chats are listed beneath it, and the switch; absent when it lists none. */
  readonly fold?: { readonly open: boolean; readonly onToggle: () => void };
}): ReactElement {
  const { bot, avatarState, current, fold } = props;
  const openable = bot.loadError === undefined && !bot.archived;
  const folded = fold?.open === false;
  return (
    <div
      className={`qj-chan-row qj-chan-bot${current ? " current" : ""}${bot.archived ? " archived" : ""}${folded ? " folded" : ""}`}
      data-testid="bot-roster-row"
      data-bot-id={bot.id}
    >
      <button
        type="button"
        data-bot-nav={current ? "chat" : undefined}
        className="qj-chan-link"
        title={bot.loadError ?? `和${bot.displayName}聊天（${HALFBEAT_STATE_LABELS[avatarState]}）`}
        aria-label={bot.displayName}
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
      {props.onNewSession && openable && (
        <button
          type="button"
          className="qj-chan-more qj-bot-new-session"
          title="新建会话"
          aria-label={`新建 ${bot.displayName} 的会话`}
          onClick={props.onNewSession}
        >
          <SquarePen size={13} strokeWidth={1.9} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        data-bot-nav={current ? "more" : undefined}
        className="qj-chan-more qj-chan-menu-trigger"
        title={current ? "分身菜单" : undefined}
        aria-label={current ? "分身菜单" : `更多操作 ${bot.displayName}`}
        aria-haspopup="menu"
        aria-expanded={props.menuOpen}
        onClick={(event) => props.onMenu(event.currentTarget)}
      >
        <MoreHorizontal size={14} strokeWidth={1.9} aria-hidden="true" />
      </button>
      {fold && (
        <button
          type="button"
          className="qj-bot-fold"
          data-testid="bot-fold"
          aria-expanded={fold.open}
          aria-label={fold.open ? `折叠 ${bot.displayName}` : `展开 ${bot.displayName}`}
          title={fold.open ? "折叠会话" : "展开会话"}
          onClick={fold.onToggle}
        >
          <ChevronDown size={13} strokeWidth={2} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
