import type { UiMessage } from "@qianji/client";
import { containsSensitivePreference, splitAttachedFiles, splitMessageHeaders } from "@qianji/protocol";

function plainRequest(message: UiMessage): string | null {
  if (message.images?.length || message.isError || message.isAborted || message.content.length > 160) return null;
  const text = message.content.trim();
  if (text.length < 8 || /[\r\n@/\\<>]|^\s*[!#]|附加的本地文件|已关联连接器上下文/.test(text)) return null;
  if (containsSensitivePreference(text) || /密码|口令|密钥|令牌|私钥|验证码|身份证|银行卡|(?:[0-9０-９][\s().（）-]*){7}|\[REDACTED\]/i.test(text)) return null;
  if (splitAttachedFiles(text).text !== text || splitMessageHeaders(text).text !== text) return null;
  return text;
}

/** The latest request must recur in the local transcript. Never search or index older sessions. */
export function repeatedRequest(messages: readonly UiMessage[] | undefined): string | null {
  if (!messages) return null;
  const seen = new Set<string>();
  let latest: string | null = null;
  for (let i = messages.length - 1; i >= Math.max(0, messages.length - 120); i--) {
    const message = messages[i];
    if (!message || message.role !== "user") continue;
    if (latest === null) {
      latest = plainRequest(message);
      if (!latest) return null;
    } else if (message.content.length > 160 || message.content.trim() !== latest || !plainRequest(message)) continue;
    seen.add(message.entryId ?? message.id);
    if (seen.size === 3) return latest;
  }
  return null;
}
