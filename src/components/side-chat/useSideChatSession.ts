/**
 * Isolated forked-runtime session controller hook for `SideChatPanel`
 * (`src/components/side-chat/useSideChatSession.ts`).
 *
 * Manages forked Harness runtime lifecycle state, batched transcript delta
 * streaming, model/thinking/mode controls, and parent-turn synchronization.
 */
import { open } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSyncOnChange } from "../../hooks/useSyncOnChange";
import { agent, respondToExtension, subscribeToRuntimes } from "../../lib/agent";
import { loadAttachmentFiles, mergeAttachments } from "../../lib/attachments";
import { describeError } from "../../lib/errors";
import { buildPromptPayload, harnessRuntimes } from "../../lib/harnessRuntime";
import { filterHiddenModels } from "../../lib/modelProviders";
import { fallbackThinkingLevel, mergeThinkingLevels } from "../../lib/thinkingLevels";
import { streamAssistant } from "../../lib/transcript";
import { groupTranscriptMessages } from "../../lib/transcriptTurns";
import { useAppStore } from "../../store";
import type {
  AppSettings,
  AttachmentPayload,
  ExtensionUIRequest,
  ModelInfo,
  SessionStats,
  SlashCommand,
  UiMessage,
} from "../../types";
import {
  EMPTY_COMMANDS,
  promptTitle,
  type SideChatMeta,
  type SideChatPhase,
} from "./sideChatHelpers";
import {
  applySideChatTranscriptEvent,
  bootForkedSideRuntime,
  tryRunSideChatSlashCommand,
} from "./sideChatRuntime";

export interface UseSideChatSessionOptions {
  chatId: string;
  cwd: string;
  parentSessionFile: string;
  parentModel?: ModelInfo | null;
  parentThinkingLevel?: string;
  parentCommands?: SlashCommand[];
  parentMessageCount?: number;
  parentIsStreaming?: boolean;
  settings: AppSettings | null;
  onStateChange?: (chatId: string, meta: SideChatMeta) => void;
  onError?: (message: string) => void;
}

