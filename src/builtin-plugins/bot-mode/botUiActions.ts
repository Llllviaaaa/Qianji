/** UI actions that more than one Bot view triggers. */
import { useEffect } from "react";
import { patchBotUi, type BotUiState } from "./botUiAtoms";

export function toggleBotVoiceCall(
  active: boolean,
  navigationService: { showToast(message: string, kind: "info"): unknown } | undefined,
): void {
  const next = !active;
  patchBotUi({ voiceCallActive: next });
  navigationService?.showToast(next ? "实时语音模式已开启" : "已结束语音模式", "info");
}

/** Leave a connector's detail view, returning to the settings tab it was opened from. */
export function closeBotConnectorDrilldown(originTab: BotUiState["connectorOriginTab"]): void {
  const cleared = { activeConnectorId: null, connectorOriginTab: null, serverFeedback: null };
  if (originTab !== null && originTab !== "connectors") {
    patchBotUi({ settingsTab: originTab, ...cleared });
    return;
  }
  patchBotUi(cleared);
}

/** Close a modal layer on Escape, before the layers beneath it see the key. */
export function useEscapeToClose(onClose: () => void, enabled = true): void {
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [enabled, onClose]);
}
