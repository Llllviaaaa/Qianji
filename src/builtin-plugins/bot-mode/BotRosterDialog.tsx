/** The form for a new Bot or an existing one, and the question asked before one is deleted. */
import { useEffect, useState, type CSSProperties, type FormEvent, type ReactElement } from "react";
import { Button, Dialog, Input, Select } from "@qianji/client-primitives";
import type { BotRosterEntry } from "@qianji/protocol";
import { BotCompanionAvatar } from "./BotAvatarArt";
import { HalfbeatAvatar } from "./avatar/HalfbeatAvatar";
import { presetOfLook, resolveHalfbeatLook } from "./avatar/halfbeatCoat";
import { HALFBEAT_COAT_IDS, HALFBEAT_COATS, HALFBEAT_SHAPE_IDS, HALFBEAT_SHAPES } from "./avatar/halfbeatData";
import { decodeBotModelKey, encodeBotModelKey } from "./botModelKey";
import { BLANK_FIRST_CHAT_LABEL, BOT_TEMPLATES, type BotTemplate } from "./botTemplates";
import { useBotUiState } from "./botUiAtoms";
import type { BotDetails } from "./useBotRosterActions";

const NAME_LIMIT = 40;
const PURPOSE_LIMIT = 20_000;

function AvatarPicker(props: {
  readonly value: BotDetails["avatarPreset"];
  readonly customDataUrl?: string;
  readonly onChange: (value: BotDetails["avatarPreset"]) => void;
}): ReactElement {
  const { value, onChange } = props;
  const look = resolveHalfbeatLook(value);
  const isCustom = value === "custom";
  return (
    <div className="qj-bot-form-avatar">
      <BotCompanionAvatar preset={value} customDataUrl={props.customDataUrl} size={64} status="idle" label="头像预览" />
      <div className="qj-bot-form-looks">
        <div className="qj-bot-form-shapes" role="radiogroup" aria-label="头像形态">
          {HALFBEAT_SHAPE_IDS.map((shape) => (
            <button
              key={shape}
              type="button"
              role="radio"
              aria-checked={!isCustom && look.shape === shape}
              aria-label={HALFBEAT_SHAPES[shape].label}
              title={HALFBEAT_SHAPES[shape].label}
              onClick={() => onChange(presetOfLook({ shape, coat: look.coat }))}
            >
              <HalfbeatAvatar shape={shape} coat={look.coat} size={26} animate={false} />
            </button>
          ))}
        </div>
        <div className="qj-bot-form-coats" role="radiogroup" aria-label="头像配色">
          {HALFBEAT_COAT_IDS.map((coat) => (
            <button
              key={coat}
              type="button"
              role="radio"
              aria-checked={!isCustom && look.coat === coat}
              aria-label={HALFBEAT_COATS[coat].label}
              title={HALFBEAT_COATS[coat].label}
              style={{ "--coat-back": HALFBEAT_COATS[coat].back, "--coat-front": HALFBEAT_COATS[coat].front } as CSSProperties}
              onClick={() => onChange(presetOfLook({ shape: look.shape, coat }))}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export function BotFormDialog(props: {
  /** The Bot being edited; absent for a new one. */
  readonly bot?: BotRosterEntry;
  readonly initial: BotDetails;
  readonly onClose: () => void;
  /** True once saved, which closes the form. */
  readonly onSubmit: (details: BotDetails) => Promise<boolean>;
}): ReactElement {
  const { bot, initial, onClose, onSubmit } = props;
  const { availableModels } = useBotUiState();
  const [draft, setDraft] = useState(initial);
  const [template, setTemplate] = useState<BotTemplate | null>(null);
  const [busy, setBusy] = useState(false);
  const patch = (change: Partial<BotDetails>) => setDraft((current) => ({ ...current, ...change }));

  /** Replaces what the last template wrote, and leaves what the user wrote. */
  const pick = (next: BotTemplate | null) => {
    setTemplate(next);
    setDraft((current) => ({
      ...current,
      displayName: current.displayName === (template?.name ?? "") ? (next?.name ?? "") : current.displayName,
      purpose: current.purpose === (template?.purpose ?? "") ? (next?.purpose ?? "") : current.purpose,
    }));
  };

  const name = draft.displayName.trim();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name === "" || busy) return;
    setBusy(true);
    const firstChat = bot ? {} : { firstChat: template?.firstChat ?? "" };
    void onSubmit({ ...draft, displayName: name, ...firstChat }).then((saved) => (saved ? onClose() : setBusy(false)));
  };

  const modelKey = encodeBotModelKey(draft.model);
  const models = [
    { value: "", label: "跟随默认模型" },
    ...availableModels.map((m) => ({ value: `${m.provider}::${m.id}`, label: `${m.name} (${m.provider})` })),
  ];
  if (!models.some((option) => option.value === modelKey)) models.push({ value: modelKey, label: draft.model?.model ?? modelKey });

  return (
    <Dialog
      open
      className="qj-bot-form-dialog"
      title={bot ? `编辑 ${bot.displayName}` : "新建 Bot"}
      description={bot ? undefined : "它有自己的对话、记忆和定时任务。连接器账号、插件和电脑与其他 Bot 共用。"}
      onOpenChange={(open) => !open && onClose()}
    >
      <form
        className="qj-chan-dialog qj-bot-form"
        onSubmit={submit}
        onKeyDown={(event) => {
          // Ctrl+Enter saves from anywhere in the form, the persona's box included.
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) submit(event);
        }}
      >
        {!bot && (
          <div className="qj-bot-form-templates" role="radiogroup" aria-label="从模板开始">
            {[null, ...BOT_TEMPLATES].map((item) => (
              <button
                key={item?.id ?? "blank"}
                type="button"
                role="radio"
                aria-checked={template?.id === item?.id}
                onClick={() => pick(item)}
              >
                {item?.name ?? "空白"}
              </button>
            ))}
          </div>
        )}
        {!bot && (
          <p className="qj-bot-form-first" data-testid="bot-form-first-chat">
            创建后它会先开口：{template?.firstChat ?? BLANK_FIRST_CHAT_LABEL}。
          </p>
        )}
        <AvatarPicker value={draft.avatarPreset} customDataUrl={bot?.customAvatarDataUrl} onChange={(avatarPreset) => patch({ avatarPreset })} />
        <label className="qj-bot-form-field">
          <span>名称</span>
          <Input
            aria-label="Bot 名称"
            maxLength={NAME_LIMIT}
            value={draft.displayName}
            autoFocus
            onChange={(e) => patch({ displayName: e.target.value })}
          />
        </label>
        <label className="qj-bot-form-field">
          <span>{bot ? "人格与职责（SOUL.md）" : "它是谁、负责什么（可选）"}</span>
          <textarea
            className="qj-input qj-bot-form-purpose"
            aria-label="人格与职责"
            placeholder="例如：负责审查代码改动，只报告会造成错误的地方"
            maxLength={PURPOSE_LIMIT}
            value={draft.purpose}
            onChange={(e) => patch({ purpose: e.target.value })}
          />
        </label>
        <label className="qj-bot-form-field">
          <span>模型</span>
          <Select
            aria-label="Bot 模型"
            value={modelKey}
            options={models}
            onValueChange={(value) => patch({ model: decodeBotModelKey(value) ?? undefined })}
          />
        </label>
        <div className="qj-chan-dialog-actions">
          <Button type="button" variant="ghost" onClick={onClose}>取消</Button>
          <Button variant="primary" type="submit" title="Ctrl+Enter" disabled={name === "" || busy}>{bot ? "保存" : "创建"}</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Reads the Bot's persona and model before showing the form: the row does not carry them. */
export function BotEditDialog(props: {
  readonly bot: BotRosterEntry;
  readonly read: (bot: BotRosterEntry) => Promise<BotDetails | null>;
  readonly onClose: () => void;
  readonly onSubmit: (before: BotDetails, after: BotDetails) => Promise<boolean>;
}): ReactElement | null {
  const { bot, read, onClose, onSubmit } = props;
  const [details, setDetails] = useState<BotDetails | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    void read(bot).then((value) => {
      // Once the form is up, later reads must not replace what is being typed.
      if (!cancelled) setDetails((current) => current ?? value);
    });
    return () => {
      cancelled = true;
    };
  }, [bot, read]);

  if (details === undefined) return null;
  if (details === null) {
    return (
      <Dialog open title={`编辑 ${bot.displayName}`} onOpenChange={(open) => !open && onClose()}>
        <p role="alert">读取不到这个 Bot 的资料，请检查后台连接后重试。</p>
      </Dialog>
    );
  }
  return <BotFormDialog bot={bot} initial={details} onClose={onClose} onSubmit={(after) => onSubmit(details, after)} />;
}

export function BotDeleteDialog(props: {
  readonly bot: BotRosterEntry;
  readonly onClose: () => void;
  readonly onArchive: () => void;
  readonly onDelete: () => void;
}): ReactElement {
  const { bot, onClose } = props;
  const then = (act: () => void) => () => {
    onClose();
    act();
  };
  return (
    <Dialog
      open
      title={`删除「${bot.displayName}」？`}
      description="它的对话、记忆、人格和定时任务会一并删除，无法恢复。工作目录里的文件会保留。"
      onOpenChange={(open) => !open && onClose()}
    >
      <div className="qj-chan-dialog-actions">
        <Button variant="ghost" onClick={onClose}>取消</Button>
        {!bot.archived && <Button variant="secondary" onClick={then(props.onArchive)}>改为归档</Button>}
        <Button variant="danger" onClick={then(props.onDelete)}>删除</Button>
      </div>
    </Dialog>
  );
}
