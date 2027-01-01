/** UI actions that more than one Bot view triggers. */
import { useEffect } from "react";
import { patchBotUi, type BotUiState } from "./botUiAtoms";
import { openBotSettings } from "./botUiModals";

/** Leave a connector's detail view, returning to the settings tab it was opened from. */
export function closeBotConnectorDrilldown(originTab: BotUiState["connectorOriginTab"]): void {
  if (originTab !== null && originTab !== "connectors") {
    openBotSettings(originTab);
    return;
  }
  patchBotUi({ activeConnectorId: null, connectorOriginTab: null, serverFeedback: null });
}

/** Close a modal layer on Escape, before the layers beneath it see the key. */
export function useEscapeToClose(onClose: () => void, enabled = true): void {
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented) {
        // A focused confirmation dialog owns Escape until it has been dismissed.
        if (event.target instanceof Element && event.target.closest('[role="dialog"][data-contain-focus]')) return;
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [enabled, onClose]);
}
