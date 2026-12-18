import { useBotRuntimeSync } from "./useBotRuntimeSync";
import { followPointer } from "./followPointer";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from "react";
import { useFrontendService } from "@qianji/client";
import type { SlotComponentProps } from "@qianji/client-slots";
import { applyStageGazeMove } from "./BotCharacterRig";
import { BotChatColumn } from "./BotChatView";
import { BotCompanionPanel } from "./BotCompanionPanel";
import { BotFeatureView } from "./botFeatureViews";
export { installBotFeatureViews } from "./botFeatureViews";
export { installNativeConnectorSections } from "./BotNativeConnectorSections";
import { featuresOf } from "./botFeatures";
import { BotGroupChat } from "./BotGroupChat";
import { BotModals } from "./BotModals";
import { useNarrowStage } from "./useNarrowStage";
import { switchToBot, useOpenClickedReply } from "./botReplyNotices";
import {
  botUiStore,
  clampSplitChatWidth,
  MAX_SPLIT_CHAT_WIDTH,
  MIN_SPLIT_CHAT_WIDTH,
  openBotSettings,
  patchBotUi,
  useBotController,
  useBotUiState,
  useBotSnapshot,
} from "./botStore";
import { useComputerStudioRuntimeSync, useComputerStudioUi } from "./computer-studio";

export function BotStage(
  props: SlotComponentProps<{ readonly active?: boolean; readonly cwd?: string }, "root">,
): ReactElement {
  const { ctx, cwd = "" } = props;
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const features = featuresOf(snapshot);
  const studioUi = useComputerStudioUi();
  const navigationService = useFrontendService("navigationService", ctx);
  useBotRuntimeSync(ctx);
  const { refresh } = useBotController(ctx);
  useOpenClickedReply(useCallback((botId: string) => switchToBot(botId, () => void refresh()), [refresh]));
  useComputerStudioRuntimeSync(ctx);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const stage = useRef<HTMLElement>(null);
  const narrow = useNarrowStage(stage);

  useEffect(() => {
    if (navigationService === undefined) return undefined;
    return navigationService.onBotOpenSettings(() => {
      openBotSettings(botUiStore.get().settingsTab || "general");
      return true;
    });
  }, [navigationService]);

  const handleResizerPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = ui.splitChatWidth;
    setDraggingSplit(true);
    followPointer(
      (moveEvent) => {
        const next = clampSplitChatWidth(startWidth + (moveEvent.clientX - startX));
        patchBotUi({ splitChatWidth: next });
      },
      () => setDraggingSplit(false),
    );
  };

  const handleResizerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      patchBotUi({ splitChatWidth: clampSplitChatWidth(ui.splitChatWidth - 16) });
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      patchBotUi({ splitChatWidth: clampSplitChatWidth(ui.splitChatWidth + 16) });
    }
  };

  const groupOpen = ui.activeGroupId !== null && ui.activeView === "chat";
  const showRight = ui.rightPanelOpen && ui.activeView === "chat" && !groupOpen;
  const isDiscoveryView =
    ui.activeView === "feed" || ui.activeView === "ideas" || ui.activeView === "goals";
  const showSplitChat = isDiscoveryView && ui.splitChatOpen === true;

  return (
    <section
      ref={stage}
      id="pane-bot"
      className="qj-bot-stage"
      data-right-closed={showRight ? "false" : "true"}
      data-narrow={narrow ? "true" : undefined}
      data-bot-view={ui.activeView}
      data-testid="bot-stage"
      onPointerMove={(event) => applyStageGazeMove(event.clientX, event.clientY, event.currentTarget)}
    >
      {/* A fresh frame for each Bot: what the last one was doing must not play out on the next. */}
      <div key={snapshot.botId ?? "main"} className="qj-bot-workspace-frame">
        <div
          id="bot-center-wrap"
          className="qj-bot-center-wrap"
          // Over the chat, the panel closes when you go back to the chat
          onPointerDown={narrow && showRight ? () => patchBotUi({ rightPanelOpen: false }) : undefined}
        >
          {showSplitChat && (
            <>
              <div
                className="qj-bot-split-chat-pane"
                style={{ width: `${ui.splitChatWidth}px`, flexBasis: `${ui.splitChatWidth}px` }}
                data-testid="bot-split-chat-pane"
              >
                <BotChatColumn ctx={ctx} cwd={cwd} compactSplit />
              </div>
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="调整面板大小"
                aria-valuemin={MIN_SPLIT_CHAT_WIDTH}
                aria-valuemax={MAX_SPLIT_CHAT_WIDTH}
                aria-valuenow={ui.splitChatWidth}
                tabIndex={0}
                data-testid="bot-split-resizer"
                className={`qj-bot-split-resizer${draggingSplit ? " is-dragging" : ""}`}
                onPointerDown={handleResizerPointerDown}
                onKeyDown={handleResizerKeyDown}
              />
            </>
          )}
          {groupOpen && ui.activeGroupId !== null && <BotGroupChat ctx={ctx} groupId={ui.activeGroupId} />}
          {ui.activeView === "chat" && !groupOpen && <BotChatColumn ctx={ctx} cwd={cwd} />}
          {ui.activeView !== "chat" && ui.activeView !== "library" && (
            <BotFeatureView ctx={ctx} view={ui.activeView} cwd={cwd} />
          )}
          {ui.activeView === "library" && <BotFeatureView ctx={ctx} view={features.files ? "files" : "space-list"} />}
        </div>

        <div
          id="bot-right-wrap"
          className={`qj-bot-right-wrap${showRight ? "" : " closed"}${narrow ? " overlay" : ""}`}
        >
          <BotCompanionPanel ctx={ctx} />
        </div>
      </div>

      {features.liveView && studioUi.expandedDesktop && <BotFeatureView view="desktop-viewer" ctx={ctx} />}
      <BotModals ctx={ctx} />
    </section>
  );
}
