import { useCallback, useSyncExternalStore } from "react";
import { useFrontendService, type UiMessage } from "@qianji/client";
import { sameLocalPath, splitAttachedFiles, splitMessageHeaders } from "@qianji/protocol";
import { CalendarClock, ListRestart } from "lucide-react";
import { schedulePromptWarning, scheduleSeeds } from "./schedulePrompt";

/** Reuse the typed instructions, never the previous turn's attachment manifest or linked context. */
export function reusablePrompt(content: string, images: boolean) {
  const { text: body, files } = splitAttachedFiles(content);
  const { text, quotedText, connectors } = splitMessageHeaders(body);
  return {
    text: text.trim(),
    omittedFiles: images || files.length > 0,
    omittedContext: quotedText !== null || connectors.length > 0,
  };
}

export function appendPrompt(draft: string, text: string): string {
  if (!text || draft === text || draft.endsWith("\n\n" + text)) return draft;
  return draft ? draft + "\n\n" + text : text;
}

export function ReusePrompt({ message, sessionFile, cwd }: {
  message: UiMessage;
  sessionFile: string;
  cwd: string;
}) {
  const composer = useFrontendService("composerService");
  const sessions = useFrontendService("sessionService");
  const navigation = useFrontendService("navigationService");
  // History can already be visible while the runtime still holds the previous
  // model. Subscribe only to readiness so streaming never repaints every row.
  const subscribe = useCallback((notify: () => void) => sessions?.subscribe(notify) ?? (() => {}), [sessions]);
  const waitingForModel = () => {
    const current = sessions?.getSnapshot();
    return current?.connection === "starting" || current?.isSwitchingModel === true
      || (current?.connection === "running" && current.sessionId === null);
  };
  const pending = useSyncExternalStore(subscribe, waitingForModel, waitingForModel);
  const { text, omittedFiles, omittedContext } = reusablePrompt(message.content, Boolean(message.images?.length));
  if (!composer || !sessions || !text) return null;

  function reuse() {
    const active = sessions?.getSnapshot();
    if (!active || !composer || active.sessionFile !== sessionFile || !sameLocalPath(active.cwd, cwd)) {
      navigation?.showToast("会话已切换，请在原对话中复用提示。", "warning");
      return;
    }
    const { sessionKey, draft, sending, pendingAttachmentReads, prefill } = composer.getSnapshot();
    if (sending || pendingAttachmentReads || prefill !== null || active.connection === "starting") {
      navigation?.showToast("输入框正在处理内容，请稍后再试。", "warning");
      return;
    }
    const next = appendPrompt(draft, text);
    if (next !== draft) composer.setDraft(next, sessionKey);
    composer.focusInput(sessionKey);
    const result = next === draft ? "提示已在输入框中" : draft ? "已追加到草稿末尾" : "已填入输入框";
    const context = [omittedFiles && "原附件需重新添加", omittedContext && "未带入原引用或连接器"].filter(Boolean);
    navigation?.showToast([result, ...context].join("，") + "。", "info");
  }

  function schedule() {
    const active = sessions?.getSnapshot();
    if (!navigation || !active || !cwd || active.sessionFile !== sessionFile || !sameLocalPath(active.cwd, cwd)) {
      navigation?.showToast("会话已切换，请回到原对话再设为定时任务。", "warning");
      return;
    }
    const warning = schedulePromptWarning(message.content.trim(), omittedFiles || omittedContext);
    if (warning) {
      navigation.showToast(warning, "warning");
      return;
    }
    if (!active.model || waitingForModel()) {
      navigation.showToast("请确认当前对话的模型后再设为定时任务。", "warning");
      return;
    }
    navigation.setHubView("scheduled");
    const route = navigation.getSnapshot().activeRoute;
    if (route.kind === "hub" && route.view === "scheduled") {
      scheduleSeeds.set(route, {
        prompt: text, cwd, model: { provider: active.model.provider, model: active.model.id },
      });
    }
  }

  return (
    <>
      <button type="button" className="dshc-action" title="复用提示，追加到输入框" aria-label="复用提示" onClick={reuse}>
        <ListRestart size={15} strokeWidth={1.25} aria-hidden="true" />
      </button>
      <button
        type="button" className="dshc-action" disabled={pending}
        title={pending ? "正在恢复对话模型，稍后可设为定时任务" : "设为定时任务，先预览再保存"}
        aria-label="设为定时任务" onClick={schedule}
      >
        <CalendarClock size={15} strokeWidth={1.25} aria-hidden="true" />
      </button>
    </>
  );
}
