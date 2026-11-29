/**
 * Modal wrapper for `modal === "live-view"` (`查看实时画面`) backed by `BotComputerStudioPane`,
 * preserving `data-testid="bot-liveview-modal"` compatibility.
 */
import { useEffect, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { patchBotUi, useBotUiState } from "./botStore";
import { BotComputerStudioPane } from "./computer-studio/BotComputerStudioPane";

export function BotLiveViewModal({
  ctx,
  onClose,
}: {
  readonly ctx?: Context;
  readonly onClose: () => void;
}): ReactElement {
  const ui = useBotUiState();

  useEffect(() => {
    if (ui.liveViewTargetUrl !== null) {
      patchBotUi({ liveViewTargetUrl: null });
    }
  }, [ui.liveViewTargetUrl]);

  return (
    <div
      className="qj-bot-modal-backdrop"
      onClick={onClose}
      data-testid="bot-liveview-modal"
    >
      <div
        className="qj-bot-dialog qj-cs-modal-shell"
        onClick={(e) => e.stopPropagation()}
      >
        <BotComputerStudioPane ctx={ctx} onClose={onClose} inModal />
      </div>
    </div>
  );
}
