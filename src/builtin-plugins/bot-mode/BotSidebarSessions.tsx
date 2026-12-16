/**
 * The Bot sidebar's session list: one-off chats that sit beside the channels. Only active
 * sessions are listed; "show all" lists the rest. Menus and dialogs belong to the sidebar
 * that renders this, so a session is managed like a channel row.
 */
import type { MouseEvent, ReactElement } from "react";
import { MoreHorizontal, Plus } from "lucide-react";
import type { BotSideThreadInfo } from "@qianji/protocol";
import { isChannelUnread, sidebarTimeLabel, type BotChannelView, type SessionList } from "./botChannelsModel";

export function BotSidebarSessions(props: {
  readonly list: SessionList;
  readonly view: BotChannelView;
  /** The session open on the stage, if any. */
  readonly activeId: string | null;
  readonly showAll: boolean;
  readonly onToggleAll: () => void;
  readonly onAdd: () => void;
  readonly onOpen: (thread: BotSideThreadInfo) => void;
  readonly onRename: (thread: BotSideThreadInfo) => void;
  readonly onMenu: (id: string) => (event: MouseEvent<HTMLButtonElement>) => void;
}): ReactElement {
  const { list, view, activeId, showAll } = props;

  const renderRow = (thread: BotSideThreadInfo) => {
    const active = activeId === thread.sessionId;
    const unread = !active && isChannelUnread(thread, view);
    return (
      <div
        key={thread.id}
        className={`qj-chan-row${active ? " active" : ""}${unread ? " unread" : ""}`}
        data-testid="bot-session-row"
      >
        <button
          type="button"
          className="qj-chan-link"
          title={thread.snippet ? `${thread.title}\n${thread.snippet}` : thread.title}
          aria-current={active ? "page" : undefined}
          onClick={() => props.onOpen(thread)}
          onDoubleClick={() => props.onRename(thread)}
        >
          <span className="qj-chan-name">{thread.title}</span>
          {thread.status === "running" && <span className="qj-chan-dot running" aria-label="正在运行" />}
          {unread && <span className="qj-chan-dot" aria-label="有新消息" />}
          <span className="qj-chan-time">{sidebarTimeLabel(thread.updatedAt)}</span>
        </button>
        <button
          type="button"
          className="qj-chan-more qj-chan-menu-trigger"
          aria-label={`更多会话操作 ${thread.title}`}
          onClick={props.onMenu(thread.id)}
        >
          <MoreHorizontal size={14} strokeWidth={1.9} />
        </button>
      </div>
    );
  };

  return (
    <section className="qj-chan-sessions" aria-label="会话" data-testid="bot-sessions">
      <div className="qj-chan-head">
        <span className="qj-chan-head-title">会话</span>
        <button type="button" className="qj-chan-action" aria-label="新建会话" onClick={props.onAdd}>
          <Plus size={14} />
        </button>
        <button type="button" className="qj-chan-textbtn" aria-pressed={showAll} onClick={props.onToggleAll}>
          {showAll ? "收起" : "显示全部"}
        </button>
      </div>
      {list.shown.length === 0 ? <p className="qj-chan-empty">无活跃会话</p> : list.shown.map(renderRow)}
    </section>
  );
}
