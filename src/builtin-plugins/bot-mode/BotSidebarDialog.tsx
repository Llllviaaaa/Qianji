/** Renaming a session from the sidebar. */
import { useState, type FormEvent, type ReactElement } from "react";
import { Button, Dialog, Input } from "@qianji/client-primitives";

export interface RenameDialogState {
  /** The side thread being renamed. */
  readonly id: string;
  readonly initial: string;
}

export function BotRenameDialog(props: {
  readonly state: RenameDialogState;
  readonly onClose: () => void;
  readonly onSubmit: (title: string) => void;
}): ReactElement {
  const { state, onClose, onSubmit } = props;
  const [draft, setDraft] = useState(state.initial);
  const value = draft.trim();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (value === "") return;
    onSubmit(value);
    onClose();
  };

  return (
    <Dialog open title="重命名会话" onOpenChange={(open) => !open && onClose()}>
      <form className="qj-chan-dialog" onSubmit={submit}>
        <Input
          aria-label="会话名称"
          placeholder="会话名称"
          maxLength={40}
          value={draft}
          autoFocus
          onChange={(e) => setDraft(e.target.value)}
        />
        <div className="qj-chan-dialog-actions">
          <Button variant="ghost" onClick={onClose}>取消</Button>
          <Button variant="primary" type="submit" disabled={value === ""}>保存</Button>
        </div>
      </form>
    </Dialog>
  );
}
