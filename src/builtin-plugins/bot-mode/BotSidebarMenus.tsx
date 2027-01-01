/** Popover menus of the Bot sidebar: a session row and a Bot row. */
import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Check } from "lucide-react";
import type { BotRosterEntry, BotSideThreadInfo } from "@qianji/protocol";
import { botMuteKey, setReplyMuted, useReplyMuted } from "./botReplyNotices";

/**
 * The trigger's bottom edge in the sidebar's own pixels, whatever the UI zoom.
 * Menus are placed against the sidebar so its scrolling viewport cannot clip them.
 */
export function menuTop(trigger: HTMLElement): number {
  const host = trigger.closest<HTMLElement>("[data-slot='sidebar']") ?? trigger.closest<HTMLElement>(".qj-chan-sidebar");
  if (!host) return 0;
  const box = host.getBoundingClientRect();
  const scale = host.offsetHeight > 0 ? box.height / host.offsetHeight : 1;
  return (trigger.getBoundingClientRect().bottom - box.top) / (scale || 1) + 2;
}

/** Keep a long menu inside its actual positioning container, including after a resize. */
export function useSidebarMenuPosition(top: number) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const menu = ref.current;
    // The sidebar it is positioned against, not the section it is written in.
    const host = (menu?.offsetParent as HTMLElement | null) ?? menu?.parentElement;
    if (!menu || !host) return;
    const position = () => {
      menu.style.top = `${Math.max(8, Math.min(top, host.clientHeight - menu.offsetHeight - 8))}px`;
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(host);
    observer.observe(menu);
    return () => observer.disconnect();
  }, [top]);
  return ref;
}

export function SidebarMenu(props: {
  readonly label: string;
  readonly top: number;
  readonly children: ReactNode;
}): ReactElement {
  const ref = useSidebarMenuPosition(props.top);
  return (
    <div ref={ref} className="qj-chan-menu" role="menu" aria-label={props.label} style={{ top: props.top }}>
      {props.children}
    </div>
  );
}

function Item(props: {
  readonly onClick: () => void;
  readonly children: ReactNode;
  readonly checked?: boolean;
  readonly danger?: boolean;
  readonly label?: string;
}): ReactElement {
  const checkable = props.checked !== undefined;
  return (
    <button
      type="button"
      role={checkable ? "menuitemcheckbox" : "menuitem"}
      aria-checked={checkable ? props.checked : undefined}
      aria-label={props.label}
      className={`qj-chan-menu-item${props.danger ? " danger" : ""}`}
      onClick={props.onClick}
    >
      <span>{props.children}</span>
      {props.checked && <Check size={13.5} strokeWidth={2.2} aria-hidden="true" />}
    </button>
  );
}

/** A delete item that needs a second press. */
function DeleteItem(props: { readonly what: string; readonly onDelete: () => void }): ReactElement {
  const [confirming, setConfirming] = useState(false);
  return (
    <Item
      danger
      label={`${confirming ? "确认删除" : "删除"}${props.what}`}
      onClick={() => (confirming ? props.onDelete() : setConfirming(true))}
    >
      {confirming ? "再次点击确认删除" : "删除"}
    </Item>
  );
}

/** A session is pinned, renamed, archived or deleted, or handed to the workbench. */
export function SessionMenuItems(props: {
  readonly thread: BotSideThreadInfo;
  readonly onPatch: (patch: { pinned?: boolean; archived?: boolean }) => void;
  readonly onRename: () => void;
  readonly onHandoff: () => void;
  readonly onDelete: () => void;
}): ReactElement {
  const { thread, onPatch } = props;
  return (
    <>
      <Item onClick={() => onPatch({ pinned: !thread.pinned })}>{thread.pinned ? "取消置顶" : "置顶"}</Item>
      <Item onClick={props.onRename}>重命名</Item>
      <Item onClick={() => onPatch({ archived: !thread.archived })}>{thread.archived ? "取消归档" : "归档"}</Item>
      <Item onClick={props.onHandoff}>在工作台中打开</Item>
      <div className="qj-chan-menu-sep" />
      <DeleteItem what={`会话 ${thread.title}`} onDelete={props.onDelete} />
    </>
  );
}

/** What can be done with a Bot from its row. The first Bot is always there, so it can only be edited. */
export function BotMenuItems(props: {
  readonly bot: BotRosterEntry;
  readonly onEdit: () => void;
  readonly onArchive: (archived: boolean) => void;
  readonly onDelete: () => void;
}): ReactElement {
  const { bot } = props;
  const muted = useReplyMuted(botMuteKey(bot.id));
  return (
    <>
      {bot.loadError === undefined && !bot.archived && <Item onClick={props.onEdit}>编辑分身</Item>}
      {!bot.archived && (
        <Item checked={!muted} onClick={() => setReplyMuted(botMuteKey(bot.id), !muted)}>回复时通知</Item>
      )}
      {!bot.isPrimary && (
        <>
          <Item onClick={() => props.onArchive(!bot.archived)}>{bot.archived ? "恢复" : "归档"}</Item>
          <div className="qj-chan-menu-sep" />
          <Item danger onClick={props.onDelete}>删除…</Item>
        </>
      )}
    </>
  );
}
