import { useEffect, useState, useSyncExternalStore } from "react";
import { rewindController, showToast, useActiveSession } from "@qianji/client";
import { LoaderCircle, MessageSquareReply, RotateCcw, Undo2, X } from "lucide-react";
import type { SmartRewindUiStore } from "./store.ts";
import { errorMessage } from "@qianji/protocol";

export const SMART_REWIND_BANNER_CSS = `
.sr-composer-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 8px 10px 2px;
  padding: 7px 10px 7px 12px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--qj-brand-primary, #006ee4) 8%, var(--qj-bg-hover, rgba(0, 0, 0, 0.04)));
  color: var(--qj-text-primary, var(--text));
  font-family: var(--qj-font-sans, var(--font-ui));
  font-size: 12.5px;
  line-height: 1.35;
}

.sr-banner-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.sr-banner-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 7px;
  background: var(--qj-brand-soft, color-mix(in srgb, var(--qj-brand-primary, #006ee4) 15%, transparent));
  color: var(--qj-brand-primary, #006ee4);
  flex-shrink: 0;
}

.sr-banner-copy {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.sr-banner-copy strong {
  font-weight: 600;
  color: var(--qj-text-primary, var(--text));
}

.sr-banner-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1.5px 7px;
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--qj-text-secondary, var(--text-2));
  background: var(--qj-bg-active, rgba(0, 0, 0, 0.06));
}

.sr-banner-actions {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.sr-banner-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 25px;
  padding: 0 9px;
  border: 0;
  border-radius: 999px;
  background: var(--qj-bg-surface, #ffffff);
  color: var(--qj-text-primary, var(--text));
  font-family: var(--qj-font-sans, var(--font-ui));
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
  transition: background-color 120ms ease, color 120ms ease, opacity 120ms ease;
}

.sr-banner-btn:hover:not(:disabled) {
  color: var(--qj-brand-primary, #006ee4);
}

.sr-banner-btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.sr-banner-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--qj-text-muted, var(--text-3));
  cursor: pointer;
}

.sr-banner-close:hover {
  background: var(--qj-bg-active, rgba(0, 0, 0, 0.07));
  color: var(--qj-text-primary, var(--text));
}
`;

export function ComposerRewindBannerView({ store }: { store: SmartRewindUiStore }) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { sessionId: activeSessionId } = useActiveSession();
  const [undoing, setUndoing] = useState(false);

  const banner = snapshot.banner;
  useEffect(() => {
    if (!banner) return;
    if (activeSessionId && banner.sessionId && activeSessionId !== banner.sessionId) {
      store.clearBanner();
    }
  }, [activeSessionId, banner, store]);

  if (!banner) return null;

  const summaryLabel =
    banner.mode === "code"
      ? `已恢复第 ${banner.turnNumber} 轮前的工作区代码快照`
      : `已回退至第 ${banner.turnNumber} 轮并回填原消息`;

  const subPill =
    banner.mode === "conversation"
      ? "保留当前代码"
      : banner.restoredFiles.length > 0
        ? `已还原 ${banner.restoredFiles.length} 个文件`
        : null;

  const handleUndo = async () => {
    if (undoing || banner.rewindSeq === undefined || !banner.sessionId) return;
    setUndoing(true);
    try {
      const ok = await rewindController.undoBranchRewind({
        sessionId: banner.sessionId,
        rewindSeq: banner.rewindSeq,
        restoreDraft: banner.alternateDraft,
      });
      if (ok) {
        store.clearBanner();
        showToast("已撤销回退并恢复原对话分支", "info");
      }
    } catch (error) {
      showToast(
        `撤销回退失败：${errorMessage(error)}`,
        "error",
      );
    } finally {
      setUndoing(false);
    }
  };

  return (
    <div className="sr-composer-banner" data-smart-rewind-banner="">
      <div className="sr-banner-main">
        <span className="sr-banner-icon" aria-hidden="true">
          <RotateCcw size={13} strokeWidth={2} />
        </span>
        <div className="sr-banner-copy">
          <strong>{summaryLabel}</strong>
          {subPill && <span className="sr-banner-pill">{subPill}</span>}
        </div>
      </div>

      <div className="sr-banner-actions">
        {banner.alternateDraft && (
          <button
            type="button"
            className="sr-banner-btn"
            disabled={undoing}
            onClick={() => store.swapBannerDraft()}
            title={banner.showingAlternate ? "重新填入刚才回退的原消息" : "恢复回退前输入框里尚未发送的草稿"}
          >
            <MessageSquareReply size={12.5} />
            <span>{banner.showingAlternate ? "切回回退消息" : "恢复原草稿"}</span>
          </button>
        )}

        {snapshot.config.showUndoBanner && banner.rewindSeq !== undefined && banner.sessionId !== "" && (
          <button
            type="button"
            className="sr-banner-btn"
            disabled={undoing}
            onClick={() => void handleUndo()}
            title="撤销本次回退，恢复刚才被撤回的对话轮次"
          >
            {undoing ? <LoaderCircle className="spin" size={12.5} /> : <Undo2 size={12.5} />}
            <span>撤销回退</span>
          </button>
        )}

        <button
          type="button"
          className="sr-banner-close"
          aria-label="关闭回退提示"
          title="关闭提示"
          onClick={() => store.clearBanner()}
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
}
