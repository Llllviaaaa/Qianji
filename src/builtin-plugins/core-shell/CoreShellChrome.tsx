import { type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import {
  useFrontendService,
  useNavigationState,
  useRpcState,
} from "@qianji/client";
import type { BoundRenderSlotFn } from "@qianji/client-slots";
import { HandoffReturn, returnKey } from "./HandoffReturn";
import { useSlotRegistryVersion } from "./useSlotRegistryVersion";

export function useBotStageAvailable(ctx?: Context): boolean {
  const slotsRegistry = ctx?.slots?.registry;
  useSlotRegistryVersion(slotsRegistry);
  return (slotsRegistry?.getFactoryCandidates("bot.stage").length ?? 0) > 0;
}

/**
 * Context handoff return bar rendered inside `CoreShellTopbar` when an active
 * Bot -> Agent task handoff is in flight.
 */
export function BotHandoffReturnChip({ ctx }: { readonly ctx?: Context }): ReactElement | null {
  const task = useNavigationState(ctx)?.activeBotHandoff;
  const available = useBotStageAvailable(ctx);
  return available && task ? <HandoffReturn key={returnKey(task)} ctx={ctx} task={task} /> : null;
}

export function CoreShellStatusbar({
  effectiveCwd,
  sessionFile,
  renderSlot,
  hasSlotStatusbarItems,
}: {
  readonly effectiveCwd: string;
  readonly sessionFile: string | null;
  readonly renderSlot: BoundRenderSlotFn;
  readonly hasSlotStatusbarItems: boolean;
}): ReactElement | null {
  if (!hasSlotStatusbarItems) return null;

  return (
    <footer className="qj-workspace-statusbar" role="status" aria-label="工作区状态栏">
      <div style={{ display: "inline-flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
        {renderSlot("shell.statusbar", { cwd: effectiveCwd, sessionFile, align: "left" })}
      </div>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
        {renderSlot("shell.statusbar", { cwd: effectiveCwd, sessionFile, align: "right" })}
      </div>
    </footer>
  );
}

export function CoreShellGlobalChrome({
  ctx,
  effectiveCwd,
  sessionFile,
  renderSlot,
}: {
  readonly ctx?: Context;
  readonly effectiveCwd: string;
  readonly sessionFile: string | null;
  readonly renderSlot: BoundRenderSlotFn;
}): ReactElement {
  const navigationService = useFrontendService("navigationService", ctx);
  const rpcService = useFrontendService("rpcService", ctx);
  const navSnap = useNavigationState(ctx);
  const rpcSnap = useRpcState(ctx);

  const toasts = navSnap?.toasts ?? [];
  const handoffBannerText = navSnap?.handoffBannerText ?? null;

  return (
    <>
      {handoffBannerText !== null && (
        <div id="handoff-ribbon" className="qj-handoff-ribbon visible" role="status" aria-live="polite">
          <span className="qj-handoff-ribbon-dot" aria-hidden="true" />
          <span>{handoffBannerText}</span>
        </div>
      )}

      {/* Global overlays slot root enforces pointer-events: none (ADR 0016 / ADR 0023) */}
      <div
        className="client-plugin-overlay-slot"
        data-slot="shell.overlays"
        style={{ pointerEvents: "none" }}
      >
        {renderSlot("shell.overlays", { cwd: effectiveCwd, sessionFile })}
      </div>

      {renderSlot("shell.modals", { cwd: effectiveCwd, sessionFile })}

      {rpcSnap !== undefined && rpcSnap.hostStatus !== "connected" && (
        <div
          className={`host-status-banner${rpcSnap.hostStatus === "failed" ? " failed" : ""}`}
          role="status"
        >
          <span>
            {rpcSnap.hostStatus === "failed"
              ? "千机后台启动失败。可继续写草稿，重启成功后请手动发送。"
              : "千机后台正在重连。可继续写草稿，恢复后请手动发送。"}
          </span>
          {rpcSnap.hostStatus === "failed" && (
            <button type="button" onClick={() => void rpcService?.restartHost()}>
              重新启动
            </button>
          )}
        </div>
      )}

      <div className="toast-stack" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast ${toast.kind}`}>
            <span>{toast.message}</span>
            <button type="button" title="关闭提示" aria-label="关闭提示"
              onClick={() => navigationService?.dismissToast(toast.id)}>×</button>
          </div>
        ))}
      </div>
    </>
  );
}
