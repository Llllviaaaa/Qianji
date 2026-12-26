/**
 * The chats under the Bot on screen: read from its snapshot, which is fresher than the
 * roster, and managed from here (pin, rename, archive, hand to the workbench, delete).
 */
import { useEffect, useState, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import type { BotSideThreadInfo } from "@qianji/protocol";
import { BotRenameDialog, type RenameDialogState } from "./BotSidebarDialog";
import { BotSessionRows } from "./BotSessionRows";
import { menuTop, SessionMenuItems, SidebarMenu } from "./BotSidebarMenus";
import { buildSessionList, isSessionUnread, markSessionSeen } from "./botSessionsModel";
import { patchBotUi, toBotSessionFile, useBotController, useBotSnapshot, useBotUiState } from "./botStore";
import { useCloseOnScroll, useDismissMenu } from "./useDismissMenu";

export function BotCurrentSessions(props: {
  readonly ctx?: Context;
  readonly botName: string;
  readonly mainUpdatedAt: number;
  /** The Bot stage is showing, not the workbench. */
  readonly onStage: boolean;
  readonly onShow: () => void;
  readonly showAll: boolean;
  readonly onToggleAll: () => void;
}): ReactElement {
  const { onStage, onShow } = props;
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const ctrl = useBotController(props.ctx);
  const [menu, setMenu] = useState<{ readonly id: string; readonly top: number } | null>(null);
  const [rename, setRename] = useState<RenameDialogState | null>(null);

  useDismissMenu(menu !== null, ".qj-chan-menu, .qj-chan-menu-trigger", () => setMenu(null));
  useCloseOnScroll(menu !== null, ".qj-chan-menu", () => setMenu(null));

  const chatOpen = onStage && ui.activeView === "chat" && ui.activeGroupId === null;
  const activeSessionId = chatOpen ? ui.activeSessionId : null;

  // Reading a chat clears its unread dot.
  const openThread = snapshot.sideThreads.find((th) => th.sessionId === activeSessionId);
  useEffect(() => {
    if (openThread && isSessionUnread(openThread, ui.sessionView)) {
      patchBotUi({ sessionView: markSessionSeen(ui.sessionView, openThread) });
    }
  }, [openThread, ui.sessionView]);

  const list = buildSessionList(snapshot.sideThreads, ui.sessionView, { showAll: props.showAll });
  const menuThread = menu ? snapshot.sideThreads.find((th) => th.id === menu.id) : undefined;

  const handoff = (thread: BotSideThreadInfo) => {
    setMenu(null);
    ctrl.triggerHandoff({
      id: `side-${thread.id}`,
      title: thread.title,
      kindLabel: "会话任务接力",
      summary: thread.snippet || thread.title,
      targetCwd: snapshot.botCwd,
      returnSessionId: thread.sessionId,
      targetSessionFile: thread.sessionFile || toBotSessionFile(thread.sessionId),
    });
  };

  return (
    <>
      <BotSessionRows
        botName={props.botName}
        mainUpdatedAt={props.mainUpdatedAt}
        mainActive={chatOpen && (ui.activeSessionId === null || ui.activeSessionId === snapshot.mainSessionId)}
        shown={list.shown}
        hidden={list.hidden}
        showAll={props.showAll}
        activeSessionId={activeSessionId}
        view={ui.sessionView}
        onOpenMain={() => {
          onShow();
          patchBotUi({ activeSessionId: null, activeView: "chat", modal: null });
        }}
        onOpen={(thread) => {
          onShow();
          patchBotUi({ activeSessionId: thread.sessionId, activeView: "chat", modal: null });
        }}
        onToggleAll={props.onToggleAll}
        onRename={(thread) => setRename({ id: thread.id, initial: thread.title })}
        onMenu={(thread, trigger) => {
          const top = menuTop(trigger);
          setMenu((open) => (open?.id === thread.id ? null : { id: thread.id, top }));
        }}
      />
      {menu && menuThread && (
        <SidebarMenu key={menuThread.id} label={`${menuThread.title} 操作菜单`} top={menu.top}>
          <SessionMenuItems
            thread={menuThread}
            onPatch={(patch) => {
              setMenu(null);
              void ctrl.updateSideChat(menuThread.id, patch);
            }}
            onRename={() => {
              setMenu(null);
              setRename({ id: menuThread.id, initial: menuThread.title });
            }}
            onHandoff={() => handoff(menuThread)}
            onDelete={() => {
              setMenu(null);
              void ctrl.deleteSideChat(menuThread.id);
            }}
          />
        </SidebarMenu>
      )}
      {rename && (
        <BotRenameDialog
          state={rename}
          onClose={() => setRename(null)}
          onSubmit={(title) => void ctrl.updateSideChat(rename.id, { title })}
        />
      )}
    </>
  );
}
