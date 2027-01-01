import type { Context } from "@deepseek-ai/cordis";
import { showToast, useFrontendService, usePluginConfig } from "@qianji/client";
import { useSlotScope } from "@qianji/client-slots";
import { useId, useRef } from "react";
import { Ellipsis, Link2, Quote, Share2 } from "lucide-react";

export const name = "message-actions";
export const inject = ["slots"];

export interface MessageActionsConfig {
  enableShare?: boolean;
  enablePermalink?: boolean;
  enableQuoteReply?: boolean;
}

const DEFAULT_CONFIG: Required<MessageActionsConfig> = {
  enableShare: true,
  enablePermalink: true,
  enableQuoteReply: true,
};

function AssistantMessageTools({
  messageId,
  contentText,
}: {
  messageId: string;
  contentText: string;
}) {
  const menuId = useId();
  const menu = useRef<HTMLDivElement>(null);
  const cfg = usePluginConfig<MessageActionsConfig>("message-actions", DEFAULT_CONFIG);
  const { sessionId } = useSlotScope();
  const composer = useFrontendService("composerService");
  const enableShare = cfg.enableShare !== false;
  const enablePermalink = cfg.enablePermalink !== false;
  const enableQuoteReply = cfg.enableQuoteReply !== false;

  const shareContent = () => {
    const nav = navigator as Navigator & { share?: (data: { text?: string }) => Promise<void> };
    if (typeof nav.share === "function") {
      void nav.share({ text: contentText }).catch(() => {
        void navigator.clipboard
          .writeText(contentText)
          .then(() => showToast("已复制回复，可粘贴分享", "info"))
          .catch(() => undefined);
      });
      return;
    }
    void navigator.clipboard
      .writeText(contentText)
      .then(() => showToast("已复制回复，可粘贴分享", "info"))
      .catch(() => undefined);
  };

  const anchorMessage = () => {
    const node = document.getElementById(`message-${messageId}`);
    node?.scrollIntoView({ behavior: "smooth", block: "center" });
    const address = new URL(window.location.href);
    address.searchParams.delete("token");
    address.hash = "message-" + messageId;
    const url = address.href;
    void navigator.clipboard
      .writeText(url)
      .then(() => showToast("已复制消息定位", "info"))
      .catch(() => undefined);
  };

  const quoteReply = () => {
    const excerpt = contentText
      .trim()
      .split(/\r?\n/)
      .slice(0, 6)
      .map((line) => `> ${line}`)
      .join("\n");
    if (!excerpt) return;
    if (!composer || !sessionId) return;
    const previous = composer.getDraft(sessionId);
    composer.prefill([previous, `${excerpt}\n\n请基于以上内容继续说明：`].filter(Boolean).join("\n\n"), sessionId);
  };

  if (!enableShare && !enablePermalink && !enableQuoteReply) return null;
  return (
    <>
      <button type="button" className="dshc-action" title="更多操作" aria-label="更多操作"
        popoverTarget={menuId} onClick={event => {
          const panel = menu.current;
          if (!panel) return;
          const rect = event.currentTarget.getBoundingClientRect();
          panel.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 184)) + "px";
          const above = rect.bottom + 156 > window.innerHeight;
          panel.style.top = above ? "auto" : rect.bottom + 5 + "px";
          panel.style.bottom = above ? window.innerHeight - rect.top + 5 + "px" : "auto";
        }}>
        <Ellipsis size={16} strokeWidth={1.7} />
      </button>
      <div id={menuId} ref={menu} popover="auto" className="qj-message-more" role="group" aria-label="消息操作"
        data-contain-focus="true"
        onToggle={(event: { newState: string }) => { if (event.newState === "open") menu.current?.querySelector("button")?.focus(); }}
        onClick={event => {
          if (event.target instanceof Element && event.target.closest("button")) menu.current?.hidePopover();
        }}
        onKeyDown={event => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          const choices = Array.from(menu.current?.querySelectorAll("button") ?? []);
          const index = choices.findIndex(item => item === event.target);
          choices[(index + (event.key === "ArrowUp" ? -1 : 1) + choices.length) % choices.length]?.focus();
        }}>
        {enableQuoteReply && <button type="button" onClick={quoteReply}><Quote size={15} />引用追问</button>}
        {enableShare && <button type="button" onClick={shareContent}><Share2 size={15} />分享</button>}
        {enablePermalink && <button type="button" onClick={anchorMessage}><Link2 size={15} />定位此消息</button>}
      </div>
    </>
  );
}

export function apply(ctx: Context): void {
  ctx.slots.register("conversation.message.actions", {
    id: "message-actions:assistant",
    order: 20,
    component: ({ message, contentText }) => {
      if (message.role !== "assistant") return null;
      return <AssistantMessageTools messageId={message.id} contentText={contentText} />;
    },
  });
}

export default {
  name,
  inject,
  apply,
};
