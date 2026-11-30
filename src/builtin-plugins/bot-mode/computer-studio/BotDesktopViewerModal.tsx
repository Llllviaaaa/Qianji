// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./novnc.d.ts" />
/**
 * Portal-Mounted Interactive Desktop Viewer (`BotDesktopViewerModal`).
 *
 * Portals directly to `document.body` below the 34px window titlebar (`top: 34px`,
 * `z-index: 420`) so no ancestor CSS `transform`, `overflow: hidden`, or Tauri drag
 * titlebar can ever trap or occlude exit controls. Opens directly interactive
 * (`viewOnly={false}`) with 3 guaranteed exit paths: top-right `✕ 关闭 / 退出全屏`,
 * backdrop click, and capture-phase `Escape` key even while the VNC `<canvas>` has focus.
 */
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import type { Context } from "@deepseek-ai/cordis";
import { Check, Loader2, Maximize2, Minimize2, Play, Send, Settings, Sparkles, X } from "lucide-react";
import type RFB from "@novnc/novnc";
import { openBotModal, useBotSnapshot } from "../botStore";
import { BotVncCanvas } from "./BotVncCanvas";
import { patchComputerStudioUi } from "./computerStudioStore";
import { useComputerStudio } from "./useComputerStudio";
import { typeOnDesktop } from "./vncConnection";

