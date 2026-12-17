/** A group chat on the stage: the room, who is answering, and a composer that completes `@` names. */
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { Settings2, Square, Trash2 } from "lucide-react";
import { Button, Dialog, Markdown, Select } from "@qianji/client-primitives";
import { BOT_GROUP_EVERYONE, type BotGroupMessage, type BotRosterEntry } from "@qianji/protocol";
import { BotCompanionAvatar } from "./BotAvatarArt";
import { BotGroupDialog } from "./BotGroupDialog";
import { mentionAt, replyKey, replyOfKey, replyOptions, useBotGroupView } from "./botGroups";
import { useBotRoster } from "./botRoster";
import { useBotGroupActions } from "./useBotGroupActions";

export function MemberAvatar(props: { readonly bot?: BotRosterEntry; readonly size: number }): ReactElement {
  const { bot, size } = props;
  return bot
    ? <BotCompanionAvatar preset={bot.avatarPreset} customDataUrl={bot.customAvatarDataUrl} size={size} status="idle" label="" />
    : <span className="qj-bot-group-gone" style={{ width: size, height: size }} aria-hidden="true" />;
}

function Message({ message, bot }: { readonly message: BotGroupMessage; readonly bot?: BotRosterEntry }): ReactElement {
  if (message.from === "system") return <p className="qj-bot-group-note" data-testid="bot-group-note">{message.text}</p>;
  if (message.from === "user") {
    return (
      <div className="qj-bot-group-msg user" data-testid="bot-group-message">
        <div className="qj-bot-group-bubble">{message.text}</div>
      </div>
    );
  }
  return (
    <div className={`qj-bot-group-msg${message.failed ? " failed" : ""}`} data-testid="bot-group-message">
      <MemberAvatar bot={bot} size={28} />
      <div className="qj-bot-group-said">
        <span className="qj-bot-group-name">{message.name}</span>
        <div className="qj-bot-group-bubble"><Markdown content={message.text} /></div>
      </div>
    </div>
  );
}

function Composer(props: {
  readonly names: readonly string[];
  readonly busy: boolean;
  readonly onSend: (text: string) => Promise<boolean>;
  readonly onStop: () => void;
}): ReactElement {
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const box = useRef<HTMLTextAreaElement>(null);
  const typing = mentionAt(text, caret);
  const choices = typing
    ? [BOT_GROUP_EVERYONE, ...props.names].filter((n) => n.toLowerCase().startsWith(typing.query.toLowerCase()))
    : [];
  const index = Math.min(pick, Math.max(0, choices.length - 1));

  const complete = (name: string) => {
    if (!typing) return;
    const next = `${text.slice(0, typing.start)}@${name} ${text.slice(caret)}`;
    const at = typing.start + name.length + 2;
    setText(next);
    setCaret(at);
    requestAnimationFrame(() => box.current?.setSelectionRange(at, at));
  };
  const send = () => {
    const value = text.trim();
    if (value === "") return;
    setText("");
    setCaret(0);
    void props.onSend(value).then((sent) => { if (!sent) setText(value); });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (choices.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      setPick((index + (event.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length);
    } else if (choices.length > 0 && (event.key === "Enter" || event.key === "Tab")) {
      event.preventDefault();
      complete(choices[index] ?? "");
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };

  return (
    <div className="qj-bot-group-composer">
      {choices.length > 0 && (
        <ul className="qj-bot-group-mentions" role="listbox" aria-label="提及">
          {choices.map((name, i) => (
            <li key={name} role="option" aria-selected={i === index}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); complete(name); }}>@{name}</button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={box}
        className="qj-input"
        aria-label="群聊消息"
        placeholder="发消息，@ 叫某个 Bot"
        rows={2}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setCaret(e.target.selectionStart);
          setPick(0);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
      />
      {props.busy
        ? <Button variant="secondary" onClick={props.onStop}><Square size={12} aria-hidden="true" />停止</Button>
        : <Button variant="primary" onClick={send} disabled={text.trim() === ""}>发送</Button>}
    </div>
  );
}

export function BotGroupChat(props: { readonly ctx?: Context; readonly groupId: string }): ReactElement {
  const group = useBotGroupView();
  const roster = useBotRoster() ?? [];
  const actions = useBotGroupActions(props.ctx);
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const count = group?.messages.length ?? 0;
  const speaking = group?.speaking;
  useLayoutEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [count, speaking]);

  if (!group || group.id !== props.groupId) return <div className="qj-bot-group" data-testid="bot-group-chat" />;
  const inUse = roster.filter((b) => !b.archived && b.loadError === undefined);
  const members = group.memberIds.flatMap((id) => roster.filter((b) => b.id === id));
  const botOf = (id: string) => roster.find((b) => b.id === id);
  const busy = speaking !== undefined || (group.queued ?? []).length > 0;

  return (
    <div className="qj-bot-group" data-testid="bot-group-chat">
      <header className="qj-bot-group-head">
        <div className="qj-bot-group-faces" aria-hidden="true">
          {members.slice(0, 3).map((m) => <MemberAvatar key={m.id} bot={m} size={26} />)}
        </div>
        <div className="qj-bot-group-title">
          <h2>{group.name}</h2>
          <span>{members.map((m) => m.displayName).join("、")}</span>
        </div>
        <label className="qj-bot-group-reply">
          <span>回复</span>
          <Select
            aria-label="谁来回复"
            value={replyKey(group.reply)}
            options={replyOptions(members)}
            onValueChange={(key) => void actions.update(group.id, { reply: replyOfKey(key) })}
          />
        </label>
        <button type="button" className="qj-chan-action" aria-label="编辑群组" onClick={() => setDialog("edit")}>
          <Settings2 size={15} />
        </button>
        <button type="button" className="qj-chan-action" aria-label="删除群组" onClick={() => setDialog("delete")}>
          <Trash2 size={15} />
        </button>
      </header>

      <div className="qj-bot-group-messages" ref={list}>
        {group.messages.length === 0 && (
          <p className="qj-bot-group-note">
            {group.reply.mode === "mentions" ? "这个群组只在被 @ 时回复。" : "发一条消息开始。"}用 @名称 叫某个 Bot，@所有人 叫全部。
          </p>
        )}
        {group.messages.map((m) => <Message key={m.id} message={m} bot={botOf(m.from)} />)}
        {speaking && (
          <p className="qj-bot-group-typing" data-testid="bot-group-typing">{botOf(speaking)?.displayName ?? "Bot"} 正在回复…</p>
        )}
      </div>

      <Composer
        names={members.map((m) => m.displayName)}
        busy={busy}
        onSend={(text) => actions.send(group.id, text)}
        onStop={() => void actions.stop(group.id)}
      />

      {dialog === "edit" && (
        <BotGroupDialog
          group={group}
          bots={inUse}
          onClose={() => setDialog(null)}
          onSubmit={(details) => actions.update(group.id, details)}
        />
      )}
      {dialog === "delete" && (
        <Dialog
          open
          title={`删除「${group.name}」？`}
          description="群聊记录会删除，无法恢复。成员 Bot 本身不受影响。"
          onOpenChange={(open) => !open && setDialog(null)}
        >
          <div className="qj-chan-dialog-actions">
            <Button variant="ghost" onClick={() => setDialog(null)}>取消</Button>
            <Button variant="danger" onClick={() => { setDialog(null); void actions.remove(group.id); }}>删除</Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
