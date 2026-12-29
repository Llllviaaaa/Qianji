import type { ComposerService, ComposerSnapshot } from "@qianji/client";
import { X } from "lucide-react";

interface FollowUpQueueProps {
  items: ComposerSnapshot["managedFollowUpQueue"];
  service: ComposerService;
  streaming: boolean;
  disabled: boolean;
}

export function FollowUpQueue({ items, service, streaming, disabled }: FollowUpQueueProps) {
  return (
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
  );
}
