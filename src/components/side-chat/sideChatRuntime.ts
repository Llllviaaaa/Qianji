/**
 * Imperative Harness runtime helpers for `useSideChatSession`
 * (`src/components/side-chat/sideChatRuntime.ts`).
 *
 * Isolates forked side-session startup/binding, transcript event dispatching,
 * and slash-command execution from React state orchestration.
 */
import { parseSlashCommandText, sameLocalPath } from "@qianji/protocol";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { agent } from "../../lib/agent";
import { harnessRuntimes } from "../../lib/harnessRuntime";
import { slashReply } from "../../lib/pluginSearchReply";
import {
  completeAssistant,
  endToolCall,
  interruptTurn,
  replaceOrAppend,
  resetStreamingAssistant,
  startAssistant,
  startToolCall,
  streamAssistant,
  type TranscriptEvent,
} from "../../lib/transcript";
import { useAppStore } from "../../store";
import type {
  AppSettings,
  ExtensionUIRequest,
  ModelInfo,
  SessionStats,
  SlashCommand,
  UiMessage,
} from "../../types";

export interface SideChatInitialSyncInputs {
  parentModel: ModelInfo | null;
  parentThinkingLevel: string | undefined;
  permissionMode: AppSettings["permissionMode"];
  agentMode: AppSettings["agentMode"];
}

export interface BootedSideRuntime {
  runtimeId: string;
  model: ModelInfo | null;
  thinkingLevel: string;
  models: ModelInfo[];
  thinkingLevels: string[];
  commands: SlashCommand[] | null;
}

export async function bootForkedSideRuntime(
  cwd: string,
  parentSessionFile: string,
  initial: SideChatInitialSyncInputs,
  isDisposed: () => boolean,
  onRuntimeStarted: (runtimeId: string) => void,
): Promise<BootedSideRuntime | null> {
  const started = await agent.start(cwd, parentSessionFile, true);
  if (isDisposed()) {
    void agent.stop(started.runtimeId).catch(() => undefined);
    return null;
  }
  onRuntimeStarted(started.runtimeId);

  const [state, availableModels, availableCommands] = await Promise.all([
    harnessRuntimes.state(started.runtimeId),
    harnessRuntimes.models(),
    harnessRuntimes.commands(cwd).catch((): SlashCommand[] | null => null),
  ]);
  const sideFile = state.sessionFile ?? null;
  if (!sideFile || sameLocalPath(sideFile, parentSessionFile)) {
    throw new Error("无法创建独立的侧边聊天会话");
  }
  await agent.bindSession(started.runtimeId, sideFile);

  await harnessRuntimes.setPermission(started.runtimeId, {
    permission: initial.permissionMode,
    agentMode: initial.agentMode,
  }).catch(() => undefined);

  let resolvedModel = state.model ?? initial.parentModel ?? null;
  if (
    initial.parentModel
    && (!state.model
      || state.model.provider !== initial.parentModel.provider
      || state.model.id !== initial.parentModel.id)
  ) {
    resolvedModel = await harnessRuntimes
      .setModel(started.runtimeId, initial.parentModel.provider, initial.parentModel.id)
      .catch(() => resolvedModel);
  }

  let resolvedLevel = state.thinkingLevel ?? initial.parentThinkingLevel ?? "off";
  if (initial.parentThinkingLevel && initial.parentThinkingLevel !== resolvedLevel) {
    await harnessRuntimes
      .setThinkingLevel(started.runtimeId, initial.parentThinkingLevel)
      .then(() => {
        resolvedLevel = initial.parentThinkingLevel ?? resolvedLevel;
      })
      .catch(() => undefined);
  }

  return {
    runtimeId: started.runtimeId,
    model: resolvedModel,
    thinkingLevel: resolvedLevel,
    models: availableModels,
    thinkingLevels: harnessRuntimes.thinkingLevels(resolvedModel),
    commands: availableCommands,
  };
}

export interface SideChatEventSink {
  runtimeRef: MutableRefObject<string | null>;
  activeTurnStartedAtRef: MutableRefObject<number | null>;
  flushPendingDeltas: () => void;
  queueDelta: (text?: string, thinking?: string) => void;
  refreshStats: (runtimeId: string) => Promise<void>;
  setRetryStatus: Dispatch<SetStateAction<string | null>>;
  setIsStreaming: Dispatch<SetStateAction<boolean>>;
  setIsCompacting: Dispatch<SetStateAction<boolean>>;
  setMessages: Dispatch<SetStateAction<UiMessage[]>>;
  setExtensionRequest: Dispatch<SetStateAction<ExtensionUIRequest | null>>;
}

