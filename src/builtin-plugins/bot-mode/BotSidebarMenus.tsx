/** Popover menus of the channel sidebar: add, filter, channel row and group row. */
import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Check } from "lucide-react";
import { BOT_CHANNEL_COLORS, type BotChannelColor, type BotRosterEntry, type BotSideGroup, type BotSideThreadInfo } from "@qianji/protocol";
import type { BotChannelView } from "./botChannelsModel";

const COLOR_LABELS: Record<BotChannelColor, string> = {
  blue: "蓝色", green: "绿色", violet: "紫色", amber: "琥珀色", rose: "玫红色", slate: "灰色",
};

/** Placed below its trigger, moved up when it would leave the sidebar. */
export function ChannelMenu(props: {
  readonly label: string;
  readonly top: number;
  readonly children: ReactNode;
}): ReactElement {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const menu = ref.current;
    // The sidebar it is positioned against, not the section it is written in.
    const host = (menu?.offsetParent as HTMLElement | null) ?? menu?.parentElement;
    if (!menu || !host) return;
    menu.style.top = `${Math.max(8, Math.min(props.top, host.clientHeight - menu.offsetHeight - 8))}px`;
  });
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

export function AddMenuItems(props: {
  readonly onNewChannel: () => void;
  readonly onNewGroup: () => void;
}): ReactElement {
  return (
    <>
      <Item onClick={props.onNewChannel}>新建频道</Item>
      <Item onClick={props.onNewGroup}>新建分组</Item>
    </>
  );
}

export function FilterMenuItems(props: {
  readonly view: BotChannelView;
  readonly archivedCount: number;
  readonly onChange: (patch: Partial<BotChannelView>) => void;
}): ReactElement {
  const { view, archivedCount, onChange } = props;
  return (
    <>
      <Item checked={view.sort === "recent"} onClick={() => onChange({ sort: "recent" })}>按最近活动</Item>
      <Item checked={view.sort === "name"} onClick={() => onChange({ sort: "name" })}>按名称</Item>
      <div className="qj-chan-menu-sep" />
      <Item checked={view.unreadOnly} onClick={() => onChange({ unreadOnly: !view.unreadOnly })}>只看未读</Item>
      <Item checked={view.showArchived} onClick={() => onChange({ showArchived: !view.showArchived })}>
        显示已归档{archivedCount > 0 ? `（${archivedCount}）` : ""}
      </Item>
    </>
  );
}

export function ThreadMenuItems(props: {
  readonly thread: BotSideThreadInfo;
  readonly groups: readonly BotSideGroup[];
  readonly onPatch: (patch: { pinned?: boolean; archived?: boolean; color?: BotChannelColor | ""; groupId?: string }) => void;
  readonly onRename: () => void;
  readonly onInstructions: () => void;
  readonly onHandoff: () => void;
  readonly onDelete: () => void;
}): ReactElement {
  const { thread, groups, onPatch } = props;
  return (
    <>
      <Item onClick={() => onPatch({ pinned: !thread.pinned })}>{thread.pinned ? "取消置顶" : "置顶"}</Item>
      <Item onClick={props.onRename}>重命名</Item>
      <Item onClick={props.onInstructions}>频道说明</Item>
      <div className="qj-chan-swatches" role="group" aria-label="图标颜色">
        {BOT_CHANNEL_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            className="qj-chan-swatch"
            data-color={color}
            aria-label={COLOR_LABELS[color]}
            aria-pressed={thread.color === color}
            onClick={() => onPatch({ color: thread.color === color ? "" : color })}
          />
        ))}
      </div>
      {groups.length > 0 && (
        <>
          <div className="qj-chan-menu-caption">移到分组</div>
          {groups.map((group) => (
            <Item
              key={group.id}
              checked={thread.groupId === group.id}
              onClick={() => onPatch({ groupId: thread.groupId === group.id ? "" : group.id })}
            >
              {group.name}
            </Item>
          ))}
          <div className="qj-chan-menu-sep" />
        </>
      )}
      <Item onClick={() => onPatch({ archived: !thread.archived })}>{thread.archived ? "取消归档" : "归档"}</Item>
      <Item onClick={props.onHandoff}>在工作台中打开</Item>
      <div className="qj-chan-menu-sep" />
      <DeleteItem what={`频道 ${thread.title}`} onDelete={props.onDelete} />
    </>
  );
}

/** A session has no instructions, colour or group: it is pinned, renamed, archived or deleted. */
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
      <Item onClick={() => onPatch({ archived: true })}>归档</Item>
      <Item onClick={props.onHandoff}>在工作台中打开</Item>
      <div className="qj-chan-menu-sep" />
      <DeleteItem what={`会话 ${thread.title}`} onDelete={props.onDelete} />
    </>
  );
}

export function GroupMenuItems(props: {
  readonly group: BotSideGroup;
  readonly onRename: () => void;
  readonly onDelete: () => void;
}): ReactElement {
  return (
    <>
      <Item onClick={props.onRename}>重命名分组</Item>
      <DeleteItem what={`分组 ${props.group.name}`} onDelete={props.onDelete} />
      <div className="qj-chan-menu-caption">组内频道会保留</div>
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
  return (
    <>
      {bot.loadError === undefined && !bot.archived && <Item onClick={props.onEdit}>编辑 Bot</Item>}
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