export function useSideChatSession({
  chatId,
  cwd,
  parentSessionFile,
  parentModel = null,
  parentThinkingLevel,
  parentCommands = EMPTY_COMMANDS,
  parentMessageCount = 0,
  parentIsStreaming = false,
  settings,
  onStateChange,
  onError,
}: UseSideChatSessionOptions) {
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [phase, setPhase] = useState<SideChatPhase>("starting");
  const [error, setError] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isCompacting, setIsCompacting] = useState(false);
  const [retryStatus, setRetryStatus] = useState<string | null>(null);
  const [extensionRequest, setExtensionRequest] = useState<ExtensionUIRequest | null>(null);
  const [attachments, setAttachments] = useState<AttachmentPayload[]>([]);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [model, setModel] = useState<ModelInfo | null>(parentModel);
  const [thinkingLevel, setThinkingLevel] = useState(parentThinkingLevel ?? "off");
  const [thinkingLevels, setThinkingLevels] = useState<string[]>(["off"]);
  const [fetchedCommands, setFetchedCommands] = useState<SlashCommand[] | null>(null);
  const [isSwitchingModel, setIsSwitchingModel] = useState(false);
  const [permissionOverride, setPermissionOverride] = useState<AppSettings["permissionMode"] | null>(null);
  const [agentModeOverride, setAgentModeOverride] = useState<AppSettings["agentMode"] | null>(null);
  const [stats, setStats] = useState<SessionStats | null>(null);
  const [title, setTitle] = useState("侧边对话");
  const [restartToken, setRestartToken] = useState(0);
  const [forkedParentCount, setForkedParentCount] = useState(parentMessageCount);

  // Side Chat defaults to read-only `ask` mode so side questions never mutate the shared workspace
  // unless the user explicitly switches modes.
  const agentMode: AppSettings["agentMode"] = agentModeOverride ?? "ask";
  const permissionMode: AppSettings["permissionMode"] =
    permissionOverride ?? (agentMode === "agent" ? (settings?.permissionMode ?? "ask") : "read-only");

  const runtimeRef = useRef<string | null>(null);
  const activeTurnStartedAtRef = useRef<number | null>(null);
  const onErrorRef = useRef(onError);
  const parentSyncInputsRef = useRef({
    parentModel,
    parentThinkingLevel,
    permissionMode,
    agentMode,
  });

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    parentSyncInputsRef.current = {
      parentModel,
      parentThinkingLevel,
      permissionMode,
      agentMode,
    };
  }, [agentMode, parentModel, parentThinkingLevel, permissionMode]);

  const displayMessages = useMemo(() => groupTranscriptMessages(messages), [messages]);
  const visibleModels = useMemo(
    () => filterHiddenModels(models, settings?.hiddenModels, model),
    [model, models, settings?.hiddenModels],
  );
  const commands = fetchedCommands ?? parentCommands;

  const resetTranscriptState = useCallback(() => {
    setMessages([]);
    setAttachments([]);
    setStats(null);
    setIsStreaming(false);
    setRetryStatus(null);
    setExtensionRequest(null);
    setIsCompacting(false);
    setTitle("侧边对话");
    setError(null);
    setPhase("starting");
    setForkedParentCount(parentMessageCount);
  }, [parentMessageCount]);

  // Keep an untouched side chat synced to the latest settled main conversation turn.
  useSyncOnChange([parentMessageCount, parentIsStreaming], () => {
    if (parentIsStreaming || parentMessageCount <= forkedParentCount) return;
    if (messages.length === 0 && !isStreaming && phase === "ready") {
      setForkedParentCount(parentMessageCount);
      setPhase("starting");
      setError(null);
      setRestartToken((value) => value + 1);
    }
  });

  useSyncOnChange([cwd, parentSessionFile], () => {
    resetTranscriptState();
  });

  const hasNewerParentContext = !parentIsStreaming && parentMessageCount > forkedParentCount && messages.length > 0;

  const reportError = useCallback((reason: unknown) => {
    const message = describeError(reason);
    if (onErrorRef.current) onErrorRef.current(message);
    else useAppStore.getState().showToast(message, "error");
    return message;
  }, []);

  useEffect(() => {
    onStateChange?.(chatId, { title, phase, isStreaming });
  }, [chatId, isStreaming, onStateChange, phase, title]);

  useEffect(() => {
    const runtimeId = runtimeRef.current;
    if (!runtimeId || phase !== "ready") return;
    void harnessRuntimes.setPermission(runtimeId, {
      permission: permissionMode,
      agentMode,
    }).catch(() => undefined);
  }, [agentMode, permissionMode, phase]);

  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    let pendingTextDelta = "";
    let pendingThinkingDelta = "";
    let deltaFlushTimer: number | null = null;

    const flushPendingDeltas = () => {
      if (deltaFlushTimer !== null) {
        window.clearTimeout(deltaFlushTimer);
        deltaFlushTimer = null;
      }
      if (!pendingTextDelta && !pendingThinkingDelta) return;
      const text = pendingTextDelta;
      const thinking = pendingThinkingDelta;
      pendingTextDelta = "";
      pendingThinkingDelta = "";
      if (disposed) return;
      setMessages((current) => streamAssistant(current, {
        ...(text ? { text } : {}),
        ...(thinking ? { thinking } : {}),
      }));
    };

    const queueDelta = (text?: string, thinking?: string) => {
      if (text) pendingTextDelta += text;
      if (thinking) pendingThinkingDelta += thinking;
      if (deltaFlushTimer === null) {
        deltaFlushTimer = window.setTimeout(flushPendingDeltas, 32);
      }
    };

    const refreshStats = async (runtimeId: string) => {
      try {
        const next = await harnessRuntimes.stats(runtimeId);
        if (!disposed && runtimeRef.current === runtimeId) setStats(next);
      } catch {
        if (!disposed && runtimeRef.current === runtimeId) setStats(null);
      }
    };

    const stopAndDeleteSideRuntime = (runtimeId: string) => agent.stop(runtimeId).catch(() => undefined);

    void (async () => {
      try {
        unsubscribe = await subscribeToRuntimes({
          onEvent: (runtimeId, event) =>
            applySideChatTranscriptEvent(runtimeId, event, {
              runtimeRef,
              activeTurnStartedAtRef,
              flushPendingDeltas,
              queueDelta,
              refreshStats,
              setRetryStatus,
              setIsStreaming,
              setIsCompacting,
              setMessages,
              setExtensionRequest,
            }),
          onStatus: (status) => {
            if (!disposed && status.runtimeId === runtimeRef.current && status.status === "exited") {
              setIsStreaming(false);
              setPhase("expired");
            }
          },
          onLog: () => undefined,
        });
        if (disposed) return;

        const booted = await bootForkedSideRuntime(
          cwd,
          parentSessionFile,
          parentSyncInputsRef.current,
          () => disposed,
          (runtimeId) => {
            runtimeRef.current = runtimeId;
          },
        );
        if (!booted || disposed) return;

        setModel(booted.model);
        setThinkingLevel(booted.thinkingLevel);
        setModels(booted.models);
        setThinkingLevels(booted.thinkingLevels);
        if (booted.commands !== null) setFetchedCommands(booted.commands);
        setError(null);
        setPhase("ready");
        void refreshStats(booted.runtimeId);
      } catch (reason) {
        const runtimeId = runtimeRef.current;
        runtimeRef.current = null;
        if (runtimeId) await stopAndDeleteSideRuntime(runtimeId);
        if (!disposed) {
          setPhase("error");
          const message = describeError(reason);
          setError(message);
          onErrorRef.current?.(message);
        }
      }
    })();

    return () => {
      disposed = true;
      if (deltaFlushTimer !== null) {
        window.clearTimeout(deltaFlushTimer);
        deltaFlushTimer = null;
      }
      unsubscribe?.();
      const runtimeId = runtimeRef.current;
      runtimeRef.current = null;
      if (runtimeId) void stopAndDeleteSideRuntime(runtimeId);
    };
  }, [cwd, parentSessionFile, restartToken]);

  const restart = useCallback(() => {
    resetTranscriptState();
    setPermissionOverride(null);
    setAgentModeOverride(null);
    setRestartToken((value) => value + 1);
  }, [resetTranscriptState]);

  const submit = async (text: string, behavior?: "steer" | "followUp") => {
    const runtimeId = runtimeRef.current;
    const payload = buildPromptPayload(text, attachments);
    if (!runtimeId || phase !== "ready" || (!payload.message && payload.images.length === 0)) return false;
    const wasStreaming = isStreaming;

    let effectivePayload = payload;
    if (!wasStreaming && payload.images.length === 0) {
      const slashOutcome = await tryRunSideChatSlashCommand(runtimeId, payload.message, {
        runtimeRef,
        restart,
        setIsCompacting,
        setStats,
        setMessages,
        reportError,
      });
      if (slashOutcome.kind === "handled") return slashOutcome.ok;
      if (slashOutcome.kind === "rewrite") {
        effectivePayload = { message: payload.message, metaPrompt: slashOutcome.metaPrompt, images: payload.images };
      }
    }

    if (!wasStreaming) {
      setMessages((current) => [...current, {
        id: `side-user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: "user",
        content: effectivePayload.message,
        images: effectivePayload.images.length
          ? effectivePayload.images.map(({ data, mimeType }) => ({ type: "image", data, mimeType }))
          : undefined,
        timestamp: Date.now(),
      }]);
      if (title === "侧边对话") setTitle(promptTitle(payload.message));
    }
    setAttachments([]);
    setIsStreaming(true);
    if (!wasStreaming) activeTurnStartedAtRef.current = Date.now();
    try {
      if (wasStreaming) {
        await harnessRuntimes.queue(runtimeId, behavior === "followUp" ? "followUp" : "steer", effectivePayload);
      } else {
        await harnessRuntimes.prompt(runtimeId, effectivePayload);
      }
      return true;
    } catch (reason) {
      setIsStreaming(wasStreaming);
      setMessages((current) => [...current, {
        id: `side-error-${Date.now()}`,
        role: "notice",
        content: reportError(reason),
        isError: true,
        timestamp: Date.now(),
      }]);
      return false;
    }
  };

  const stop = () => {
    const runtimeId = runtimeRef.current;
    if (runtimeId) void harnessRuntimes.abort(runtimeId).finally(() => setIsStreaming(false));
  };

  const attachFiles = async (files: string[]) => {
    const loaded = await loadAttachmentFiles(files, reportError);
    setAttachments((current) => mergeAttachments(current, loaded));
  };

  const pickAttachments = async () => {
    const selected = await open({ multiple: true, directory: false, title: "向侧边对话添加文件" });
    await attachFiles(typeof selected === "string" ? [selected] : selected ?? []);
  };

  const attachPayloads = (added: AttachmentPayload[]) => {
    setAttachments((current) => mergeAttachments(current, added));
  };

  const removeAttachment = (path: string) => {
    setAttachments((current) => current.filter((item) => item.path !== path));
  };

  const changeModel = async (next: ModelInfo) => {
    const runtimeId = runtimeRef.current;
    if (!runtimeId || isSwitchingModel) return;
    const previous = model;
    setModel(next);
    setIsSwitchingModel(true);
    try {
      const confirmed = await harnessRuntimes.setModel(runtimeId, next.provider, next.id);
      const nextLevels = mergeThinkingLevels(
        harnessRuntimes.thinkingLevels(confirmed),
        settings?.customThinkingLevels,
      );
      setModel(confirmed);
      setThinkingLevels(nextLevels);
      const targetLevel = confirmed.reasoning === false
        ? "off"
        : (confirmed.thinkingLevel ?? next.thinkingLevel ?? (nextLevels.length > 0 && !nextLevels.includes(thinkingLevel)
          ? (fallbackThinkingLevel(thinkingLevel, nextLevels) ?? undefined)
          : undefined));
      if (targetLevel && targetLevel !== thinkingLevel) {
        await harnessRuntimes.setThinkingLevel(runtimeId, targetLevel).catch(() => undefined);
        setThinkingLevel(targetLevel);
      }
    } catch (reason) {
      setModel(previous);
      reportError(reason);
    } finally {
      setIsSwitchingModel(false);
    }
  };

  const changeThinking = async (level: string) => {
    const runtimeId = runtimeRef.current;
    if (!runtimeId) return;
    try {
      await harnessRuntimes.setThinkingLevel(runtimeId, level);
      setThinkingLevel(level);
    } catch (reason) {
      reportError(reason);
    }
  };

  const changePermission = async (mode: AppSettings["permissionMode"]) => {
    const runtimeId = runtimeRef.current;
    if (!runtimeId || isStreaming) return;
    const nextAgentMode: AppSettings["agentMode"] =
      mode !== "read-only" && agentMode !== "agent" ? "agent" : agentMode;
    try {
      await harnessRuntimes.setPermission(runtimeId, { permission: mode, agentMode: nextAgentMode });
      setPermissionOverride(mode);
      if (nextAgentMode !== agentMode) setAgentModeOverride(nextAgentMode);
    } catch (reason) {
      reportError(reason);
    }
  };

  const changeAgentMode = async (mode: AppSettings["agentMode"]) => {
    const runtimeId = runtimeRef.current;
    if (!runtimeId || isStreaming) return;
    const nextPermission: AppSettings["permissionMode"] =
      mode === "agent" && permissionOverride === null
        ? (settings?.permissionMode ?? "ask")
        : mode !== "agent" && permissionOverride === null
          ? "read-only"
          : permissionMode;
    try {
      await harnessRuntimes.setPermission(runtimeId, { agentMode: mode, permission: nextPermission });
      setAgentModeOverride(mode);
    } catch (reason) {
      reportError(reason);
    }
  };

  const answerExtension = useCallback((response: { value?: string; confirmed?: boolean; cancelled?: true }) => {
    const runtimeId = runtimeRef.current;
    const activeReq = extensionRequest;
    setExtensionRequest(null);
    if (runtimeId && activeReq) {
      void respondToExtension(runtimeId, activeReq, response);
    }
  }, [extensionRequest]);

  return {
    messages,
    displayMessages,
    phase,
    error,
    isStreaming,
    isCompacting,
    retryStatus,
    extensionRequest,
    attachments,
    visibleModels,
    model,
    thinkingLevel,
    thinkingLevels,
    commands,
    isSwitchingModel,
    permissionMode,
    agentMode,
    stats,
    title,
    hasNewerParentContext,
    restart,
    submit,
    stop,
    attachFiles,
    pickAttachments,
    attachPayloads,
    removeAttachment,
    changeModel,
    changeThinking,
    changePermission,
    changeAgentMode,
    answerExtension,
  };
}
