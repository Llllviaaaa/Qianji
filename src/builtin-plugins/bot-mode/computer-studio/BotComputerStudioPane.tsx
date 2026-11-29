/**
 * Single-surface RokBot-aligned Virtual Computer View (`BotComputerStudioPane`).
 *
 * Displays ONE live VNC desktop stream (`BotVncCanvas`) for Bot's dedicated
 * Linux desktop (`local-docker` or `execution-node`), with zero redundant tabs:
 * - Compact single-row header: Settings | Title + Live Status | Close
 * - Optional Handoff callout banner when Bot pauses for login / 2FA / CAPTCHA
 * - Calibrated 16:10 display housing (`viewOnly` while Bot operates; interactive during Takeover)
 * - Clean action row (`接管控制` / `交还千机` / container lifecycle) & 3-row hairline spec ledger
 */
import type { ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import {
  AlertTriangle,
  Check,
  Hand,
  Loader2,
  Maximize2,
  Play,
  RotateCw,
  Server,
  Settings,
  Square,
  X,
} from "lucide-react";
import type { LocalToolPermission } from "@qianji/protocol";
import { openBotModal } from "../botStore";
import { BotVncCanvas } from "./BotVncCanvas";
import { closeComputerStudio, patchComputerStudioUi } from "./computerStudioStore";
import { useComputerStudio } from "./useComputerStudio";

const PERMISSION_LABELS: Readonly<Record<LocalToolPermission, string>> = {
  ask: "每次询问",
  always: "始终允许",
  never: "禁止访问",
};

export function BotComputerStudioPane({
  ctx,
  onClose,
  inModal = false,
}: {
  readonly ctx?: Context;
  readonly onClose?: () => void;
  readonly inModal?: boolean;
}): ReactElement {
  const studio = useComputerStudio(ctx);
  const { snapshot: snap, ui } = studio;
  const isRemote = snap.box.source === "execution-node";
  const isRunning = snap.box.state === "running";
  const isHandoffActive = snap.handoff.status === "active";
  const isHandoffRequested = snap.handoff.status === "requested";
  const showLiveVnc = snap.box.desktopReady && snap.box.vncUrl !== null;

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

  const statusTone = isHandoffRequested ? "warn" : isRunning ? "live" : "idle";
  const statusText = isHandoffActive
    ? "正在接管"
    : isHandoffRequested
      ? "等待接管"
      : isRunning
        ? (isRemote ? "远程节点 · 运行中" : "本地桌面 · 运行中")
        : snap.box.state === "error"
          ? "连接异常"
          : "待命";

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
      aria-label="千机的电脑面板"
    >
      <header className="qj-cs-minimal-header">
        <button
          type="button"
          data-testid="computer-open-settings-btn"
          className="qj-cs-header-icon-btn left"
          title="电脑环境与权限设置"
          aria-label="电脑环境与权限设置"
          onClick={openComputerSettings}
        >
          <Settings size={16} strokeWidth={1.8} />
        </button>

        <div className="qj-cs-header-center">
          <span className="qj-cs-header-title">千机的电脑</span>
          <span className="qj-cs-header-status" data-tone={statusTone}>
            <span className="qj-cs-status-dot" data-tone={statusTone} aria-hidden="true" />
            <span>{statusText}</span>
          </span>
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
              "qj-cs-display-housing",
              isHandoffActive ? "is-in-control" : "",
              isHandoffRequested ? "is-requested" : "",
            ].filter(Boolean).join(" ")}
          >
            <div className="qj-cs-screen-card" data-testid="computer-desktop-stage">
              {showLiveVnc && snap.box.vncUrl !== null ? (
                <BotVncCanvas
                  wsUrl={snap.box.vncUrl}
                  isTakeoverActive={isHandoffActive}
                  posterSrc={posterSrc}
                  expanded={ui.expandedDesktop}
                  onExpandedChange={(expanded) => patchComputerStudioUi({ expandedDesktop: expanded })}
                  onTakeControl={() => void studio.triggerHandoff({ action: "start" })}
                  onHandBack={() => void studio.triggerHandoff({ action: "release" })}
                  handingBack={ui.busyAction === "handoff"}
                />
              ) : (
                <div className="qj-cs-standby-stage" data-testid="computer-desktop-standby">
                  {isRemote ? (
                    <div className="qj-cs-remote-monogram" aria-hidden="true">
                      <Server size={18} strokeWidth={1.7} />
                    </div>
                  ) : (
                    <div className={`qj-cs-standby-schematic${isRunning ? " is-ready" : ""}`} aria-hidden="true">
                      <span className="qj-cs-schematic-bar" />
                      <span className="qj-cs-schematic-win main" />
                      <span className="qj-cs-schematic-win side" />
                      <span className="qj-cs-schematic-dock" />
                    </div>
                  )}

                  <div className="qj-cs-standby-copy">
                    <div className="qj-cs-screen-empty-title">
                      {isRemote
                        ? "远程执行节点未连接"
                        : snap.box.dockerAvailable
                          ? "本地 Docker 桌面尚未启动"
                          : "未检测到本地 Docker 环境"}
                    </div>
                    <p className="qj-cs-screen-empty-desc">
                      {snap.box.error
                        ? snap.box.error
                        : isRemote
                          ? "请在电脑设置中检查执行节点地址与访问密钥，并测试连接。"
                          : snap.box.dockerAvailable
                            ? "启动隔离 Linux 桌面容器后，即可在此实时观看并接管千机的操作画面。"
                            : "安装并启动 Docker Desktop 后可一键运行本地虚拟电脑，也可连接自有远程执行节点。"}
                    </p>
                  </div>

                  {!isRemote && snap.box.dockerAvailable ? (
                    <button
                      type="button"
                      data-testid="computer-start-box-btn"
                      disabled={ui.busyAction !== null}
                      className="qj-cs-screen-primary-btn"
                      onClick={() => void studio.runBoxAction("start")}
                    >
                      {ui.busyAction === "box:start" ? <Loader2 size={13} className="animate-spin" /> : <Play size={12.5} />}
                      <span>启动桌面容器</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="computer-goto-settings-btn"
                      className="qj-cs-screen-secondary-btn"
                      onClick={openComputerSettings}
                    >
                      <Settings size={12.5} />
                      <span>{isRemote ? "前往设置连接节点" : "配置远程执行节点"}</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="qj-cs-display-osd">
              <span className="qj-cs-osd-endpoint" title={snap.box.containerName}>
                {isRemote ? (snap.executionNode.name || snap.box.containerName) : snap.box.containerName}
              </span>
              <span className="qj-cs-osd-meta">
                {showLiveVnc ? (isHandoffActive ? "正在控制" : "只读观察") : "未启动"}
              </span>
            </div>
          </div>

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
                <>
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
                  {!isRemote && (
                    <>
                      <button
                        type="button"
                        className="qj-cs-action-btn compact"
                        title="重启虚拟电脑"
                        disabled={ui.busyAction !== null}
                        onClick={() => void studio.runBoxAction("restart")}
                      >
                        <RotateCw size={13.5} />
                      </button>
                      <button
                        type="button"
                        className="qj-cs-action-btn compact"
                        title="停止虚拟电脑"
                        disabled={ui.busyAction !== null}
                        onClick={() => void studio.runBoxAction("stop")}
                      >
                        <Square size={12.5} />
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
          )}

          <dl className="qj-cs-spec-ledger">
            <div className="qj-cs-spec-row">
              <dt className="qj-cs-spec-key">运行环境</dt>
              <dd className="qj-cs-spec-val">
                {isRemote ? `远程执行节点 · ${snap.executionNode.name}` : `本地 Docker 容器 (${snap.box.image})`}
              </dd>
            </div>
            <div className="qj-cs-spec-row">
              <dt className="qj-cs-spec-key">工作区</dt>
              <dd className="qj-cs-spec-val mono">/workspace</dd>
            </div>
            <div className="qj-cs-spec-row">
              <dt className="qj-cs-spec-key">这台电脑权限</dt>
              <dd className="qj-cs-spec-val">
                <button type="button" className="qj-cs-spec-link" onClick={openComputerSettings}>
                  <span>{PERMISSION_LABELS[snap.localComputer.permission]}</span>
                </button>
              </dd>
            </div>
          </dl>
        </div>
      </div>
    </aside>
  );
}
