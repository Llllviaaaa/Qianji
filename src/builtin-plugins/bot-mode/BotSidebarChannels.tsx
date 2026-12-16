/**
 * The body of the Bot's sidebar section: the section header with search, add and
 * filter actions, the Bot's own row (`lead`), its pinned and grouped channels
 * beneath it, and the menus and dialogs that manage them.
 */
import { useState, type MouseEvent, type ReactElement, type ReactNode } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { ChevronRight, Folder, FolderOpen, Hash, ListFilter, MoreHorizontal, Pin, Plus, Search } from "lucide-react";
import type { BotSideThreadInfo } from "@qianji/protocol";
import {
  buildChannelSections,
  buildSessionList,
  isChannelUnread,
  isGroupOpen,
  SCHEDULED_GROUP_KEY,
  sidebarTimeLabel,
  toggleGroup,
  type BotChannelView,
} from "./botChannelsModel";
import { BotSidebarDialog, type ChannelDialogState } from "./BotSidebarDialog";
import { BotSidebarSessions } from "./BotSidebarSessions";
import { AddMenuItems, ChannelMenu, FilterMenuItems, GroupMenuItems, SessionMenuItems, ThreadMenuItems } from "./BotSidebarMenus";
import { patchBotUi, toBotSessionFile, useBotController, useBotSnapshot, useBotUiState } from "./botStore";
import { useCloseOnScroll, useDismissMenu } from "./useDismissMenu";

interface OpenMenu {
  readonly kind: "add" | "filter" | "thread" | "group";
  readonly id?: string;
  readonly top: number;
}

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

