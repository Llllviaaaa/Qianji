/**
 * Client entry for `smart-rewind` (`智能检查点回退`).
 *
 * Competitor-grade checkpoint rewind & time-machine UX (modeled after Cursor
 * Checkpoints, Claude Code `Esc Esc` / `/rewind`, and Windsurf Revert-to-Step):
 * 1. Automatically restores rewound user message text + image attachments into
 *    the Composer input box with focus & caret at end.
 * 2. Replaces native OS `confirm()` with a sleek Muse-styled Checkpoint Rewind
 *    Sheet supporting 3 modes (`both`, `conversation`, `code`) + live Git diff
 *    file preview + keyboard navigation (`1` / `2` / `3`, `↑` / `↓`, `Enter`, `Esc`).
 * 3. Protects existing unsent Composer drafts by stashing them with a 1-click
 *    2-way swap button (`恢复原草稿` / `切回回退消息`) in the Composer banner.
 * 4. Supports 1-click `撤销回退` (in-place append-only branch restoration via
 *    `smartRewind.undoBranch`) and `Esc Esc` / `/rewind` Time-Machine timeline.
 */
import type { Context } from "@deepseek-ai/cordis";
import {
  getActiveSessionSnapshot,
  rewindController,
  showToast,
  type UiMessage,
} from "@qianji/client";
import { ComposerRewindBannerView, SMART_REWIND_BANNER_CSS } from "./banner.tsx";
import { SmartRewindDialogOverlay } from "./dialog.tsx";
import {
  SmartRewindUiStore,
  readInstantOverride,
  type SmartRewindPluginConfig,
} from "./store.ts";
import { SMART_REWIND_DIALOG_CSS } from "./styles.ts";

export type { SmartRewindPluginConfig };

export const name = "smart-rewind-client";
export const inject = ["slots", "composerService", "menuService", "styles"];

export function apply(ctx: Context, rawConfig: SmartRewindPluginConfig = {}): void {
  const uiStore = new SmartRewindUiStore(rawConfig);
  uiStore.setConfig(rawConfig);
  ctx.styles.inject(`${SMART_REWIND_BANNER_CSS}\n${SMART_REWIND_DIALOG_CSS}`, "smart-rewind");

  ctx.effect(() => {
    const offDraftSent = rewindController.onDraftSent(() => {
      uiStore.clearBanner();
    });

    let lastEscAt = 0;
    const onWindowKeyDown = (event: KeyboardEvent) => {
      const cfg = uiStore.getSnapshot().config;
      if (!cfg.doubleEscShortcut) return;
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (uiStore.getSnapshot().dialog?.open) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (getActiveSessionSnapshot().isStreaming) return;
      const turns = rewindController.listRewindableTurns();
      if (turns.length === 0) return;

      const now = Date.now();
      if (now - lastEscAt <= 450) {
        lastEscAt = 0;
        const latest = turns[turns.length - 1];
        if (!latest) return;
        event.preventDefault();
        uiStore.openDialog({
          timelineMode: true,
          selectedMessageId: latest.message.id,
          turns,
        });
      } else {
        lastEscAt = now;
      }
    };
    window.addEventListener("keydown", onWindowKeyDown);

    return () => {
      window.removeEventListener("keydown", onWindowKeyDown);
      offDraftSent();
      uiStore.dispose();
    };
  });

  const openTimeline = (): boolean => {
    if (getActiveSessionSnapshot().isStreaming) {
      showToast("请等待当前回复完成后再打开检查点回退", "warning");
      return true;
    }
    const turns = rewindController.listRewindableTurns();
    const latest = turns[turns.length - 1];
    if (!latest) {
      showToast("当前对话暂无可回退的用户消息", "info");
      return true;
    }
    uiStore.openDialog({
      timelineMode: true,
      selectedMessageId: latest.message.id,
      turns,
    });
    return true;
  };

  ctx.composerService.registerRewindHandler({
    id: "smart-rewind:handler",
    order: 10,
    onOpenTimeline: () => {
      openTimeline();
    },
    onRewindMessage: async (message: UiMessage): Promise<boolean> => {
      const cfg = uiStore.getSnapshot().config;
      const instantOverride = readInstantOverride();
      const effectiveInstant = instantOverride ?? cfg.instantWhenClean;

      const inspected = await rewindController.inspectMessage(message.id);
      if (!inspected) {
        showToast("无法定位这条消息的会话检查点", "warning");
        return false;
      }

      if (effectiveInstant && !inspected.changed && !inspected.checkpointUnavailable) {
        const outcome = await rewindController.performRewind({
          message,
          entryId: inspected.entryId,
          mode: inspected.hasCheckpoint ? cfg.defaultMode : "conversation",
          protectDraft: cfg.protectDraft,
        });
        if (outcome) {
          uiStore.setBanner(outcome);
          return true;
        }
        return false;
      }

      const turns = rewindController.listRewindableTurns();
      return await new Promise<boolean>((resolve) => {
        uiStore.openDialog({
          timelineMode: false,
          selectedMessageId: message.id,
          turns:
            turns.length > 0
              ? turns
              : [
                  {
                    message,
                    turnNumber: 1,
                    totalTurns: 1,
                    subsequentMessageCount: inspected.subsequentMessageCount,
                  },
                ],
          resolve,
        });
      });
    },
  });

  ctx.composerService.registerSlashInterceptor({
    id: "smart-rewind:slash",
    order: 10,
    onSlashCommand: (cmdName) => {
      if (cmdName.toLowerCase() !== "rewind") return false;
      return openTimeline();
    },
  });

  ctx.menuService.register({
    id: "smart-rewind:thread-menu",
    location: "thread.more",
    label: "检查点时光机…",
    order: 25,
    when: ({ sessionFile }) => Boolean(sessionFile),
    onSelect: () => {
      openTimeline();
    },
  });

  ctx.slots.register("composer.banners", {
    id: "smart-rewind:composer-banner",
    order: 10,
    component: ({ isolated }) =>
      isolated ? null : (
        <div className="composer-plugin-banner">
          <ComposerRewindBannerView store={uiStore} />
        </div>
      ),
  });

  ctx.slots.register("shell.overlays", {
    id: "smart-rewind:dialog-overlay",
    order: 10,
    component: () => <SmartRewindDialogOverlay store={uiStore} />,
  });
}

export default {
  name,
  inject,
  apply,
};
