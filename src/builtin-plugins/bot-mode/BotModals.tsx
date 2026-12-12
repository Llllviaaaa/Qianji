/** 1:1 Meta Muse Modal Overlays (`src/builtin-plugins/bot-mode/BotModals.tsx`). */
import { useEffect, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { CloseCircleBtn } from "./BotPersonalizationEditor";
import type { BoundRenderFactoryFn } from "@qianji/client-slots";
import { BotActivityDetailModal } from "./BotActivityDetailModal";
import { BotIssueForm } from "./BotIssueForm";
import { BotFeatureView } from "./botFeatureViews";
import { featuresOf } from "./botFeatures";
import { BotSearchDialog } from "./BotSearchDialog";
import { BotSettingsShell } from "./BotSettingsShell";
import {
  closeActiveBotModal,
  useBotController,
  useBotSnapshot,
  useBotUiState,
} from "./botStore";
import { useLive2DDirectorState } from "./live2d/live2dDirectorStore";
import { Live2DShowcaseModal } from "./live2d/Live2DShowcaseModal";

export function BotModals({
  ctx,
  renderFactory,
}: {
  readonly ctx?: Context;
  readonly renderFactory?: BoundRenderFactoryFn;
}): ReactElement | null {
  const ui = useBotUiState();
  const director = useLive2DDirectorState();
  const snapshot = useBotSnapshot();
  const ctrl = useBotController(ctx);

  useEffect(() => {
    if (ui.modal === null || director.showcaseOpen || typeof window === "undefined") {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (typeof document !== "undefined" && document.querySelector("[data-escape-layer]") !== null) {
          return;
        }
        closeActiveBotModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [director.showcaseOpen, ui.modal]);

  if (director.showcaseOpen) {
    return <Live2DShowcaseModal ctx={ctx} />;
  }

  if (ui.modal === null) return null;

  const closeModal = () => closeActiveBotModal();

  if (ui.modal === "search") {
    return <BotSearchDialog key={`search-${ui.modalNonce}`} ctx={ctx} onClose={closeModal} />;
  }

  if (ui.modal === "scheduled") {
    const view = ui.selectedScheduledTaskId === "heartbeat" || !featuresOf(snapshot).schedule ? "patrol" : "schedule";
    return <BotFeatureView view={view} key={`sched-${ui.modalNonce}`} ctx={ctx} />;
  }

  if (ui.modal === "activity-detail") {
    return <BotActivityDetailModal key={`act-${ui.modalNonce}`} ctx={ctx} />;
  }

  if (ui.modal === "soul" || ui.modal === "memory") {
    return <BotFeatureView view={ui.modal} key={ui.modalNonce} ctx={ctx} />;
  }

  if (ui.modal === "shortcuts") {
    const rows: ReadonlyArray<readonly [string, string]> = [
      ["展开 / 收起左侧面板", "Ctrl + B"],
      ["展开 / 收起旁聊抽屉", "Ctrl + J"],
      ["全局搜索", "Ctrl + K"],
      ["打开设置", "Ctrl + ,"],
      ["丝滑切换 Agent / Bot", "Ctrl + Shift + M"],
      ["紧急安全模式（暂停外部插件）", "Ctrl + Shift + Alt + R"],
    ];
    return (
      <div className="qj-bot-modal-backdrop" onClick={closeModal}>
        <div className="qj-bot-dialog qj-muse-compact-modal" onClick={(e) => e.stopPropagation()}>
          <div className="qj-muse-modal-head">
            <span className="qj-muse-modal-title">键盘快捷键</span>
            <CloseCircleBtn label="关闭快捷键" onClick={closeModal} />
          </div>
          <div className="qj-muse-shortcut-list">
            {rows.map(([label, chord]) => (
              <div key={label} className="qj-muse-shortcut-row">
                <span>{label}</span>
                <kbd>{chord}</kbd>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (ui.modal === "live-view") {
    return <BotFeatureView view="live-view" ctx={ctx} />;
  }

  if (ui.modal === "file-preview" || ui.modal === "doc-preview") {
    return <BotFeatureView ctx={ctx} view="file-preview" />;
  }

  if (ui.modal === "space-detail" && ui.activeSpace !== null) {
    const sp = ui.activeSpace;
    return (
      <div className="qj-bot-modal-backdrop" onClick={closeModal}>
        <div className="qj-bot-dialog qj-muse-editor-modal" onClick={(e) => e.stopPropagation()}>
          <div className="qj-muse-modal-head">
            <div>
              <div className="qj-muse-modal-title">{sp.title}</div>
              <div className="qj-muse-modal-sub">更新于 {sp.updatedLabel}</div>
            </div>
            <CloseCircleBtn label="关闭空间详情" onClick={closeModal} />
          </div>
          <div className="qj-muse-space-detail-box">{sp.description}</div>
          <div className="qj-muse-modal-foot">
            <button
              type="button"
              className="qj-soft-btn qj-sheet-pill-xs"
              onClick={() => ctrl.jumpToChatWithPrompt(`继续推进空间「${sp.title}」的下一步计划：`)}
            >
              在主聊天中推进
            </button>
            <button
              type="button"
              className="qj-muse-blue-pill-btn sm"
              onClick={() => {
                closeModal();
                ctrl.triggerHandoff(
                  sp.handoff ?? {
                    id: sp.id,
                    title: sp.title,
                    kindLabel: "常驻空间",
                    summary: sp.description,
                    targetCwd: "",
                  },
                );
              }}
            >
              在 Agent 工作台中打开 ↗
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (ui.modal === "report-issue") {
    return (
      <div className="qj-bot-modal-backdrop" onClick={closeModal}>
        <div className="qj-bot-dialog qj-muse-compact-modal" onClick={(e) => e.stopPropagation()}>
          <div className="qj-muse-modal-head">
            <span className="qj-muse-modal-title">报告问题</span>
            <CloseCircleBtn label="关闭反馈" onClick={closeModal} />
          </div>
          <BotIssueForm ctx={ctx} onClose={closeModal} />
        </div>
      </div>
    );
  }

  return <BotSettingsShell ctx={ctx} renderFactory={renderFactory} onClose={closeModal} />;
}
