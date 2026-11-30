/**
 * 1:1 RokBot Right-Sidebar Live Screen Card (`BotLiveScreenCard`).
 *
 * Renders the passive `viewOnly` rounded `16:10` live desktop preview directly inside
 * the right companion panel with centered `{displayName} 的屏幕` caption underneath.
 * Clicking opens the portal-mounted `<BotDesktopViewerModal>` (unmounting the inline
 * RFB session while expanded so only 1 live WebSocket runs at a time).
 */
import type { ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { AlertTriangle, Hand, Loader2, Play, Sparkles } from "lucide-react";
import { useBotSnapshot } from "../botStore";
import { BotVncCanvas } from "./BotVncCanvas";
import { patchComputerStudioUi } from "./computerStudioStore";
import { useComputerStudio } from "./useComputerStudio";

export function BotLiveScreenCard({
  ctx,
  displayName,
}: {
  readonly ctx?: Context;
  readonly displayName: string;
}): ReactElement {
  const botSnap = useBotSnapshot();
  const studio = useComputerStudio(ctx);
  const { snapshot: snap, ui } = studio;
  const isRemote = snap.box.source === "execution-node" || botSnap.virtualServer.mode === "remote";
  const isHandoffActive = snap.handoff.status === "active";
  const isHandoffRequested = snap.handoff.status === "requested";
  const showLiveVnc = snap.box.desktopReady && snap.box.vncUrl !== null;
  const setup = snap.setup;
  const isSetupRunning = setup?.running === true || ui.busyAction === "box:setupLocal";

  const posterSrc = snap.latestScreenshotBase64
    ? `data:image/png;base64,${snap.latestScreenshotBase64}`
    : null;

  const handleOpenViewer = () => {
    if (isHandoffRequested) {
      void studio.triggerHandoff({ action: "start" });
    }
    patchComputerStudioUi({ expandedDesktop: true });
  };

  return (
    <div className="qj-rokbot-screen-wrap" data-testid="bot-live-screen-card">
      {isHandoffRequested && (
        <button
          type="button"
          className="qj-rokbot-screen-handoff-pill"
          data-testid="bot-screen-handoff-pill"
          onClick={handleOpenViewer}
        >
          <AlertTriangle size={13} strokeWidth={2} />
          <span>{snap.handoff.instruction || "需要你协助操作"}</span>
          <span className="qj-rokbot-screen-handoff-cta">
            <Hand size={11.5} />
            <span>接管</span>
          </span>
        </button>
      )}

      <div
        className={[
          "qj-rokbot-screen-card",
          isHandoffRequested ? "is-requested" : "",
          isHandoffActive ? "is-active" : "",
        ].filter(Boolean).join(" ")}
      >
        {showLiveVnc && snap.box.vncUrl !== null && !ui.expandedDesktop ? (
          <BotVncCanvas
            wsUrl={snap.box.vncUrl}
            viewOnly
            posterSrc={posterSrc}
            onRequestExpand={handleOpenViewer}
            onRefreshUrl={async () => (await studio.refreshSnapshot()).box.vncUrl}
          />
        ) : (
          <div className="qj-rokbot-screen-standby" data-testid="bot-live-screen-standby">
            {posterSrc !== null && (
              <img src={posterSrc} alt="" aria-hidden="true" className="qj-rokbot-screen-poster" />
            )}
            <div className="qj-rokbot-screen-dock-ghost" aria-hidden="true">
              <span className="dot chrome" />
              <span className="dot files" />
              <span className="dot term" />
            </div>
            {ui.expandedDesktop ? (
              <span className="qj-rokbot-screen-ghost-pill">正在大窗查看…</span>
            ) : !isRemote && isSetupRunning ? (
              <span className="qj-rokbot-screen-ghost-pill" data-testid="live-card-setup-progress">
                <Loader2 size={11.5} className="animate-spin" />
                <span>
                  {setup?.stepLabel || "正在配置虚拟桌面…"}
                  {setup && setup.stepIndex > 0 ? ` (${setup.stepIndex}/${setup.totalSteps})` : ""}
                </span>
              </span>
            ) : !isRemote && !snap.box.dockerAvailable ? (
              <button
                type="button"
                data-testid="live-card-setup-desktop-btn"
                className="qj-rokbot-screen-setup-btn"
                onClick={(event) => {
                  event.stopPropagation();
                  void studio.setupLocalBox();
                }}
              >
                <Sparkles size={11.5} />
                <span>一键配置虚拟桌面</span>
              </button>
            ) : !isRemote && snap.box.state === "stopped" ? (
              <button
                type="button"
                data-testid="live-card-start-desktop-btn"
                className="qj-rokbot-screen-setup-btn"
                onClick={(event) => {
                  event.stopPropagation();
                  void studio.runBoxAction("start");
                }}
              >
                <Play size={11.5} />
                <span>启动虚拟桌面</span>
              </button>
            ) : isRemote && (snap.box.state === "error" || !snap.executionNode.enabled) ? (
              <span className="qj-rokbot-screen-ghost-pill">远程节点未连接</span>
            ) : (
              <span className="qj-rokbot-screen-ghost-pill">
                <Loader2 size={11.5} className="animate-spin" />
                <span>桌面准备中…</span>
              </span>
            )}
          </div>
        )}
        <button
          type="button"
          className="qj-rokbot-screen-click-mask"
          data-testid="bot-live-screen-expand-trigger"
          aria-label={`打开并操作 ${displayName} 的屏幕`}
          title="点击打开完整交互桌面"
          onClick={ui.expandedDesktop ? () => patchComputerStudioUi({ expandedDesktop: false }) : handleOpenViewer}
        />
      </div>

      <div className="qj-rokbot-screen-caption">{displayName} 的屏幕</div>
    </div>
  );
}
