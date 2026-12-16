/** Name and instructions dialogs for channels and channel groups. */
import { useState, type FormEvent, type ReactElement } from "react";
import { Button, Dialog, Input } from "@qianji/client-primitives";
import { BOT_CHANNEL_INSTRUCTIONS_LIMIT } from "@qianji/protocol";
import { channelNameFromInput } from "./botChannelsModel";

export type ChannelDialogKind = "new-channel" | "new-group" | "rename-channel" | "rename-session" | "rename-group" | "instructions";

export interface ChannelDialogState {
  readonly kind: ChannelDialogKind;
  /** The channel or group being edited. */
  readonly id?: string;
  readonly initial?: string;
}

const COPY: Record<ChannelDialogKind, { title: string; description?: string; placeholder: string; action: string }> = {
  "new-channel": {
    title: "新建频道",
    description: "专门放一个主题的地方，主聊天保持原样。空格会变成连字符。",
    placeholder: "频道名称",
    action: "创建",
  },
  "new-group": { title: "新建分组", placeholder: "分组名称", action: "创建" },
  "rename-channel": { title: "重命名频道", placeholder: "频道名称", action: "保存" },
  "rename-session": { title: "重命名会话", placeholder: "会话名称", action: "保存" },
  "rename-group": { title: "重命名分组", placeholder: "分组名称", action: "保存" },
  instructions: {
    title: "频道说明",
    description: "告诉它在这个频道里该怎么做。只在本频道生效，下一条消息起作用。",
    placeholder: "例如：改任何文件前先问我",
    action: "保存",
  },
};

export function BotSidebarDialog(props: {
  readonly state: ChannelDialogState;
  readonly onClose: () => void;
  readonly onSubmit: (value: string) => void;
}): ReactElement {
  const { state, onClose, onSubmit } = props;
  const copy = COPY[state.kind];
  const [draft, setDraft] = useState(state.initial ?? "");
  const value =
    state.kind === "new-channel" || state.kind === "rename-channel" ? channelNameFromInput(draft) : draft.trim();
  // Empty instructions are how the user clears them.
  const canSubmit = state.kind === "instructions" || value !== "";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    onSubmit(value);
    onClose();
  };

  return (
    <Dialog open title={copy.title} description={copy.description} onOpenChange={(open) => !open && onClose()}>
      <form className="qj-chan-dialog" onSubmit={submit}>
        {state.kind === "instructions" ? (
          <textarea
            className="qj-input qj-chan-instructions"
            aria-label={copy.title}
            placeholder={copy.placeholder}
            maxLength={BOT_CHANNEL_INSTRUCTIONS_LIMIT}
            value={draft}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
          />
        ) : (
          <Input
            aria-label={copy.placeholder}
            placeholder={copy.placeholder}
            maxLength={40}
            value={draft}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
          />
        )}
        <div className="qj-chan-dialog-actions">
          <Button variant="ghost" onClick={onClose}>取消</Button>
          <Button variant="primary" type="submit" disabled={!canSubmit}>{copy.action}</Button>
        </div>
      </form>
    </Dialog>
  );
}
