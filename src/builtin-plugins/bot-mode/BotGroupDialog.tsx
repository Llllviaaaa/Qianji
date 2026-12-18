/** The form for a new group or an existing one: its name, its Bots and who answers. */
import { useState, type FormEvent, type ReactElement } from "react";
import { Button, Dialog, Input, Select } from "@qianji/client-primitives";
import { BOT_GROUP_MIN_MEMBERS, type BotGroupInfo, type BotGroupReply, type BotRosterEntry } from "@qianji/protocol";
import { BotCompanionAvatar } from "./BotAvatarArt";
import { replyKey, replyOfKey, replyOptions } from "./botGroups";

const NAME_LIMIT = 40;

export interface BotGroupDetails {
  readonly name: string;
  readonly memberIds: string[];
  readonly reply: BotGroupReply;
}

/** The reply that applies: the one picked while it still fits, else the first Bot, as Orca has it. */
export function effectiveReply(picked: string | null, memberIds: readonly string[]): string {
  const valid = (key: string) => !key.startsWith("bot:") || memberIds.includes(key.slice(4));
  if (picked !== null && valid(picked)) return picked;
  if (picked !== null) return "mentions";
  return memberIds[0] ? `bot:${memberIds[0]}` : "mentions";
}

export function BotGroupDialog(props: {
  /** The group being edited; absent for a new one. */
  readonly group?: BotGroupInfo;
  /** The Bots in use. */
  readonly bots: readonly BotRosterEntry[];
  readonly onClose: () => void;
  readonly onSubmit: (details: BotGroupDetails) => Promise<boolean>;
}): ReactElement {
  const { group, bots, onClose, onSubmit } = props;
  const [name, setName] = useState(group?.name ?? "");
  const [memberIds, setMemberIds] = useState<string[]>(group?.memberIds.filter((id) => bots.some((b) => b.id === id)) ?? []);
  const [picked, setPicked] = useState<string | null>(group ? replyKey(group.reply) : null);
  const [busy, setBusy] = useState(false);

  const members = memberIds.flatMap((id) => bots.filter((b) => b.id === id));
  const suggested = members.map((m) => m.displayName).join("、").slice(0, NAME_LIMIT);
  const reply = effectiveReply(picked, memberIds);
  const enough = memberIds.length >= BOT_GROUP_MIN_MEMBERS;

  const toggle = (id: string) =>
    setMemberIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!enough || busy) return;
    setBusy(true);
    void onSubmit({ name: name.trim() || suggested, memberIds, reply: replyOfKey(reply) }).then((done) => {
      if (done) onClose();
      else setBusy(false);
    });
  };

  return (
    <Dialog
      open
      className="qj-bot-form-dialog"
      title={group ? `编辑 ${group.name}` : "新建群组"}
      description={group ? undefined : "群组中的 Bot 共用一个聊天室。用 @名称 叫某个 Bot，@所有人 叫全部。"}
      onOpenChange={(open) => !open && onClose()}
    >
      <form
        className="qj-chan-dialog qj-bot-form"
        onSubmit={submit}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) submit(event);
        }}
      >
        <label className="qj-bot-form-field">
          <span>名称</span>
          <Input
            aria-label="群组名称"
            maxLength={NAME_LIMIT}
            value={name}
            placeholder={suggested || "例如：周报小组"}
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <fieldset className="qj-bot-form-field qj-bot-group-members">
          <legend>成员（至少 {BOT_GROUP_MIN_MEMBERS} 个）</legend>
          {bots.map((bot) => (
            <label key={bot.id} className="qj-bot-group-member">
              <input type="checkbox" checked={memberIds.includes(bot.id)} onChange={() => toggle(bot.id)} />
              <BotCompanionAvatar preset={bot.avatarPreset} customDataUrl={bot.customAvatarDataUrl} size={20} status="idle" label="" />
              <span>{bot.displayName}</span>
            </label>
          ))}
        </fieldset>
        <label className="qj-bot-form-field">
          <span>回复</span>
          <Select
            aria-label="谁来回复"
            value={reply}
            options={replyOptions(members)}
            onValueChange={setPicked}
          />
        </label>
        <p className="qj-bot-form-first">没有 @ 任何 Bot 的消息由这里选的来回复；其他 Bot 被 @ 时才开口。</p>
        <div className="qj-chan-dialog-actions">
          <Button type="button" variant="ghost" onClick={onClose}>取消</Button>
          <Button variant="primary" type="submit" title="Ctrl+Enter" disabled={!enough || busy}>{group ? "保存" : "创建"}</Button>
        </div>
      </form>
    </Dialog>
  );
}
