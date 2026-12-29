import { useFrontendService, type UiMessage } from "@qianji/client";
import { sameLocalPath, splitAttachedFiles, splitMessageHeaders } from "@qianji/protocol";
import { ListRestart } from "lucide-react";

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

  return (
    <button type="button" className="dshc-action" title="复用提示，追加到输入框" aria-label="复用提示" onClick={reuse}>
      <ListRestart size={15} strokeWidth={1.25} aria-hidden="true" />
    </button>
  );
}
