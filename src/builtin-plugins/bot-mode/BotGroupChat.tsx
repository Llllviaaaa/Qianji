/** A group chat on the stage: the room, who is answering, and a composer that completes `@` names. */
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { Bell, BellOff, ImagePlus, RotateCcw, Settings2, Square, Trash2 } from "lucide-react";
import { Button, Dialog, Markdown, Select } from "@qianji/client-primitives";
import {
  BOT_GROUP_EVERYONE, BOT_GROUP_IMAGE_LIMIT, BOT_GROUP_IMAGE_TYPES,
  type BotGroupImageUpload, type BotGroupMessage, type BotRosterEntry,
} from "@qianji/protocol";
import { useSessionHandle } from "@qianji/client";
import { useStoreValue } from "@qianji/client-store";
import { BotCompanionAvatar } from "./BotAvatarArt";
import { stripBotThinking } from "./botChatMessageFilter";
import { BotGroupDialog } from "./BotGroupDialog";
import { BotGroupReplies } from "./BotGroupReplies";
import { BotDraftHandoff } from "./BotDraftHandoff";
import { groupDraft, imageDrafts, restoredGroupText, saveGroupDraft } from "./botDraftStorage";
import { MessageImages, PendingImages, readGroupImages } from "./BotGroupImages";
import { groupMuteKey, setReplyMuted, useReplyMuted } from "./botReplyNotices";
import { botGroupFocusStore, mentionAt, replyKey, replyOfKey, replyOptions, useBotGroupView } from "./botGroups";
import { useBotRoster } from "./botRoster";
import { toBotSessionFile } from "./botUiAtoms";
import { useBotGroupActions } from "./useBotGroupActions";

export function MemberAvatar(props: { readonly bot?: BotRosterEntry; readonly size: number }): ReactElement {
  const { bot, size } = props;
  return bot
    ? <BotCompanionAvatar preset={bot.avatarPreset} customDataUrl={bot.customAvatarDataUrl} size={size} status="idle" label="" />
    : <span className="qj-bot-group-gone" style={{ width: size, height: size }} aria-hidden="true" />;
}