export function BotDesktopViewerModal({ ctx }: { readonly ctx?: Context }): ReactElement {
  const botSnap = useBotSnapshot();
  const studio = useComputerStudio(ctx);
  const { snapshot: snap, ui } = studio;
  const displayName = botSnap.profile.displayName || "千机";

  const [maximized, setMaximized] = useState(false);
  const [textDraft, setTextDraft] = useState("");
  const [vncConn, setVncConn] = useState<"connecting" | "connected" | "disconnected">("connecting");
  const rfbRef = useRef<RFB | null>(null);

  const isRemote = snap.box.source === "execution-node" || botSnap.virtualServer.mode === "remote";
  const showLiveVnc = snap.box.desktopReady && snap.box.vncUrl !== null;
  const isHandoffPending = snap.handoff.status === "requested" || snap.handoff.status === "active";
  const setup = snap.setup;
  const isSetupRunning = setup?.running === true || ui.busyAction === "box:setupLocal";
  const posterSrc = snap.latestScreenshotBase64
    ? `data:image/png;base64,${snap.latestScreenshotBase64}`
    : null;

  const handleClose = useCallback(() => {
    patchComputerStudioUi({ expandedDesktop: false });
  }, []);

  const handleOpenSettings = () => {
    patchComputerStudioUi({ expandedDesktop: false });
    openBotModal("settings", "server");
  };

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (event.target instanceof HTMLInputElement && event.target.value !== "") {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      handleClose();
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [handleClose]);

  const modalContent = (
    <div
      className={`qj-rokbot-viewer-backdrop${maximized ? " is-maximized" : ""}`}
      data-testid="computer-desktop-viewer-backdrop"
      data-maximized={maximized ? "true" : "false"}
      onClick={handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${displayName} 的电脑`}
        data-testid="computer-desktop-viewer"
        className={`qj-rokbot-viewer-shell${maximized ? " is-maximized" : ""}`}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="qj-rokbot-viewer-header" data-testid="computer-vnc-expanded-header">
          <div className="qj-rokbot-viewer-brand">
            <span className="qj-cs-live-dot" aria-hidden="true" />
            <span className="qj-rokbot-viewer-title">{displayName} 的电脑</span>
            <span className="qj-cs-vnc-status-pill">
              {snap.handoff.status === "active" ? "正在控制" : showLiveVnc ? "实时交互" : "准备中"}
            </span>
            <span className="qj-rokbot-viewer-hint">鼠标键盘直连 · 按 Esc 退出</span>
          </div>

          <div className="qj-rokbot-viewer-controls">
            {showLiveVnc && (
              <form
                className="qj-cs-vnc-type-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (rfbRef.current === null || vncConn !== "connected" || textDraft === "") return;
                  rfbRef.current.viewOnly = false;
                  typeOnDesktop(rfbRef.current, textDraft);
                  setTextDraft("");
                }}
              >
                <input
                  type="text"
                  value={textDraft}
                  onChange={(event) => setTextDraft(event.target.value)}
                  maxLength={4096}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="发送文本到桌面…"
                  aria-label="发送文本到桌面"
                  className="qj-cs-vnc-type-input"
                />
                <button
                  type="submit"
                  disabled={vncConn !== "connected" || textDraft === ""}
                  title="发送文本"
                  aria-label="发送文本"
                  className="qj-cs-vnc-bar-btn"
                >
                  <Send size={13} />
                </button>
              </form>
            )}

            {isHandoffPending && (
              <button
                type="button"
                data-testid="computer-vnc-handback-btn"
                disabled={ui.busyAction === "handoff"}
                className="qj-cs-vnc-bar-btn primary"
                onClick={() => void studio.triggerHandoff({ action: "release" })}
              >
                {ui.busyAction === "handoff" ? <Loader2 size={13.5} className="animate-spin" /> : <Check size={13.5} />}
                <span>交还千机</span>
              </button>
            )}

            <button
              type="button"
              data-testid="computer-vnc-settings-btn"
              className="qj-cs-vnc-bar-btn"
              title="电脑设置"
              aria-label="电脑设置"
              onClick={handleOpenSettings}
            >
              <Settings size={13.5} />
            </button>

            <button
              type="button"
              data-testid="computer-vnc-maximize-btn"
              className="qj-cs-vnc-bar-btn"
              title={maximized ? "还原窗口" : "铺满窗口"}
              aria-label={maximized ? "还原窗口" : "铺满窗口"}
              onClick={() => setMaximized((prev) => !prev)}
            >
              {maximized ? <Minimize2 size={13.5} /> : <Maximize2 size={13.5} />}
              <span>{maximized ? "还原窗口" : "铺满"}</span>
            </button>

            <button
              type="button"
              data-testid="computer-vnc-exit-fullscreen-btn"
              className="qj-rokbot-viewer-close-btn"
              title="退出桌面视图 (Esc)"
              aria-label="退出桌面视图"
              onClick={handleClose}
            >
              <X size={14} strokeWidth={2.1} />
              <span>{maximized ? "退出全屏" : "关闭"}</span>
            </button>
          </div>
        </header>

        <div className="qj-rokbot-viewer-stage">
          {showLiveVnc && snap.box.vncUrl !== null ? (
            <BotVncCanvas
              wsUrl={snap.box.vncUrl}
              viewOnly={false}
              autoFocus
              posterSrc={posterSrc}
              onRefreshUrl={async () => (await studio.refreshSnapshot()).box.vncUrl}
              onRfbReady={(client) => {
                rfbRef.current = client;
              }}
              onConnectionChange={setVncConn}
            />
          ) : (
            <div className="qj-rokbot-viewer-standby" data-testid="computer-viewer-standby">
              {!isRemote && isSetupRunning ? (
                <>
                  <Loader2 size={20} className="animate-spin" />
                  <div>
                    {setup?.stepLabel || "正在一键配置本地虚拟桌面…"}
                    {setup && setup.stepIndex > 0 ? ` (${setup.stepIndex}/${setup.totalSteps})` : ""}
                  </div>
                  {setup?.detail && <div className="qj-cs-standby-hint">{setup.detail}</div>}
                </>
              ) : !isRemote && !snap.box.dockerAvailable ? (
                <>
                  <div>
                    {setup?.stage === "reboot-required"
                      ? (setup.detail ?? "请重启电脑完成虚拟化组件启用")
                      : setup?.error
                        ? setup.error
                        : "未检测到运行中的本地虚拟桌面环境"}
                  </div>
                  <div className="qj-cs-standby-actions">
                    <button
                      type="button"
                      data-testid="viewer-setup-local-btn"
                      className="qj-cs-vnc-bar-btn primary"
                      onClick={() => void studio.setupLocalBox()}
                    >
                      <Sparkles size={13.5} />
                      <span>一键配置本地虚拟桌面</span>
                    </button>
                    <button type="button" className="qj-cs-vnc-bar-btn" onClick={handleOpenSettings}>
                      <Settings size={13.5} />
                      <span>电脑设置</span>
                    </button>
                  </div>
                </>
              ) : !isRemote && snap.box.state === "stopped" ? (
                <>
                  <div>本地虚拟桌面当前处于待命状态</div>
                  <button
                    type="button"
                    data-testid="viewer-start-local-btn"
                    className="qj-cs-vnc-bar-btn primary"
                    onClick={() => void studio.runBoxAction("start")}
                  >
                    <Play size={13.5} />
                    <span>启动本地虚拟桌面</span>
                  </button>
                </>
              ) : isRemote && (snap.box.state === "error" || !snap.executionNode.enabled) ? (
                <>
                  <div>{snap.box.error || "远程执行节点未连接"}</div>
                  <button type="button" className="qj-cs-vnc-bar-btn primary" onClick={handleOpenSettings}>
                    <Settings size={13.5} />
                    <span>检查远程执行节点</span>
                  </button>
                </>
              ) : (
                <>
                  <Loader2 size={20} className="animate-spin" />
                  <div>正在准备 {displayName} 的桌面环境…</div>
                  <button type="button" className="qj-cs-vnc-bar-btn" onClick={() => void studio.refreshSnapshot()}>
                    <span>刷新状态</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
}
