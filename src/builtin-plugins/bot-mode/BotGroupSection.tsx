/** The 群组 section of the sidebar: each group, and the button that makes one. */
import { useEffect, useState, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { Plus } from "lucide-react";
import { BOT_GROUP_MIN_MEMBERS } from "@qianji/protocol";
import { MemberAvatar } from "./BotGroupChat";
import { BotGroupDialog } from "./BotGroupDialog";
import { groupSeenKey, openGroup, useBotGroups } from "./botGroups";
import { useBotRoster } from "./botRoster";
import { isSessionUnread, markSessionSeen, sidebarTimeLabel } from "./botSessionsModel";
import { patchBotUi, useBotUiState } from "./botUiAtoms";
import { useBotGroupActions } from "./useBotGroupActions";

const seenOf = (g: { readonly id: string; readonly updatedAt: number }) => ({ sessionId: groupSeenKey(g.id), updatedAt: g.updatedAt });

export function BotGroupSection(props: { readonly ctx?: Context; readonly onStage: boolean; readonly showStage: () => void }): ReactElement | null {
  const groups = useBotGroups();
  const roster = useBotRoster();
  const ui = useBotUiState();
  const actions = useBotGroupActions(props.ctx);
  const [creating, setCreating] = useState(false);
  const inUse = (roster ?? []).filter((b) => !b.archived && b.loadError === undefined);
  const onStage = props.onStage && ui.activeView === "chat";

  // Reading a group clears its unread dot.
  const open = onStage ? groups?.find((g) => g.id === ui.activeGroupId) : undefined;
  useEffect(() => {
    if (open && isSessionUnread(seenOf(open), ui.sessionView)) {
      patchBotUi({ sessionView: markSessionSeen(ui.sessionView, seenOf(open)) });
    }
  }, [open, ui.sessionView]);

  // A group needs two Bots; with fewer there is nothing to offer.
  if (groups === undefined || (groups.length === 0 && inUse.length < BOT_GROUP_MIN_MEMBERS)) return null;

  return (
    <>
      <div className="qj-chan-head qj-bot-group-section-head">
        <span className="qj-chan-head-title">群组</span>
        <button type="button" className="qj-chan-action" aria-label="新建群组" onClick={() => setCreating(true)}>
          <Plus size={14} />
        </button>
      </div>
      {groups.map((group) => {
        const active = onStage && ui.activeGroupId === group.id;
        const unread = !active && group.speaking === undefined && isSessionUnread(seenOf(group), ui.sessionView);
        const members = group.memberIds.flatMap((id) => inUse.filter((b) => b.id === id));
        return (
          <div key={group.id} className={`qj-chan-row qj-bot-group-row${active ? " active" : ""}${unread ? " unread" : ""}`} data-testid="bot-group-row">
            <button
              type="button"
              className="qj-chan-link"
              title={group.snippet ?? group.name}
              aria-current={active ? "page" : undefined}
              onClick={() => {
                props.showStage();
                openGroup(group.id);
              }}
            >
              <span className="qj-bot-group-faces" aria-hidden="true">
                {members.slice(0, 3).map((m) => <MemberAvatar key={m.id} bot={m} size={16} />)}
              </span>
              <span className="qj-chan-name">{group.name}</span>
              {group.speaking !== undefined && <span className="qj-chan-dot running" aria-label="正在回复" />}
              {unread && <span className="qj-chan-dot" aria-label="有新消息" />}
              {group.paused === true && <span className="qj-chan-tag">已暂停</span>}
              <span className="qj-chan-time">{sidebarTimeLabel(group.updatedAt)}</span>
            </button>
          </div>
        );
      })}
      {groups.length === 0 && <p className="qj-chan-empty">把几个 Bot 拉进一个聊天室</p>}
      {creating && (
        <BotGroupDialog
          bots={inUse}
          onClose={() => setCreating(false)}
          onSubmit={async (details) => {
            const made = await actions.create(details);
            if (made) props.showStage();
            return made;
          }}
        />
      )}
    </>
  );
}
