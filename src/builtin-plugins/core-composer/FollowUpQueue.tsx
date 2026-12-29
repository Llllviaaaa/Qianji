import { showToast, type ComposerService, type ComposerSnapshot } from "@qianji/client";
import { Copy, X } from "lucide-react";

interface FollowUpQueueProps {
  items: ComposerSnapshot["managedFollowUpQueue"];
  service: ComposerService;
  streaming: boolean;
  disabled: boolean;
}

export function FollowUpQueue({ items, service, streaming, disabled }: FollowUpQueueProps) {
  const hasText = items.some(item => item.text.trim() !== "");

  async function copyQuestions() {
    // The preview also contains file names. Copy only the author's original text.
    const text = items.map(item => item.text).filter(value => value.trim() !== "").join("\n\n");
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showToast(items.some(item => item.attachments.length) ? "已复制追问文字，不含附件" : "已复制追问文字", "success");
    } catch {
      showToast("复制失败，请检查剪贴板权限后重试", "error");
    }
  }

  return (
    <div className="qj-follow-up-panel">
      <div className="qj-follow-up-notice">
        <span>刷新或退出后，追问会清空</span>
        <button
          type="button"
          disabled={!hasText}
          title={hasText ? "按顺序复制全部追问文字，不含附件" : "只有附件，没有可复制的文字"}
          onClick={() => void copyQuestions()}
        >
          <Copy size={13} aria-hidden="true" />
          复制追问文字
        </button>
      </div>
      <ul className="qj-follow-up-queue" aria-label="待发送的追问">
        {items.map(({ id, text, attachments, paused }) => {
          const files = attachments.map((file) => file.fileName).join("、");
          const preview = [text.trim(), files].filter(Boolean).join(" · ");
          return (
            <li key={id} data-paused={paused || undefined}>
              <span className="qj-follow-up-status">{paused ? "已暂停" : "排队中"}</span>
              <span className="qj-follow-up-preview" title={preview}>{preview}</span>
              <button type="button" disabled={disabled} onClick={() => void service.steerQueuedMessage(id)}>
                {streaming ? "插队发送" : "发送"}
              </button>
              <button type="button" aria-label="移除追问" title="移除追问" onClick={() => service.removeQueuedMessage(id)}>
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
