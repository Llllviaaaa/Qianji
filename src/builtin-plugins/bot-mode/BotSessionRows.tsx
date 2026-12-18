/**
 * The rows under a Bot in the sidebar, as Orca draws them: its main chat, then its other
 * chats, then "show all" when some are left out. The same rows serve every Bot; only the
 * Bot on screen passes `onMenu`, because its chats are the ones the sidebar can manage.
 */
import type { ReactElement } from "react";
import { ArrowLeftRight, Clock3, House, MoreHorizontal } from "lucide-react";
import { isSessionUnread, sidebarTimeLabel, type BotSessionView, type SessionLike } from "./botSessionsModel";

export function BotSessionRows<T extends SessionLike>(props: {
  readonly botName: string;
  /** When the main chat last had a message; 0 when it has none. */
  readonly mainUpdatedAt: number;
  readonly mainActive: boolean;
  readonly shown: readonly T[];
  /** Chats the list leaves out. */
  readonly hidden: number;
  readonly showAll: boolean;
  /** The chat on the stage, if any. */
  readonly activeSessionId: string | null;
  readonly view: BotSessionView;
  readonly onOpenMain: () => void;
  readonly onOpen: (thread: T) => void;
  readonly onToggleAll: () => void;
  readonly onRename?: (thread: T) => void;
  readonly onMenu?: (thread: T, trigger: HTMLButtonElement) => void;
}): ReactElement {
  const { botName, shown, view, activeSessionId } = props;

  const sessionRow = (thread: T) => {
    const active = activeSessionId === thread.sessionId;
    const unread = !active && thread.archived !== true && isSessionUnread(thread, view);
    return (
      <div
        key={thread.id}
        className={`qj-chan-row qj-bot-child${active ? " active" : ""}${unread ? " unread" : ""}`}
        data-testid="bot-session-row"
      >
        <button
          type="button"
          className="qj-chan-link"
          title={thread.title}
          aria-current={active ? "page" : undefined}
          onClick={() => props.onOpen(thread)}
          onDoubleClick={props.onRename && (() => props.onRename?.(thread))}
        >
          <span
            className="qj-bot-child-icon"
            title={thread.from && `${thread.from.name} ${thread.from.kind === "ask" ? "提的问题" : "交来的任务"}`}
          >
            {thread.source === "scheduled" && <Clock3 size={12} strokeWidth={2} aria-hidden="true" />}
            {thread.from && <ArrowLeftRight size={12} strokeWidth={2} aria-hidden="true" data-testid="bot-peer-session" />}
          </span>
          <span className="qj-chan-name">{thread.title}</span>
          {thread.archived === true && <span className="qj-chan-tag">已归档</span>}
          {thread.status === "running" && <span className="qj-chan-dot running" aria-label="正在运行" />}
          {thread.status === "awaiting-approval" && <span className="qj-chan-dot waiting" aria-label="等待批准" />}
          {unread && <span className="qj-chan-dot" aria-label="有新消息" />}
          <span className="qj-chan-time">{sidebarTimeLabel(thread.updatedAt)}</span>
        </button>
        {props.onMenu && (
          <button
            type="button"
            className="qj-chan-more qj-chan-menu-trigger"
            aria-label={`更多会话操作 ${thread.title}`}
            onClick={(event) => props.onMenu?.(thread, event.currentTarget)}
          >
            <MoreHorizontal size={14} strokeWidth={1.9} />
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="qj-bot-children" role="group" aria-label={`${botName} 的会话`} data-testid="bot-sessions">
      <div className={`qj-chan-row qj-bot-child${props.mainActive ? " active" : ""}`} data-testid="bot-main-chat-row">
        <button
          type="button"
          className="qj-chan-link"
          aria-label={`${botName} 主聊天`}
          aria-current={props.mainActive ? "page" : undefined}
          onClick={props.onOpenMain}
        >
          <span className="qj-bot-child-icon" aria-hidden="true">
            <House size={13} strokeWidth={2} />
          </span>
          <span className="qj-chan-name qj-bot-main-name">主聊天</span>
          {props.mainUpdatedAt > 0 && <span className="qj-chan-time">{sidebarTimeLabel(props.mainUpdatedAt)}</span>}
        </button>
      </div>
      {shown.map(sessionRow)}
      {(props.hidden > 0 || props.showAll) && (
        <div className="qj-chan-row qj-bot-child">
          <button type="button" className="qj-chan-link qj-bot-show-all" aria-expanded={props.showAll} onClick={props.onToggleAll}>
            <span className="qj-bot-child-icon" aria-hidden="true" />
            <span className="qj-chan-name">{props.showAll ? "收起" : `显示全部（还有 ${props.hidden} 个）`}</span>
          </button>
        </div>
      )}
    </div>
  );
}