const said = (at: number) => new Date(at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

function Message({ message, bot, onRetry, images }: {
  readonly message: BotGroupMessage;
  /** The message's images, drawn by the chat, which knows the group. */
  readonly images?: ReactElement;
  readonly bot?: BotRosterEntry;
  /** Set when this failed reply can be asked for again. */
  readonly onRetry?: () => void;
}): ReactElement {
  if (message.from === "system") return <p className="qj-bot-group-note" data-testid="bot-group-note">{message.text}</p>;
  if (message.from === "user") {
    return (
      <div className="qj-bot-group-msg user" data-testid="bot-group-message" data-message-id={message.id} title={said(message.at)}>
        {images}
        {message.text !== "" && <div className="qj-bot-group-bubble">{message.text}</div>}
      </div>
    );
  }
  return (
    <div className={`qj-bot-group-msg${message.failed ? " failed" : ""}`} data-testid="bot-group-message" data-message-id={message.id} title={said(message.at)}>
      <MemberAvatar bot={bot} size={28} />
      <div className="qj-bot-group-said">
        <span className="qj-bot-group-name">{message.name}</span>
        <div className="qj-bot-group-bubble"><Markdown content={message.text} /></div>
        {onRetry && (
          <button type="button" className="qj-bot-group-retry" onClick={onRetry}>
            <RotateCcw size={12} />重试
          </button>
        )}
      </div>
    </div>
  );
}

/** What the Bot answering has written so far: its words after the group's last message to it. */
export function liveText(messages: ReadonlyArray<{ readonly role: string; readonly content: string }>): string {
  const lastUser = messages.map((m) => m.role).lastIndexOf("user");
  const said = messages.slice(lastUser + 1).filter((m) => m.role === "assistant");
  for (let i = said.length - 1; i >= 0; i -= 1) {
    const text = stripBotThinking(said[i]?.content ?? "").trim();
    if (text !== "") return text;
  }
  return "";
}

/** The reply under way, followed in the chat the group keeps for that Bot. */
function LiveReply(props: {
  readonly ctx?: Context;
  readonly sessionId?: string;
  readonly bot?: BotRosterEntry;
  readonly name: string;
}): ReactElement {
  const cwd = props.bot?.botCwd;
  // Attaches to the chat as it is: no model or mode is set, so nothing about it changes.
  const handle = useSessionHandle(
    props.sessionId && cwd ? toBotSessionFile(props.sessionId) : null,
    { harness: "bot", isolated: false, autoStart: true, cwd },
    props.ctx,
  );
  const text = liveText(handle.snapshot?.messages ?? []);
  const row = useRef<HTMLDivElement>(null);
  // Keep the words being written in view as they grow.
  useLayoutEffect(() => {
    row.current?.scrollIntoView?.({ block: "nearest" });
  }, [text.length]);
  if (text === "") return <p className="qj-bot-group-typing" data-testid="bot-group-typing">{props.name} 正在回复…</p>;
  return (
    <div className="qj-bot-group-msg live" data-testid="bot-group-live" ref={row}>
      <MemberAvatar bot={props.bot} size={28} />
      <div className="qj-bot-group-said">
        <span className="qj-bot-group-name">{props.name} · 正在回复</span>
        <div className="qj-bot-group-bubble"><Markdown content={text} isStreaming /></div>
      </div>
    </div>
  );
}

function Composer(props: {
  readonly groupId: string;
  readonly names: readonly string[];
  readonly busy: boolean;
  readonly onSend: (text: string, images: BotGroupImageUpload[]) => Promise<boolean>;
  readonly onError: (message: string) => void;
  readonly onStop: () => void;
}): ReactElement {
  const [text, setDraft] = useState(() => groupDraft(props.groupId));
  const setText = (next: string) => {
    saveGroupDraft(props.groupId, next);
    setDraft(next);
  };
  const [caret, setCaret] = useState(text.length);
  const [images, setPictures] = useState<BotGroupImageUpload[]>(() => imageDrafts.get(props.groupId) ?? []);
  const setImages = (next: BotGroupImageUpload[]) => {
    if (next.length === 0) imageDrafts.delete(props.groupId);
    else imageDrafts.set(props.groupId, next);
    setPictures(next);
  };
  const picker = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(0);
  const addFiles = (files: readonly File[]) => {
    if (files.length === 0) return;
    const before = imageDrafts.get(props.groupId) ?? [];
    setReading((n) => n + 1);
    void readGroupImages(files, BOT_GROUP_IMAGE_LIMIT - before.length, props.onError).then((read) => {
      // Another paste may have landed while these were read: the limit holds over both
      const all = [...(imageDrafts.get(props.groupId) ?? []), ...read];
      if (all.length > BOT_GROUP_IMAGE_LIMIT) props.onError(`一条消息最多 ${BOT_GROUP_IMAGE_LIMIT} 张图片`);
      if (read.length > 0) setImages(all.slice(0, BOT_GROUP_IMAGE_LIMIT));
    }).finally(() => setReading((n) => n - 1));
  };
  const [pick, setPick] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const typing = mentionDismissed ? null : mentionAt(text, caret);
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
  // Images still being read would be left out: wait for them
  const empty = (text.trim() === "" && images.length === 0) || reading > 0;
  const send = () => {
    const value = text.trim();
    const sending = images;
    if (empty) return;
    setText("");
    setImages([]);
    setCaret(0);
    void props.onSend(value, sending).then((sent) => {
      if (sent) return;
      // Put it back ahead of whatever was typed or added since
      const typed = groupDraft(props.groupId);
      setText(typed === "" ? value : `${value}\n${typed}`);
      setImages([...sending, ...(imageDrafts.get(props.groupId) ?? [])].slice(0, BOT_GROUP_IMAGE_LIMIT));
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.shiftKey) return;
    if (choices.length > 0 && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setMentionDismissed(true);
    } else if (choices.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      setPick((index + (event.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length);
    } else if (choices.length > 0 && (event.key === "Enter" || event.key === "Tab")) {
      event.preventDefault();
      complete(choices[index] ?? "");
    } else if (event.key === "Enter") {
      event.preventDefault();
      send();
    }
  };

  return (
    <div
      className="qj-bot-group-composer"
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
      onDrop={(e) => {
        if (e.dataTransfer.files.length === 0) return;
        e.preventDefault();
        addFiles([...e.dataTransfer.files]);
      }}
    >
      <BotDraftHandoff key={text} text={text} />
      {restoredGroupText(props.groupId) && (
        <small role="status" className="qj-bot-group-pending">只恢复了草稿文字。发送前请重新添加需要的图片。</small>
      )}
      <PendingImages images={images} onRemove={(i) => setImages(images.filter((_, at) => at !== i))} />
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
        autoFocus
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setMentionDismissed(false);
          setCaret(e.target.selectionStart);
          setPick(0);
        }}
        onSelect={(e) => {
          const at = e.currentTarget.selectionStart;
          if (at !== caret) setMentionDismissed(false);
          setCaret(at);
        }}
        onKeyDown={onKeyDown}
        onPaste={(e) => {
          const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
          if (files.length === 0) return;
          e.preventDefault();
          addFiles(files);
        }}
      />
      <input
        ref={picker}
        type="file"
        accept={BOT_GROUP_IMAGE_TYPES.join(",")}
        multiple
        hidden
        aria-label="选择图片"
        onChange={(e) => {
          addFiles([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        className="qj-chan-action"
        aria-label="添加图片"
        disabled={images.length >= BOT_GROUP_IMAGE_LIMIT}
        onClick={() => picker.current?.click()}
      >
        <ImagePlus size={16} />
      </button>
      {props.busy && <Button variant="secondary" onClick={props.onStop}><Square size={12} aria-hidden="true" />停止</Button>}
      {/* A message sent while a Bot answers waits its turn */}
      {(!props.busy || !empty) && (
        <Button variant="primary" onClick={send} disabled={empty}>发送</Button>
      )}
    </div>
  );
}

export function BotGroupChat(props: { readonly ctx?: Context; readonly groupId: string }): ReactElement {
  const group = useBotGroupView();
  const roster = useBotRoster() ?? [];
  const actions = useBotGroupActions(props.ctx);
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const muted = useReplyMuted(groupMuteKey(props.groupId));
  const list = useRef<HTMLDivElement>(null);
  const count = group?.messages.length ?? 0;
  const speaking = group?.speaking;
  const shown = group?.id === props.groupId;
  const focus = useStoreValue(botGroupFocusStore);
  const keepPlace = useRef(false);
  useLayoutEffect(() => {
    if (keepPlace.current) {
      // The run that follows showing a search hit: stay on it
      keepPlace.current = false;
      return;
    }
    const found = focus === null ? null : list.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(focus)}"]`);
    if (found) {
      // A search hit: show it and mark it for a moment
      keepPlace.current = true;
      botGroupFocusStore.set(null);
      found.scrollIntoView?.({ block: "center" });
      found.classList.add("found");
      setTimeout(() => found.classList.remove("found"), 1600);
      return;
    }
    if (shown) botGroupFocusStore.set(null);
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [count, speaking, shown, focus]);

  if (!group || group.id !== props.groupId) return <div className="qj-bot-group" data-testid="bot-group-chat" />;
  const inUse = roster.filter((b) => !b.archived && b.loadError === undefined);
  const primary = roster.find((bot) => bot.isPrimary);
  // Archived members stay in the group, marked, but cannot be called on
  const members = group.memberIds.flatMap((id) => roster.filter((b) => b.id === id))
    .map((m) => (m.archived ? { ...m, displayName: `${m.displayName}（已归档）` } : m));
  const callable = members.filter((m) => !m.archived && m.loadError === undefined);
  const botOf = (id: string) => roster.find((b) => b.id === id);
  const busy = speaking !== undefined || (group.queued ?? []).length > 0;
  // A failed reply can be asked for again while it is its Bot's latest and the Bot is free
  const canRetry = (m: BotGroupMessage, at: number) =>
    m.failed === true && callable.some((b) => b.id === m.from) && speaking !== m.from &&
    !(group.queued ?? []).includes(m.from) && !group.messages.slice(at + 1).some((later) => later.from === m.from);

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
        <BotGroupReplies key={group.id} messages={group.messages} memberIds={group.memberIds} />
        <button
          type="button"
          className="qj-chan-action"
          aria-label="回复时通知"
          aria-pressed={!muted}
          title={muted ? "已关闭这个群组的回复通知" : "窗口在后台时，有回复会通知你"}
          onClick={() => setReplyMuted(groupMuteKey(group.id), !muted)}
        >
          {muted ? <BellOff size={15} /> : <Bell size={15} />}
        </button>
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
        {group.messages.map((m, i) => (
          <Message
            key={m.id}
            message={m}
            bot={botOf(m.from)}
            onRetry={canRetry(m, i) ? () => void actions.retry(group.id, m.id) : undefined}
            images={m.images?.length ? <MessageImages ctx={props.ctx} groupId={group.id} images={m.images} /> : undefined}
          />
        ))}
        {speaking && (
          <LiveReply
            key={speaking}
            ctx={props.ctx}
            sessionId={group.speakingSessionId}
            bot={botOf(speaking)}
            name={botOf(speaking)?.displayName ?? "Bot"}
          />
        )}
      </div>

      <Composer
        key={JSON.stringify([primary?.mainSessionId, primary?.botCwd, group.id])}
        groupId={group.id}
        names={callable.map((m) => m.displayName)}
        busy={busy}
        onSend={(text, images) => actions.send(group.id, text, images)}
        onError={actions.warn}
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
