import type { Context } from "@deepseek-ai/cordis";
import { useState, type ReactElement } from "react";
import { X } from "lucide-react";
import { botUiStore, closeActiveBotModal, useBotController, useBotSnapshot, useBotUiState } from "./botStore";

export function CloseCircleBtn({ label, onClick }: { readonly label: string; readonly onClick: () => void }): ReactElement {
  return (
    <button type="button" aria-label={label} className="qj-muse-modal-close" onClick={onClick}>
      <X size={16} strokeWidth={1.85} />
    </button>
  );
}

function MarkdownContractEditor({
  title,
  initialValue,
  onSave,
  onClose,
  saving,
}: {
  readonly title: string;
  readonly initialValue: string;
  readonly onSave: (next: string) => void;
  readonly saving: boolean;
  readonly onClose: () => void;
}): ReactElement {
  const [draft, setDraft] = useState(initialValue);

  return (
    <div className="qj-bot-dialog qj-muse-editor-modal" onClick={(e) => e.stopPropagation()}>
      <div className="qj-muse-modal-head">
        <div className="qj-muse-modal-title">{title}</div>
        <CloseCircleBtn label="关闭编辑器" onClick={onClose} />
      </div>

      <textarea
        rows={10}
        disabled={saving}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        className="qj-muse-contract-textarea"
      />

      <div className="qj-muse-modal-foot">
        <button type="button" className="qj-soft-btn qj-sheet-pill-xs" onClick={onClose}>
          取消
        </button>
        <button type="button" className="qj-muse-blue-pill-btn sm" disabled={saving} onClick={() => onSave(draft)}>
          {saving ? "保存中…" : "保存"}
        </button>
      </div>
    </div>
  );
}

export function BotPersonalizationEditor({ ctx }: { readonly ctx?: Context }) {
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const ctrl = useBotController(ctx);
  const closeModal = closeActiveBotModal;
  if (ui.modal !== "soul" && ui.modal !== "memory") return null;
  const isSoul = ui.modal === "soul";
  return (
    <div className="qj-bot-modal-backdrop" onClick={closeModal}>
      <MarkdownContractEditor
        key={`${ui.modal}-${ui.modalNonce}`}
        title={isSoul ? "SOUL.md" : "记忆 (MEMORY.md)"}
        initialValue={isSoul ? snapshot.soulContent : ui.memoryContent}
        onClose={closeModal}
        saving={ui.pendingActions.includes(ui.modal)}
        onSave={async (next) => {
          const saved = await (isSoul ? ctrl.saveSoul(next) : ctrl.saveMemory(next));
          const current = botUiStore.get();
          if (saved && current.modal === ui.modal && current.modalNonce === ui.modalNonce) closeModal();
        }}
      />
    </div>
  );
}