export function applySideChatTranscriptEvent(
  runtimeId: string,
  event: TranscriptEvent,
  sink: SideChatEventSink,
): void {
  if (runtimeId !== sink.runtimeRef.current) return;
  switch (event.type) {
    case "turn-start":
      sink.flushPendingDeltas();
      sink.activeTurnStartedAtRef.current = Date.now();
      sink.setRetryStatus(null);
      sink.setIsStreaming(true);
      return;
    case "turn-end":
      sink.flushPendingDeltas();
      sink.activeTurnStartedAtRef.current = null;
      sink.setRetryStatus(null);
      sink.setIsStreaming(false);
      void sink.refreshStats(runtimeId);
      return;
    case "turn-interrupted":
      sink.flushPendingDeltas();
      sink.setRetryStatus(null);
      sink.setIsStreaming(false);
      sink.setMessages((current) => interruptTurn(current));
      return;
    case "user":
      sink.flushPendingDeltas();
      sink.setMessages((current) => {
        const last = [...current].reverse().find((message) => message.role === "user");
        const pending = last && !last.entryId && last.content === event.message.content ? last.id : undefined;
        return replaceOrAppend(current, pending, event.message);
      });
      return;
    case "assistant-start":
      sink.flushPendingDeltas();
      sink.setRetryStatus(null);
      sink.setMessages((current) => startAssistant(current));
      return;
    case "assistant-delta":
      sink.setRetryStatus(null);
      sink.queueDelta(event.text, event.thinking);
      return;
    case "assistant-tool-calls":
      sink.flushPendingDeltas();
      sink.setRetryStatus(null);
      sink.setMessages((current) => streamAssistant(current, { toolCalls: event.calls }));
      return;
    case "assistant": {
      sink.flushPendingDeltas();
      const startedAt = sink.activeTurnStartedAtRef.current;
      const durationMs = startedAt === null ? undefined : Date.now() - startedAt;
      sink.setRetryStatus(null);
      sink.setMessages((current) => completeAssistant(current, { ...event.message, durationMs }));
      return;
    }
    case "retry-status":
      sink.flushPendingDeltas();
      sink.setRetryStatus(event.text);
      sink.setMessages((current) => resetStreamingAssistant(current));
      return;
    case "tool-start":
      sink.flushPendingDeltas();
      sink.setMessages((current) => startToolCall(current, event.callId, event.name, event.args));
      return;
    case "tool-end":
      sink.flushPendingDeltas();
      sink.setMessages((current) => endToolCall(current, event.callId, event.name, event.result));
      return;
    case "compaction-start":
      sink.setIsCompacting(true);
      return;
    case "compaction-end":
      sink.setIsCompacting(false);
      return;
    case "ui-request":
      if (event.request.method === "notify") {
        useAppStore.getState().showToast(event.request.message, event.request.notifyType ?? "info");
      } else {
        sink.setExtensionRequest(event.request);
      }
      return;
    default:
      return;
  }
}

export type SideChatSlashResult =
  | { readonly kind: "passthrough" }
  | { readonly kind: "handled"; readonly ok: boolean }
  | { readonly kind: "rewrite"; readonly metaPrompt: string };

export async function tryRunSideChatSlashCommand(
  runtimeId: string,
  message: string,
  deps: {
    runtimeRef: MutableRefObject<string | null>;
    restart: () => void;
    setIsCompacting: Dispatch<SetStateAction<boolean>>;
    setStats: Dispatch<SetStateAction<SessionStats | null>>;
    setMessages: Dispatch<SetStateAction<UiMessage[]>>;
    reportError: (reason: unknown) => string;
  },
): Promise<SideChatSlashResult> {
  const slash = parseSlashCommandText(message);
  if (slash === null) return { kind: "passthrough" };
  try {
    const commandResult = await harnessRuntimes.runCommand(runtimeId, slash.command, slash.args);
    if (!commandResult.handled) return { kind: "passthrough" };
    if (commandResult.clientAction === "clear") {
      deps.restart();
      return { kind: "handled", ok: true };
    }
    if (commandResult.clientAction === "compact") {
      deps.setIsCompacting(true);
      try {
        await harnessRuntimes.compact(runtimeId);
        const nextStats = await harnessRuntimes.stats(runtimeId).catch(() => null);
        if (deps.runtimeRef.current === runtimeId) deps.setStats(nextStats);
        deps.setMessages((current) => [
          ...current,
          {
            id: `side-compact-${Date.now()}`,
            role: "notice",
            content: "已压缩侧边对话上下文。",
            timestamp: Date.now(),
          },
        ]);
      } finally {
        deps.setIsCompacting(false);
      }
      return { kind: "handled", ok: true };
    }
    if (commandResult.prompt !== undefined && commandResult.prompt.trim() !== "") {
      return { kind: "rewrite", metaPrompt: commandResult.prompt };
    }
    const now = Date.now();
    const nonce = `${now}-${Math.random().toString(36).slice(2, 7)}`;
    const outputText = commandResult.output ?? `已执行 \`/${slash.command}\`。`;
    deps.setMessages((current) => [
      ...current,
      { id: `side-slash-user-${nonce}`, role: "user", content: message, timestamp: now },
      {
        id: `side-slash-assistant-${nonce}`,
        role: "assistant",
        ...slashReply(slash.command, outputText, nonce),
        ...(commandResult.isError ? { isError: true } : {}),
        timestamp: now,
      },
    ]);
    return { kind: "handled", ok: true };
  } catch (reason) {
    deps.reportError(reason);
    return { kind: "handled", ok: false };
  }
}
