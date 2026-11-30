/**
 * Minimal 1:1 RokBot Single-Surface Live Desktop Viewer (`BotComputerStudioPane`).
 *
 * Shows ONLY the clean live VNC screen (`BotVncCanvas`), optional Handoff alert,
 * and Takeover / Hand-Back toggle — zero Docker container ops buttons, zero OSD bar,
 * and zero spec ledger clutter.
 */
import type { ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { AlertTriangle, Check, Hand, Loader2, Maximize2, Play, Settings, Sparkles, X } from "lucide-react";
import { openBotModal, useBotSnapshot } from "../botStore";
import { BotVncCanvas } from "./BotVncCanvas";
import { closeComputerStudio, patchComputerStudioUi } from "./computerStudioStore";
import { useComputerStudio } from "./useComputerStudio";

export function BotComputerStudioPane({
  ctx,
  onClose,
  inModal = false,
}: {
  readonly ctx?: Context;
  readonly onClose?: () => void;
  readonly inModal?: boolean;
}): ReactElement {
  const botSnap = useBotSnapshot();
  const studio = useComputerStudio(ctx);
  const { snapshot: snap, ui } = studio;
  const isRemote = snap.box.source === "execution-node";
  const isRunning = snap.box.state === "running";
  const isHandoffActive = snap.handoff.status === "active";
  const isHandoffRequested = snap.handoff.status === "requested";
  const showLiveVnc = snap.box.desktopReady && snap.box.vncUrl !== null;
  const setup = snap.setup;
  const isSetupRunning = setup?.running === true || ui.busyAction === "box:setupLocal";

  const handleClose = () => {
    if (onClose) {
      onClose();
      return;
    }
    closeComputerStudio();
  };

  const openComputerSettings = () => {
    openBotModal("settings", "server", { returnToCurrent: inModal });
  };

  const posterSrc = snap.latestScreenshotBase64
    ? `data:image/png;base64,${snap.latestScreenshotBase64}`
    : null;

  return (
    <aside
      data-computer-panel=""
      data-testid="bot-computer-studio-pane"
      data-box-source={snap.box.source}
      data-box-state={snap.box.state}
      className={`qj-cs-pane${inModal ? " is-modal" : ""}`}
      aria-label={`${botSnap.profile.displayName} 的电脑`}
    >
      <header className="qj-cs-minimal-header">
        <button
          type="button"
          data-testid="computer-open-settings-btn"
          className="qj-cs-header-icon-btn left"
          title="电脑设置"
          aria-label="电脑设置"
          onClick={openComputerSettings}
        >
          <Settings size={16} strokeWidth={1.8} />
        </button>

        <div className="qj-cs-header-center">
          <span className="qj-cs-header-title">{botSnap.profile.displayName} 的电脑</span>
        </div>

        <button
          type="button"
          data-computer-panel-close=""
          data-testid="computer-close-btn"
          className="qj-cs-header-icon-btn right"
          title="关闭电脑面板"
          aria-label="关闭电脑面板"
          onClick={handleClose}
        >
          <X size={16.5} strokeWidth={1.85} />
        </button>
      </header>

      <div className="qj-cs-body">
        <div className="qj-cs-desktop-scroll">
          {isHandoffRequested && (
            <div className="qj-cs-inline-takeover-card" data-testid="computer-handoff-banner">
              <div className="qj-cs-inline-takeover-copy">
                <AlertTriangle size={14} strokeWidth={2} />
                <span>
                  {snap.handoff.instruction || "需要你手动完成登录、二次验证或人机校验"}
                  {snap.handoff.targetUrlOrApp ? ` (${snap.handoff.targetUrlOrApp})` : ""}
                </span>
              </div>
              <button
                type="button"
                data-testid="computer-handoff-accept-btn"
                className="qj-cs-screen-primary-btn sm"
                onClick={() => void studio.triggerHandoff({ action: "start" })}
              >
                <Hand size={12} />
                <span>立即接管</span>
              </button>
            </div>
          )}

          <div
            className={[
              "qj-rokbot-screen-card",
              isHandoffActive ? "is-active" : "",
              isHandoffRequested ? "is-requested" : "",
            ].filter(Boolean).join(" ")}
            data-testid="computer-desktop-stage"
          >
            {showLiveVnc && snap.box.vncUrl !== null && !ui.expandedDesktop ? (
              <BotVncCanvas
                wsUrl={snap.box.vncUrl}
                viewOnly={!isHandoffActive}
                autoFocus={isHandoffActive}
                posterSrc={posterSrc}
                onRequestExpand={() => patchComputerStudioUi({ expandedDesktop: true })}
                onRefreshUrl={async () => (await studio.refreshSnapshot()).box.vncUrl}
              />
            ) : (
              <div className="qj-rokbot-screen-standby" data-testid="computer-desktop-standby">
                {posterSrc !== null && (
                  <img src={posterSrc} alt="" aria-hidden="true" className="qj-rokbot-screen-poster" />
                )}
                <div className="qj-rokbot-screen-dock-ghost" aria-hidden="true">
                  <span className="dot chrome" />
                  <span className="dot files" />
                  <span className="dot term" />
                </div>
                {!isRemote && isSetupRunning ? (
                  <div className="qj-cs-standby-stack" data-testid="computer-setup-progress">
                    <span className="qj-rokbot-screen-ghost-pill">
                      <Loader2 size={12} className="animate-spin" />
                      <span>
                        {setup?.stepLabel || "正在配置本地虚拟桌面…"}
                        {setup && setup.stepIndex > 0 ? ` (${setup.stepIndex}/${setup.totalSteps})` : ""}
                      </span>
                    </span>
                    {setup?.detail && <span className="qj-cs-standby-hint">{setup.detail}</span>}
                  </div>
                ) : !isRemote && !snap.box.dockerAvailable ? (
                  <div className="qj-cs-standby-stack">
                    {(setup?.stage === "reboot-required" || setup?.error) && (
                      <span className="qj-cs-standby-hint" data-testid="computer-setup-status-msg">
                        {setup.detail ?? setup.error}
                      </span>
                    )}
                    <button
                      type="button"
                      data-testid="computer-setup-local-btn"
                      className="qj-rokbot-screen-setup-btn"
                      onClick={() => void studio.setupLocalBox()}
                    >
                      <Sparkles size={12.5} />
                      <span>一键配置本地虚拟桌面</span>
                    </button>
                    <button
                      type="button"
                      data-testid="computer-goto-settings-btn"
                      className="qj-rokbot-screen-ghost-pill"
                      onClick={openComputerSettings}
                    >
                      <Settings size={12} />
                      <span>电脑与远程节点设置</span>
                    </button>
                  </div>
                ) : !isRemote && snap.box.state === "stopped" ? (
                  <div className="qj-cs-standby-stack">
                    <button
                      type="button"
                      data-testid="computer-start-local-btn"
                      className="qj-rokbot-screen-setup-btn"
                      onClick={() => void studio.runBoxAction("start")}
                    >
                      <Play size={12} />
                      <span>启动本地虚拟桌面</span>
                    </button>
                  </div>
                ) : isRemote && snap.box.state === "error" ? (
                  <button
                    type="button"
                    data-testid="computer-goto-settings-btn"
                    className="qj-rokbot-screen-ghost-pill"
                    onClick={openComputerSettings}
                  >
                    <Settings size={12} />
                    <span>检查远程执行节点</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="qj-rokbot-screen-ghost-pill"
                    onClick={() => void studio.refreshSnapshot()}
                  >
                    <Loader2 size={12} className="animate-spin" />
                    <span>桌面准备中…</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="qj-rokbot-screen-caption">{botSnap.profile.displayName} 的屏幕</div>

          {isRunning && (
            <div className="qj-cs-action-row">
              {isHandoffActive ? (
                <>
                  <button
                    type="button"
                    data-testid="computer-handback-btn"
                    disabled={ui.busyAction === "handoff"}
                    className="qj-cs-action-btn flex-main is-active"
                    onClick={() => void studio.triggerHandoff({ action: "release" })}
                  >
                    <Check size={14} />
                    <span>交还千机</span>
                  </button>
                  {showLiveVnc && (
                    <button
                      type="button"
                      className="qj-cs-action-btn compact"
                      onClick={() => patchComputerStudioUi({ expandedDesktop: true })}
                    >
                      <Maximize2 size={13.5} />
                      <span>全屏桌面</span>
                    </button>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  data-testid="computer-takeover-btn"
                  disabled={ui.busyAction === "handoff"}
                  className="qj-cs-action-btn flex-main is-primary"
                  onClick={() => void studio.triggerHandoff({ action: "start" })}
                >
                  <Hand size={14} />
                  <span>接管控制</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
