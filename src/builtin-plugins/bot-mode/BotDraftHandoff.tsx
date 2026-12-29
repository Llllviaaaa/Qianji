import { useState } from "react";
import { redactSensitiveText } from "@qianji/protocol";

/** A deliberate text-only handoff. Never copy on navigation or window close. */
export function BotDraftHandoff({ text }: { readonly text: string }) {
  const [feedback, setFeedback] = useState("");
  if (!text.trim()) return null;
  if (redactSensitiveText(text) !== text) {
    return <small className="qj-bot-draft-handoff">草稿含敏感信息，刷新或关窗后不会恢复</small>;
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback("已复制草稿文字");
    } catch {
      setFeedback("复制失败，请选中文字手动复制");
    }
  }

  return (
    <small className="qj-bot-draft-handoff">
      <span role="status">{feedback || "草稿仅限当前窗口"}</span>
      <button type="button" onClick={() => void copy()}>复制草稿文字</button>
    </small>
  );
}
