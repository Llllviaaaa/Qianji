/**
 * Clean 1:1+ Meta Muse & OpenMausBot Conversational Canvas (`BotChatColumn`).
 *
 * Pairs the slide-out Side-Chat Drawer (`BotSideChatDrawer`), floating top frosted
 * pills (`≡ 聊天`, model selector, `通话`, `🖥️` Computer toggle), avatar-free `22px`
 * bubbles with `[[options: ...]]` quick-choice buttons, and the bottom docked composer.
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { ArrowDown } from "lucide-react";
import {
  useFrontendService, useSessionHandle, type AttachmentPayload,
} from "@qianji/client";
import { BotChatComposer } from "./BotChatComposer";
import { BotChatMessageStream } from "./BotChatMessageStream";
import { getMergedConnectorCatalog, resolveConnectorState } from "./botConnectorCatalog";
import { BotChatFloatingTopbar, filterVisibleBotMessages } from "./BotChatThreadWidgets";
import { encodeBotModelKey } from "./BotModelsSettingsPane";
import { BotSideChatDrawer } from "./BotSideChatDrawer";
import {
  openBotConnector, openBotFilePreview, openBotModal, patchBotUi, toBotSessionFile, useBotController, useBotSnapshot, useBotUiState,
} from "./botStore";
import {
  isRemoteDesktopMode, patchComputerStudioUi, useComputerStudioSnapshot, useComputerStudioUi,
} from "./computer-studio/computerStudioStore";
import { resolveEffectiveBotModel, resolvePendingAutoSend, useBotChatScroll } from "./useBotChatScroll";

export { resolvePendingAutoSend };

export function BotChatColumn(props: {
  readonly ctx?: Context;
  readonly cwd: string;
  readonly compactSplit?: boolean;
}): ReactElement {
  const { ctx, cwd, compactSplit = false } = props;
  const ui = useBotUiState();
  const studioUi = useComputerStudioUi();
  const studioSnap = useComputerStudioSnapshot();
  const snapshot = useBotSnapshot();
  const ctrl = useBotController(ctx);
  const navigationService = useFrontendService("navigationService", ctx);

  const [reactedIds, setReactedIds] = useState<Readonly<Record<string, boolean>>>({});
  const [moreMsgId, setMoreMsgId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  const targetSessionId = ui.activeSessionId ?? snapshot.mainSessionId;
  const targetSessionFile = targetSessionId !== "" ? toBotSessionFile(targetSessionId) : null;
  const effectiveCwd = snapshot.botCwd || cwd;
  const canAttach = targetSessionFile !== null && effectiveCwd !== "";

  const defaultModelProvider = snapshot.defaultModel?.provider;
  const defaultModelId = snapshot.defaultModel?.model;

  const initialBotModel = useMemo(
    () =>
      resolveEffectiveBotModel({
        modelConfig: snapshot.modelConfig,
        settingsProvider: defaultModelProvider,
        settingsModel: defaultModelId,
        sessionModel: null,
        availableModels: ui.availableModels,
      }),
    [snapshot.modelConfig, defaultModelProvider, defaultModelId, ui.availableModels],
  );

  const retained = useSessionHandle(
    canAttach ? targetSessionFile : null,
    canAttach
      ? {
          harness: "bot",
          isolated: false,
          autoStart: true,
          cwd: effectiveCwd,
          permissionMode: "full-access",
          agentMode: "agent",
          thinkingLevel: "off",
          ...(initialBotModel.modelInfo ? { model: initialBotModel.modelInfo } : {}),
        }
      : undefined,
    ctx,
  );

  const availableModels = useMemo(
    () =>
      retained.snapshot?.availableModels && retained.snapshot.availableModels.length > 0
        ? retained.snapshot.availableModels
        : ui.availableModels,
    [retained.snapshot?.availableModels, ui.availableModels],
  );
  const resolvedBotModel = useMemo(
    () =>
      resolveEffectiveBotModel({
        modelConfig: snapshot.modelConfig,
        settingsProvider: defaultModelProvider,
        settingsModel: defaultModelId,
        sessionModel: null,
        availableModels,
      }),
    [snapshot.modelConfig, defaultModelProvider, defaultModelId, availableModels],
  );
  const defaultFallbackModel = useMemo(
    () =>
      resolveEffectiveBotModel({
        modelConfig: {},
        settingsProvider: defaultModelProvider,
        settingsModel: defaultModelId,
        sessionModel: null,
        availableModels,
      }),
    [defaultModelProvider, defaultModelId, availableModels],
  );
  const desiredProvider = resolvedBotModel.provider;
  const desiredModelId = resolvedBotModel.modelId;

  const currentProvider = retained.snapshot?.model?.provider ?? "";
  const currentModelId = retained.snapshot?.model?.id ?? "";
  const currentThinkingLevel = retained.snapshot?.thinkingLevel ?? "medium";
  const handlePhase = retained.snapshot?.phase ?? "idle";

  useEffect(() => {
    if (retained.handle === null || handlePhase !== "ready") return;
    if (currentThinkingLevel !== "off") {
      void retained.handle.setThinkingLevel("off").catch(() => undefined);
    }
    if (desiredProvider === "" || desiredModelId === "") return;
    if (currentModelId === "" || currentProvider !== desiredProvider || currentModelId !== desiredModelId) {
      void retained.handle
        .setModel({ id: desiredModelId, name: resolvedBotModel.label || desiredModelId, provider: desiredProvider })
        .catch(() => undefined);
    }
  }, [retained.handle, handlePhase, currentThinkingLevel, currentProvider, currentModelId, desiredProvider, desiredModelId, resolvedBotModel.label]);

  const messages = retained.snapshot?.messages ?? [];
  const availableCommands = useMemo(
    () => retained.snapshot?.commands ?? [],
    [retained.snapshot?.commands],
  );
  const knownSkills = useMemo(() => {
    const set = new Set<string>();
    for (const cmd of availableCommands) {
      if (cmd.name.startsWith("skill:")) set.add(cmd.name.slice(6).toLowerCase());
      else if (cmd.source === "skill") set.add(cmd.name.toLowerCase());
    }
    return set;
  }, [availableCommands]);
  const isStreaming = retained.snapshot?.isStreaming === true;
  const runtimeError = retained.snapshot?.error ?? null;
  const visibleMessages = filterVisibleBotMessages(messages, isStreaming);
  const lastVisible = visibleMessages[visibleMessages.length - 1];
  const userMessageCount = visibleMessages.reduce(
    (acc, m) => (m.role === "user" ? acc + 1 : acc),
    0,
  );
  const lastMessageSignature = `${lastVisible?.id ?? "none"}:${lastVisible?.content.length ?? 0}:${isStreaming ? 1 : 0}`;

  const { showScrollToBottom, scrollToBottom, notifyUserSent } = useBotChatScroll({
    scrollRef,
    contentRef,
    sessionKey: targetSessionId || "bot-main",
    messageCount: visibleMessages.length,
    userMessageCount,
    lastMessageSignature,
    isStreaming,
  });

  useEffect(() => {
    const decision = resolvePendingAutoSend({
      pendingPrompt: ui.pendingAutoSendPrompt,
      canAttach,
      hasHandle: retained.handle !== null,
      handlePhase,
      isStreaming,
      desiredProvider,
      desiredModelId,
    });
    const trimmed = ui.pendingAutoSendPrompt?.trim() ?? "";
    if (decision === "clear") {
      patchBotUi({ pendingAutoSendPrompt: null });
    } else if (decision === "send" && retained.handle !== null) {
      patchBotUi({ pendingAutoSendPrompt: null });
      notifyUserSent();
      void retained.handle.sendMessage(trimmed, []);
    } else if (decision === "fallback-draft") {
      patchBotUi({ pendingAutoSendPrompt: null, composerDraft: trimmed });
    }
  }, [
    ui.pendingAutoSendPrompt,
    canAttach,
    retained.handle,
    handlePhase,
    isStreaming,
    desiredProvider,
    desiredModelId,
    notifyUserSent,
  ]);

  const isMain = ui.activeSessionId === null || ui.activeSessionId === snapshot.mainSessionId;
  const activeSide = snapshot.sideThreads.find((t) => t.sessionId === targetSessionId);
  const topTitle = isMain ? "聊天" : (activeSide?.title ?? "旁聊");
  const pendingApprovalsCount = snapshot.pendingApprovals.length;
  const sessionPendingApprovals = snapshot.pendingApprovals.filter(
    (apr) => !apr.sessionId || apr.sessionId === targetSessionId,
  );
  const drawerVisible = ui.chatDrawerOpen || ui.chatDrawerPinned;

  const handleDraftChange = (next: string) => {
    patchBotUi({
      composerDraft: next,
      ...(ui.characterMoodMode === "manual" && next.trim().length > 0
        ? { characterMoodMode: "auto", characterSpeech: null }
        : {}),
    });
  };

  const handleSelectQuickOption = (optionText: string) => {
    const trimmed = optionText.trim();
    if (trimmed === "") return;
    if (
      retained.handle !== null &&
      handlePhase === "ready" &&
      !isStreaming &&
      desiredProvider !== "" &&
      desiredModelId !== ""
    ) {
      notifyUserSent();
      void retained.handle.sendMessage(trimmed, []);
      return;
    }
    patchBotUi({ pendingAutoSendPrompt: trimmed });
  };

  const mergedCatalog = getMergedConnectorCatalog(ui.pluginConnectors);
  const botMcpServers = snapshot.connectorConfigs.mcpServers ?? [];
  const composerAvailableApps = mergedCatalog.map((entry) => ({
    id: entry.id,
    name: entry.name,
    connected: resolveConnectorState(entry, snapshot, ui.mcpStatus, botMcpServers).connected,
  }));

  const handleSelectPrimaryModel = async (next: { provider: string; model: string } | null) => {
    await ctrl.configureBot({ modelConfig: { primary: next } });
    const target =
      next ??
      (defaultFallbackModel.provider !== "" && defaultFallbackModel.modelId !== ""
        ? { provider: defaultFallbackModel.provider, model: defaultFallbackModel.modelId }
        : null);
    if (target && retained.handle !== null) {
      const matched = availableModels.find(
        (m) => m.provider === target.provider && m.id === target.model,
      );
      await retained.handle
        .setModel(matched ?? { id: target.model, name: target.model, provider: target.provider })
        .catch(() => undefined);
    }
    navigationService?.showToast(
      next ? `分身主力模型已切换为 ${next.model}` : "已恢复跟随默认模型",
      "info",
    );
  };

  const toggleComposerApp = (appId: string) => {
    const exists = ui.composerApps.includes(appId);
    patchBotUi({
      composerApps: exists ? ui.composerApps.filter((x) => x !== appId) : [...ui.composerApps, appId],
    });
  };

  const handleSubmit = async (queuedAttachments: AttachmentPayload[]) => {
    const trimmed = ui.composerDraft.trim();
    if (trimmed === "" && queuedAttachments.length === 0) return;

    const appLabels = ui.composerApps
      .map((id) => mergedCatalog.find((c) => c.id === id)?.name ?? id)
      .join("、");
    const prefixed = appLabels !== "" ? `[已关联连接器上下文: ${appLabels}]\n${trimmed}` : trimmed;
    const fullText = ui.quotedText ? `> ${ui.quotedText}\n\n${prefixed}` : prefixed;
    patchBotUi({ composerDraft: "", quotedText: null, composerApps: [] });

    if (retained.handle === null) {
      navigationService?.showToast("正在连接后台会话服务，请稍候重试", "warning");
      return;
    }
    notifyUserSent();
    if (
      desiredProvider !== "" &&
      desiredModelId !== "" &&
      (currentProvider !== desiredProvider || currentModelId !== desiredModelId)
    ) {
      await retained.handle
        .setModel({
          id: desiredModelId,
          name: resolvedBotModel.label || desiredModelId,
          provider: desiredProvider,
        })
        .catch(() => undefined);
    }
    await retained.handle.sendMessage(fullText, queuedAttachments);
    notifyUserSent();
  };

  const showTrailingThinking =
    isStreaming && (lastVisible === undefined || lastVisible.role === "user");
  const isHydratingHistory =
    canAttach &&
    (handlePhase === "starting" || (handlePhase === "idle" && retained.handle !== null)) &&
    visibleMessages.length === 0 &&
    !isStreaming;
  const isEmptyChat = !isHydratingHistory && visibleMessages.length === 0 && !isStreaming;
  const showRemoteComputerToggle = isRemoteDesktopMode(snapshot, studioSnap);

  return (
    <div className={`qj-bot-chat-shell${compactSplit ? " is-compact-split" : ""}`}>
      <BotSideChatDrawer ctx={ctx} isMainStreaming={isMain && isStreaming} />

      <div className="qj-bot-chat-col">
        <BotChatFloatingTopbar
          topTitle={topTitle}
          isMain={isMain}
          drawerVisible={drawerVisible}
          compactSplit={compactSplit}
          rightPanelOpen={ui.rightPanelOpen}
          computerOpen={studioUi.expandedDesktop}
          computerTakeoverAlert={showRemoteComputerToggle && studioSnap.handoff.status !== "idle"}
          voiceCallActive={ui.voiceCallActive}
          pendingApprovalsCount={pendingApprovalsCount}
          modelLabel={resolvedBotModel.label}
          availableModels={availableModels}
          selectedPrimaryKey={encodeBotModelKey(snapshot.modelConfig.primary)}
          defaultModelLabel={
            defaultFallbackModel.provider !== "" ? defaultFallbackModel.label : undefined
          }
          onSelectPrimaryModel={(next) => void handleSelectPrimaryModel(next)}
          onOpenDrawer={() => patchBotUi({ chatDrawerOpen: true })}
          onOpenModels={() => openBotModal("settings", "models")}
          onOpenApprovals={() => {
            patchBotUi({ activeView: "chat", rightPanelOpen: true, rightTab: "approvals" });
          }}
          onToggleVoice={() => {
            const next = !ui.voiceCallActive;
            patchBotUi({ voiceCallActive: next });
            navigationService?.showToast(next ? "实时语音模式已开启" : "已结束语音模式", "info");
          }}
          onToggleComputer={
            showRemoteComputerToggle
              ? () => patchComputerStudioUi({ expandedDesktop: !studioUi.expandedDesktop })
              : undefined
          }
          onOpenRightPanel={() => patchBotUi({ rightPanelOpen: true })}
        />

        <div
          ref={scrollRef}
          id="muse-chat-scroll"
          className={`qj-bot-chat-scroll${isEmptyChat ? " is-empty" : ""}`}
        >
          <div ref={contentRef} className="qj-bot-chat-stream">
            <BotChatMessageStream
              ctx={ctx}
              isMain={isMain}
              topTitle={topTitle}
              isHydratingHistory={isHydratingHistory}
              isEmptyChat={isEmptyChat}
              isStreaming={isStreaming}
              showTrailingThinking={showTrailingThinking}
              visibleMessages={visibleMessages}
              knownSkills={knownSkills}
              embeddedTasks={snapshot.embeddedTasks}
              pendingApprovals={sessionPendingApprovals}
              runtimeError={runtimeError}
              reactedIds={reactedIds}
              moreMsgId={moreMsgId}
              onToggleReaction={(msgId, cur) => setReactedIds((prev) => ({ ...prev, [msgId]: !cur }))}
              onQuote={(snippet) => patchBotUi({ quotedText: snippet })}
              onToggleMore={(msgId) => setMoreMsgId((cur) => (cur === msgId ? null : msgId))}
              onCloseMore={() => setMoreMsgId(null)}
              onCopy={(body) => {
                setMoreMsgId(null);
                void navigator.clipboard?.writeText(body);
                navigationService?.showToast("已复制消息", "info");
              }}
              onBranchSideChat={(body) => {
                setMoreMsgId(null);
                patchBotUi({ quotedText: body.slice(0, 120) });
                void ctrl.createSideChat(body.replace(/\s+/g, " ").trim().slice(0, 22));
              }}
              onOpenInWorkbench={(msgId, body) => {
                setMoreMsgId(null);
                ctrl.triggerHandoff({
                  id: `msg-${msgId}`,
                  title: body.slice(0, 32) || "对话任务接力",
                  kindLabel: "对话上下文接力",
                  summary: body.slice(0, 180),
                  targetCwd: cwd || effectiveCwd,
                });
              }}
              onOpenFile={(target) => openBotFilePreview(target)}
              onSelectQuickOption={handleSelectQuickOption}
              onResolveApproval={(id, decision) => void ctrl.resolveApproval(id, decision)}
              onTriggerHandoff={(task) => ctrl.triggerHandoff(task)}
              onOpenModels={() => openBotModal("settings", "models")}
            />
          </div>
        </div>

        {showScrollToBottom && !isEmptyChat && (
          <button
            type="button"
            className={`qj-bot-scroll-bottom-btn${isStreaming ? " is-streaming" : ""}`}
            data-testid="bot-scroll-to-bottom-btn"
            aria-label="滚动到最新消息"
            onClick={() => scrollToBottom("smooth")}
          >
            <ArrowDown size={14} strokeWidth={2} />
            <span>{isStreaming ? "最新回复" : "回到底部"}</span>
          </button>
        )}

        <footer className="qj-bot-docked-footer">
          <BotChatComposer
            ctx={ctx}
            draft={ui.composerDraft}
            quotedText={ui.quotedText}
            isStreaming={isStreaming}
            commands={availableCommands}
            availableApps={composerAvailableApps}
            selectedApps={ui.composerApps}
            onToggleApp={toggleComposerApp}
            onOpenConnectors={() => openBotConnector(null)}
            onPreviewFile={(target) => openBotFilePreview(target)}
            onDraftChange={handleDraftChange}
            onClearQuote={() => patchBotUi({ quotedText: null })}
            onSubmit={handleSubmit}
            onAbort={() => void retained.handle?.abort()}
            onVoiceHint={() => navigationService?.showToast("请开始说话，或直接输入文字消息", "info")}
          />
        </footer>
      </div>
    </div>
  );
}
