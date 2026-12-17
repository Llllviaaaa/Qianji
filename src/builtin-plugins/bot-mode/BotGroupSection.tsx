/** The 群组 section of the sidebar: each group, and the button that makes one. */
import { useState, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { Plus } from "lucide-react";
import { BOT_GROUP_MIN_MEMBERS } from "@qianji/protocol";
import { MemberAvatar } from "./BotGroupChat";
import { BotGroupDialog } from "./BotGroupDialog";
import { openGroup, useBotGroups } from "./botGroups";
import { useBotRoster } from "./botRoster";
import { sidebarTimeLabel } from "./botSessionsModel";
import { useBotUiState } from "./botUiAtoms";
import { useBotGroupActions } from "./useBotGroupActions";

export function BotGroupSection(props: { readonly ctx?: Context; readonly showStage: () => void }): ReactElement | null {
  const groups = useBotGroups();
  const roster = useBotRoster();
  const ui = useBotUiState();
  const actions = useBotGroupActions(props.ctx);
  const [creating, setCreating] = useState(false);
  const inUse = (roster ?? []).filter((b) => !b.archived && b.loadError === undefined);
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
        const active = ui.activeGroupId === group.id;
        const members = group.memberIds.flatMap((id) => inUse.filter((b) => b.id === id));
        return (
          <div key={group.id} className={`qj-chan-row qj-bot-group-row${active ? " active" : ""}`} data-testid="bot-group-row">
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