export function BotSidebarChannels({
  ctx,
  lead,
  onStage,
  onShow,
  open,
  onToggle,
}: {
  readonly ctx?: Context;
  readonly lead: ReactNode;
  readonly onStage: boolean;
  readonly onShow: () => void;
  readonly open: boolean;
  readonly onToggle: () => void;
}): ReactElement {
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const ctrl = useBotController(ctx);
  const [query, setQuery] = useState<string | null>(null);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [dialog, setDialog] = useState<ChannelDialogState | null>(null);
  const [showAllSessions, setShowAllSessions] = useState(false);

  useDismissMenu(menu !== null, ".qj-chan-menu, .qj-chan-menu-trigger", () => setMenu(null));

  useCloseOnScroll(menu !== null, ".qj-chan-menu", () => setMenu(null));

  const view = ui.channelView;
  const groups = snapshot.sideGroups ?? [];
  const sections = buildChannelSections(snapshot.sideThreads, groups, view, query ?? "");
  const sessionList = buildSessionList(snapshot.sideThreads, view, showAllSessions);
  const patchView = (patch: Partial<BotChannelView>) => patchBotUi({ channelView: { ...view, ...patch } });

  const openMenu = (kind: OpenMenu["kind"], id?: string) => (event: MouseEvent<HTMLButtonElement>) => {
    const top = menuTop(event.currentTarget);
    setMenu((current) => (current?.kind === kind && current.id === id ? null : { kind, id, top }));
  };
  const openDialog = (next: ChannelDialogState) => {
    setMenu(null);
    setDialog(next);
  };

  const submitDialog = (value: string) => {
    if (dialog === null) return;
    const id = dialog.id ?? "";
    if (dialog.kind === "new-channel") {
      onShow();
      void ctrl.createSideChat(value);
    }
    else if (dialog.kind === "new-group") void ctrl.createSideGroup(value);
    else if (dialog.kind === "rename-group") void ctrl.renameSideGroup(id, value);
    else if (dialog.kind === "rename-channel" || dialog.kind === "rename-session") void ctrl.updateSideChat(id, { title: value });
    else void ctrl.updateSideChat(id, { instructions: value });
  };

  const renderRow = (thread: BotSideThreadInfo) => {
    const active = onStage && ui.activeView === "chat" && ui.activeSessionId === thread.sessionId;
    const unread = !active && isChannelUnread(thread, view);
    return (
      <div
        key={thread.id}
        className={`qj-chan-row${active ? " active" : ""}${unread ? " unread" : ""}`}
        data-testid="bot-channel-row"
      >
        <button
          type="button"
          className="qj-chan-link"
          title={thread.snippet ? `${thread.title}\n${thread.snippet}` : thread.title}
          aria-current={active ? "page" : undefined}
          onClick={() => {
            onShow();
            patchBotUi({ activeSessionId: thread.sessionId, activeView: "chat", modal: null });
          }}
          onDoubleClick={() => openDialog({ kind: "rename-channel", id: thread.id, initial: thread.title })}
        >
          <span className="qj-chan-icon" data-color={thread.color}>
            <Hash size={11} strokeWidth={2.4} aria-hidden="true" />
          </span>
          <span className="qj-chan-name">{thread.title}</span>
          {thread.archived === true && <span className="qj-chan-tag">已归档</span>}
          {thread.status === "running" && <span className="qj-chan-dot running" aria-label="正在运行" />}
          {unread && <span className="qj-chan-dot" aria-label="有新消息" />}
          <span className="qj-chan-time">{sidebarTimeLabel(thread.updatedAt)}</span>
        </button>
        <button
          type="button"
          className="qj-chan-more qj-chan-menu-trigger"
          aria-label={`更多频道操作 ${thread.title}`}
          onClick={openMenu("thread", thread.id)}
        >
          <MoreHorizontal size={14} strokeWidth={1.9} />
        </button>
      </div>
    );
  };

  const renderGroup = (
    key: string,
    name: string,
    threads: readonly BotSideThreadInfo[],
    action?: ReactNode,
  ) => {
    // A search or unread filter shows its matches even inside closed groups.
    const open = sections.filtering || isGroupOpen(view, key);
    const hasUnread = !open && threads.some((th) => isChannelUnread(th, view));
    return (
      <section key={key} className="qj-chan-group" aria-label={name}>
        <div className="qj-chan-row">
          <button
            type="button"
            className="qj-chan-link"
            aria-expanded={open}
            onClick={() => patchBotUi({ channelView: toggleGroup(view, key) })}
          >
            <span className="qj-chan-folder">
              {open ? <FolderOpen size={14} aria-hidden="true" /> : <Folder size={14} aria-hidden="true" />}
            </span>
            <span className="qj-chan-name">{name}</span>
            {!open && (
              <span className="qj-chan-count">
                <ChevronRight size={11} aria-hidden="true" />
                {threads.length}
              </span>
            )}
            {hasUnread && <span className="qj-chan-dot" aria-label="组内有新消息" />}
          </button>
          {action}
        </div>
        {open && threads.length > 0 && <div className="qj-chan-group-body">{threads.map(renderRow)}</div>}
      </section>
    );
  };

  const handoff = (thread: BotSideThreadInfo, kindLabel: string) => {
    setMenu(null);
    ctrl.triggerHandoff({
      id: `side-${thread.id}`,
      title: thread.title,
      kindLabel,
      summary: thread.snippet || thread.title,
      targetCwd: snapshot.botCwd,
      targetSessionFile: thread.sessionFile || toBotSessionFile(thread.sessionId),
    });
  };
  const menuThread = menu?.kind === "thread" ? snapshot.sideThreads.find((th) => th.id === menu.id) : undefined;
  const menuGroup = menu?.kind === "group" ? groups.find((group) => group.id === menu.id) : undefined;
  const nothingShown =
    sections.pinned.length + sections.groups.length + sections.ungrouped.length + sections.scheduled.length === 0;

  return (
    <div className="qj-chan-section" data-testid="bot-channels">
      {lead}
      <div className="qj-chan-head">
        <button type="button" className="qj-chan-head-title" aria-expanded={open} onClick={onToggle}>
          <span>频道</span>
          <ChevronRight size={12} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="qj-chan-action"
          aria-label="搜索频道"
          aria-pressed={query !== null}
          onClick={() => {
            if (!open) onToggle();
            setQuery((current) => (current === null ? "" : null));
          }}
        >
          <Search size={13.5} />
        </button>
        <button type="button" className="qj-chan-action qj-chan-menu-trigger" aria-label="新建频道或分组" onClick={openMenu("add")}>
          <Plus size={14} />
        </button>
        <button type="button" className="qj-chan-action qj-chan-menu-trigger" aria-label="排序与筛选" onClick={openMenu("filter")}>
          <ListFilter size={13.5} />
        </button>
      </div>

      {open && query !== null && (
        <input
          type="search"
          className="qj-input qj-chan-search"
          aria-label="搜索频道名称与内容"
          placeholder="搜索频道"
          value={query}
          autoFocus
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setQuery(null)}
        />
      )}

      {open && (
        <div className="qj-chan-scroll">
          {sections.pinned.length > 0 && (
            <section aria-label="置顶频道">
              <div className="qj-chan-caption">
                <Pin size={11} aria-hidden="true" />
                置顶
              </div>
              {sections.pinned.map(renderRow)}
            </section>
          )}
          {sections.groups.map(({ group, threads }) =>
            renderGroup(
              group.id,
              group.name,
              threads,
              <button
                type="button"
                className="qj-chan-more qj-chan-menu-trigger"
                aria-label={`更多分组操作 ${group.name}`}
                onClick={openMenu("group", group.id)}
              >
                <MoreHorizontal size={14} strokeWidth={1.9} />
              </button>,
            ),
          )}
          {sections.ungrouped.map(renderRow)}
          {sections.scheduled.length > 0 && renderGroup(SCHEDULED_GROUP_KEY, "定时任务记录", sections.scheduled)}
          {nothingShown && sections.filtering && <p className="qj-chan-empty">没有匹配的频道</p>}
        </div>
      )}

      <BotSidebarSessions
        list={sessionList}
        view={view}
        activeId={onStage && ui.activeView === "chat" ? ui.activeSessionId : null}
        showAll={showAllSessions}
        onToggleAll={() => setShowAllSessions((current) => !current)}
        onAdd={() => {
          onShow();
          void ctrl.createSideChat(undefined, undefined, "session");
        }}
        onOpen={(thread) => {
          onShow();
          patchBotUi({ activeSessionId: thread.sessionId, activeView: "chat", modal: null });
        }}
        onRename={(thread) => openDialog({ kind: "rename-session", id: thread.id, initial: thread.title })}
        onMenu={(id) => openMenu("thread", id)}
      />

      {menu?.kind === "add" && (
        <ChannelMenu label="新建" top={menu.top}>
          <AddMenuItems
            onNewChannel={() => openDialog({ kind: "new-channel" })}
            onNewGroup={() => openDialog({ kind: "new-group" })}
          />
        </ChannelMenu>
      )}
      {menu?.kind === "filter" && (
        <ChannelMenu label="排序与筛选" top={menu.top}>
          <FilterMenuItems view={view} archivedCount={sections.archivedCount} onChange={patchView} />
        </ChannelMenu>
      )}
      {menu && menuThread && (
        <ChannelMenu key={menuThread.id} label={`${menuThread.title} 操作菜单`} top={menu.top}>
          {menuThread.kind === "session" ? (
            <SessionMenuItems
              thread={menuThread}
              onPatch={(patch) => {
                setMenu(null);
                void ctrl.updateSideChat(menuThread.id, patch);
              }}
              onRename={() => openDialog({ kind: "rename-session", id: menuThread.id, initial: menuThread.title })}
              onHandoff={() => handoff(menuThread, "会话任务接力")}
              onDelete={() => {
                setMenu(null);
                void ctrl.deleteSideChat(menuThread.id);
              }}
            />
          ) : (
            <ThreadMenuItems
              thread={menuThread}
              groups={groups}
              onPatch={(patch) => {
                setMenu(null);
                void ctrl.updateSideChat(menuThread.id, patch);
              }}
              onRename={() => openDialog({ kind: "rename-channel", id: menuThread.id, initial: menuThread.title })}
              onInstructions={() =>
                openDialog({ kind: "instructions", id: menuThread.id, initial: menuThread.instructions })
              }
              onHandoff={() => handoff(menuThread, "频道任务接力")}
              onDelete={() => {
                setMenu(null);
                void ctrl.deleteSideChat(menuThread.id);
              }}
            />
          )}
        </ChannelMenu>
      )}
      {menu && menuGroup && (
        <ChannelMenu key={menuGroup.id} label={`${menuGroup.name} 操作菜单`} top={menu.top}>
          <GroupMenuItems
            group={menuGroup}
            onRename={() => openDialog({ kind: "rename-group", id: menuGroup.id, initial: menuGroup.name })}
            onDelete={() => {
              setMenu(null);
              void ctrl.deleteSideGroup(menuGroup.id);
            }}
          />
        </ChannelMenu>
      )}
      {dialog && <BotSidebarDialog state={dialog} onClose={() => setDialog(null)} onSubmit={submitDialog} />}
    </div>
  );
}
