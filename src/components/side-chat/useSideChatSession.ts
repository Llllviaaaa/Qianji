/** Own the fork once. The surface, input, toolbars and replacement slots retain the same handle. */
import { useCallback, useEffect, useId, useState } from "react";
import { useComposerState, useFrontendService, useSessionHandle } from "@qianji/client";
import { useSyncOnChange } from "../../hooks/useSyncOnChange";
import { promptTitle, type SideChatPanelProps, type SideChatPhase } from "./sideChatHelpers";

export function useSideChatSession({
  chatId, cwd, parentSessionFile, parentModel, parentThinkingLevel,
  parentMessageCount = 0, parentIsStreaming = false, onStateChange, onError,
}: SideChatPanelProps) {
  const id = useId();
  const [seed, setSeed] = useState({
    generation: 0, parentMessageCount, model: parentModel, thinkingLevel: parentThinkingLevel,
  });
  const restart = useCallback(() => {
    setSeed((prev) => ({
      generation: prev.generation + 1, parentMessageCount, model: parentModel, thinkingLevel: parentThinkingLevel,
    }));
  }, [parentMessageCount, parentModel, parentThinkingLevel]);

  // Keep the logical scope independent of both the parent and the Host's hidden file id.
  const sessionId = `side-chat:${id}:${seed.generation}`;
  const { handle, snapshot } = useSessionHandle(sessionId, {
    isolated: true, cwd, parentSessionFile, model: seed.model, thinkingLevel: seed.thinkingLevel, autoStart: true,
  });
  const composer = useFrontendService("composerService");
  const draft = useComposerState(sessionId);
  const messages = snapshot?.messages ?? [];
  const phase: SideChatPhase = snapshot?.phase === "ready" ? "ready" : snapshot?.phase === "error" ? "error" : "starting";
  const isStreaming = snapshot?.isStreaming === true;
  const firstPrompt = messages.find((message) => message.role === "user");
  const title = firstPrompt ? promptTitle(firstPrompt.content) : "侧边对话";
  const hasNewerParentContext = !parentIsStreaming && parentMessageCount > seed.parentMessageCount;
  const untouched = !messages.length && !isStreaming && !snapshot?.extensionRequest &&
    !draft?.draft && !draft?.prefill && !draft?.attachments.length;

  useSyncOnChange([hasNewerParentContext, phase, untouched], () => {
    if (hasNewerParentContext && phase === "ready" && untouched) restart();
  });

  useEffect(() => () => {
    composer?.releaseTemporaryDraft(sessionId);
  }, [composer, sessionId]);

  useEffect(() => {
    onStateChange?.(chatId, { title, phase, isStreaming });
  }, [chatId, isStreaming, onStateChange, phase, title]);

  useEffect(() => {
    if (snapshot?.error) onError?.(snapshot.error);
  }, [onError, snapshot?.error]);

  return {
    sessionId, title, phase, isStreaming, messages, hasNewerParentContext, restart,
    sessionFile: snapshot?.sessionFile, error: snapshot?.error, isCompacting: snapshot?.isCompacting,
    retryStatus: snapshot?.retryStatus,
    submit: (text: string) => handle?.sendMessage(text),
  };
}
