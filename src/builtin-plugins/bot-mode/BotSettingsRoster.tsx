import { useState, type ReactNode } from "react";
import { Plus, SlidersHorizontal } from "lucide-react";
import type { Context } from "@deepseek-ai/cordis";
import { PRIMARY_BOT_ID, type BotRosterEntry } from "@qianji/protocol";
import { BotCompanionAvatar } from "./BotAvatarArt";
import { BotEditDialog, BotFormDialog } from "./BotRosterDialog";
import { freshPreset } from "./avatar/botAvatarStatus";
import { useBotController, useBotSnapshot } from "./botStore";
import { useBotRoster } from "./botRoster";
import { useBotRosterActions } from "./useBotRosterActions";

export function BotSettingsRoster({ ctx, pendingPath, renderActions }: {
  readonly ctx?: Context;
  readonly pendingPath: boolean;
  readonly renderActions?: (children: ReactNode) => ReactNode;
}) {
  const snapshot = useBotSnapshot();
  const { refresh } = useBotController(ctx);
  const actions = useBotRosterActions(ctx, refresh);
  const entries = useBotRoster();
  const [dialog, setDialog] = useState<BotRosterEntry | "new" | null>(null);
  const [expanded, setExpanded] = useState(false);
  const bots = (entries ?? []).filter(bot => !bot.archived && bot.loadError === undefined);
  const current = snapshot.botId ?? PRIMARY_BOT_ID;
  const selected = bots.find(bot => bot.id === current);
  const visible = expanded ? bots : selected && bots.indexOf(selected) >= 4
    ? [...bots.slice(0, 3), selected] : bots.slice(0, 4);
  if (!bots.length) return null;
  const add = <button type="button" className="primary-button qj-new-bot" disabled={pendingPath} onClick={() => setDialog("new")}>
    <Plus size={16} aria-hidden />新建分身
  </button>;
  return (
    <section className="qj-bset-group qj-bot-roster" aria-label="我的分身">
      <div className="qj-bset-group-head">
        <h2 className="qj-bset-group-title">我的分身</h2>
        {renderActions ? renderActions(add) : add}
      </div>
      {pendingPath && <p role="status">工作目录还没保存。请先保存或还原路径，再切换分身。</p>}
      {visible.map(bot => (
        <div key={bot.id} className="qj-bset-row" aria-current={bot.id === current ? "true" : undefined}>
          <BotCompanionAvatar preset={bot.avatarPreset} customDataUrl={bot.customAvatarDataUrl} size={38} />
          <div className="qj-bset-row-copy">
            <strong className="qj-bset-row-title">{bot.displayName}</strong>
            <div className="qj-bset-row-desc">
              {bot.pendingApprovals ? `有 ${bot.pendingApprovals} 项操作等待批准` : bot.status === "running"
                ? "任务进行中" : bot.isPrimary ? "默认分身" : "独立的对话、记忆和自动化任务"}
            </div>
          </div>
          {bot.id === current ? <span className="qj-bot-current">正在使用</span> :
            <button type="button" className="qj-bset-text-link" disabled={pendingPath}
              aria-label={`切换到${bot.displayName}`} onClick={() => actions.open(bot)}>切换</button>}
          <button type="button" className="qj-bset-btn soft sm" aria-label={`编辑分身 ${bot.displayName}`}
            onClick={() => setDialog(bot)}><SlidersHorizontal size={15} />设置</button>
        </div>
      ))}
      {bots.length > 4 && <button type="button" className="qj-bset-text-link" onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}>{expanded ? "收起" : `查看全部 ${bots.length} 个分身`}</button>}
      {dialog === "new" ? <BotFormDialog initial={{ displayName: "", avatarPreset: freshPreset(bots), purpose: "" }}
        onClose={() => setDialog(null)} onSubmit={actions.create} /> :
        dialog && <BotEditDialog bot={dialog} read={actions.readDetails} onClose={() => setDialog(null)}
          onSubmit={(before, after) => actions.edit(dialog, before, after)} />}
    </section>
  );
}
