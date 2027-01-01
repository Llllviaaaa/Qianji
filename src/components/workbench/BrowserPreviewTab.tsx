import { createPortal } from "react-dom";
import { normalizePreviewUrl, sanitizePreviewUrl } from "@qianji/protocol";
import { useEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { usePluginConfig } from "@qianji/client";
import { SlotHost, type SlotPropsOf } from "@qianji/client-slots";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Globe,
  Maximize2,
  MessageSquarePlus,
  Monitor,
  MoreHorizontal,
  RotateCw,
  Send,
  ShieldAlert,
  Smartphone,
  X,
} from "lucide-react";
import { useSyncOnChange } from "../../hooks/useSyncOnChange";
import { usePreviewOptions } from "./usePreviewOptions";
import { usePaneValue } from "./usePaneValue";
import { agent } from "../../lib/agent";
import { useAppStore } from "../../store";
import { dispatchWorkbenchPrompt } from "../../store/workbenchLayoutStore";
import { resolveWorkspacePreviewUrl, useWorkbenchStore } from "../../store/workbenchStore";
import { checkPreviewServer } from "./previewServer";

function looksLikeWorkspaceHtmlPath(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed)) return false;
  if (/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(trimmed)) return false;
  if (trimmed.startsWith("./") || trimmed.startsWith("../")) return true;
  return /\.(?:html?|svg)(?:[?#].*)?$/i.test(trimmed);
}

type PreviewViewportMode = "responsive" | "mobile" | "desktop";

const FEEDBACK_QUICK_CHIPS = ["样式错位", "点击无响应", "白屏/报错"] as const;

export interface BrowserPreviewTabProps {
  cwd?: string;
  paneControls?: ReactNode;
  onHeaderPointerDown?: (event: ReactPointerEvent<HTMLElement>) => void;
}

export function BrowserPreviewTab({
  cwd = "",
  paneControls,
  onHeaderPointerDown,
}: BrowserPreviewTabProps) {
  const { defaultPreviewUrl, openTarget, rememberPage, previewWidth, refreshOnSave } = usePluginConfig("web-preview", {
    defaultPreviewUrl: "", openTarget: "panel", rememberPage: true, previewWidth: "responsive", refreshOnSave: false,
  });
  const favorite = typeof defaultPreviewUrl === "string" ? sanitizePreviewUrl(defaultPreviewUrl) : null;
  const previewUrl = useWorkbenchStore((state) => state.previewUrl);
  const setPreviewUrl = useWorkbenchStore((state) => state.setPreviewUrl);
  const agentBrowser = useAppStore((state) => state.agentBrowser);
  const sessionId = useAppStore((state) => state.sessionId ?? state.runtimeId);
  const sessionKey = JSON.stringify([cwd, sessionId]);

  const [draftUrl, setDraftUrl] = usePaneValue("preview:input", previewUrl);
  const [urlHistory, setUrlHistory] = usePaneValue<string[]>("preview:history", previewUrl.trim() ? [previewUrl.trim()] : []);
  const [historyIdx, setHistoryIdx] = usePaneValue("preview:index", previewUrl.trim() ? 0 : -1);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [captureAnchor, setCaptureAnchor] = useState<HTMLDivElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [viewportOverride, setViewportMode] = usePaneValue<PreviewViewportMode | null>("preview:width:" + previewWidth, null);
  const viewportMode: PreviewViewportMode = viewportOverride ??
    (previewWidth === "desktop" || previewWidth === "mobile" ? previewWidth : "responsive");
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackText, setFeedbackText] = usePaneValue("preview:feedback", "");
  const [sendingFeedback, setSendingFeedback] = useState(false);
  const [detectingServer, setDetectingServer] = useState(false);
  const detection = useRef<AbortController | null>(null);
  useEffect(() => () => detection.current?.abort(), [cwd, previewUrl, draftUrl]);

  const [previousUrl, setPreviousUrl] = usePaneValue("preview:previousUrl", previewUrl);
  useSyncOnChange([previewUrl], () => {
    if (previousUrl === previewUrl) return;
    setPreviousUrl(previewUrl);
    setDraftUrl(previewUrl);
    const trimmed = previewUrl.trim();
    if (trimmed !== "" && urlHistory[historyIdx] !== trimmed) {
      const sliced = urlHistory.slice(0, Math.max(0, historyIdx + 1));
      const next = [...sliced, trimmed];
      setUrlHistory(next);
      setHistoryIdx(next.length - 1);
    }
  });

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(".pid-wb-menu-anchor")) return;
      setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const rawCandidate = previewUrl.trim() || (agentBrowser?.url?.trim() ?? "");
  const activeUrl = sanitizePreviewUrl(rawCandidate) ?? "";
  const isBlockedCandidate = previewUrl.trim() !== "" && sanitizePreviewUrl(previewUrl) === null;
  const safeAgentBrowserUrl = agentBrowser?.url ? sanitizePreviewUrl(agentBrowser.url) : null;
  const canGoBack = historyIdx > 0;
  const canGoForward = historyIdx >= 0 && historyIdx < urlHistory.length - 1;

  const scope = useWorkbenchStore(state => state.sessionScope);
  const navigateUrl = (nextUrl: string) => {
    if (scope !== useWorkbenchStore.getState().sessionScope) return;
    setDraftUrl(nextUrl);
    setPreviewUrl(nextUrl);
  };

  usePreviewOptions(cwd, activeUrl, refreshOnSave, rememberPage, setReloadNonce, () => {
    setUrlHistory([]);
    setHistoryIdx(-1);
    setPreviousUrl("");
    setDraftUrl("");
  });

  const openAddress = (next: string) => {
    if (scope !== useWorkbenchStore.getState().sessionScope) return;
    const safe = sanitizePreviewUrl(next);
    if (openTarget === "browser" && safe && /^https?:\/\//i.test(safe)) {
      void openUrl(safe).catch(() => useAppStore.getState().showToast("无法在浏览器中打开，请检查网址。", "error"));
      return;
    }
    navigateUrl(next);
  };

  const handleStepHistory = (delta: -1 | 1) => {
    const nextIdx = historyIdx + delta;
    const target = urlHistory[nextIdx];
    if (!target) return;
    setHistoryIdx(nextIdx);
    setDraftUrl(target);
    setPreviewUrl(target);
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const raw = draftUrl.trim();
    if (!raw) {
      setPreviewUrl("");
      return;
    }
    if (cwd && looksLikeWorkspaceHtmlPath(raw)) {
      const cleanPath = raw.replace(/^(?:\.\/)+/, "").replace(/[?#].*$/, "");
      void resolveWorkspacePreviewUrl(cwd, cleanPath).then((resolved) => {
        navigateUrl(resolved ?? normalizePreviewUrl(raw));
      });
      return;
    }
    openAddress(normalizePreviewUrl(raw));
  };

  const handleDetectDevServer = async () => {
    if (detectingServer) return;
    setMenuOpen(false);
    setDetectingServer(true);
    const check = new AbortController();
    detection.current = check;
    try {
      const { url, state } = await checkPreviewServer(
        async (path) => cwd ? (await agent.readWorkspaceFile(cwd, path)).text ?? "" : "",
        check.signal,
      );
      if (check.signal.aborted) return;
      const { showToast } = useAppStore.getState();
      if (state === "responded") {
        showToast(`本地服务已响应，正在预览 ${url}`, "info");
        navigateUrl(url);
      } else if (state === "blocked") {
        showToast(`推测地址 ${url} 与千机页面同源，请手动输入其他预览地址`, "warning");
      } else {
        if (!draftUrl.trim()) setDraftUrl(url);
        showToast(`无法确认推测地址 ${url}。服务可能未启动或限制跨域检测，可手动输入地址预览`, "warning");
      }
    } catch {
      if (!check.signal.aborted) useAppStore.getState().showToast("检测失败，请手动输入地址", "warning");
    } finally {
      detection.current = null;
      setDetectingServer(false);
    }
  };

  const buildFeedbackPrompt = () => {
    const urlPart = activeUrl || draftUrl.trim();
    const viewportLabel = viewportMode === "mobile" ? "移动端 390px" : viewportMode === "desktop" ? "桌面端 1280px" : "自适应";
    return [
      urlPart
        ? `关于预览页面（${urlPart} · 视口 ${viewportLabel}）的视觉/交互反馈：`
        : `关于预览页面（视口 ${viewportLabel}）的视觉/交互反馈：`,
      feedbackText.trim(),
    ].join("\n\n");
  };

  const handleSendFeedback = async (prefillOnly = false) => {
    if (!feedbackText.trim() || sendingFeedback) return;
    const prompt = buildFeedbackPrompt();
    if (prefillOnly) {
      await dispatchWorkbenchPrompt(prompt, { prefillOnly: true });
      return;
    }
    setSendingFeedback(true);
    try {
      const sent = await dispatchWorkbenchPrompt(prompt);
      if (sent) {
        setFeedbackText("");
        setFeedbackOpen(false);
      }
    } finally {
      setSendingFeedback(false);
    }
  };

  return (
    <div className="pid-wb-pane pid-wb-browser-pane">
      <form
        className="pid-wb-pane-header pid-wb-browser-header"
        onPointerDown={onHeaderPointerDown}
        onSubmit={handleSubmit}
      >
        <div className="pid-wb-pane-actions qj-browser-history">
          <button
            type="button"
            className="pid-wb-icon-btn"
            disabled={!canGoBack}
            title="后退" aria-label="后退"
            onClick={() => handleStepHistory(-1)}
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            className="pid-wb-icon-btn"
            hidden={!canGoForward}
            disabled={!canGoForward}
            title="前进" aria-label="前进"
            onClick={() => handleStepHistory(1)}
          >
            <ChevronRight size={14} />
          </button>
          <button
            type="button"
            className="pid-wb-icon-btn"
            disabled={!activeUrl}
            title="重新加载预览" aria-label="重新加载预览"
            onClick={() => setReloadNonce((value) => value + 1)}
          >
            <RotateCw size={13} />
          </button>
        </div>
        <div className="pid-wb-browser-urlbar">
          <Globe size={14} className="pid-wb-search-icon" />
          <input
            type="text"
            className="pid-wb-search-input"
            aria-label="浏览器预览地址"
            placeholder={favorite ? `输入网址（如 ${favorite.replace(/^http:\/\//, "")}）` : "输入网址"}
            value={draftUrl}
            onChange={(event) => setDraftUrl(event.target.value)}
          />
          <div className="pid-wb-menu-anchor">
            <button
              type="button"
              className={`pid-wb-icon-btn${menuOpen ? " active" : ""}`}
              title="预览视口与反馈选项"
              aria-label="预览更多选项"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <MoreHorizontal size={14} />
            </button>
            <div className="pid-wb-pane-popover" hidden={!menuOpen} role="menu" aria-label="预览选项">
              <div className="pid-wb-popover-label">视口尺寸</div>
              <button
                type="button"
                role="menuitemradio"
                aria-checked={viewportMode === "responsive"}
                className={viewportMode === "responsive" ? "active" : undefined}
                onClick={() => { setViewportMode("responsive"); setMenuOpen(false); }}
              >
                <Maximize2 size={12} />
                <span>自适应</span>
              </button>
              <button
                type="button"
                role="menuitemradio"
                aria-checked={viewportMode === "mobile"}
                className={viewportMode === "mobile" ? "active" : undefined}
                onClick={() => { setViewportMode("mobile"); setMenuOpen(false); }}
              >
                <Smartphone size={12} />
                <span>移动 (390px)</span>
              </button>
              <button
                type="button"
                role="menuitemradio"
                aria-checked={viewportMode === "desktop"}
                className={viewportMode === "desktop" ? "active" : undefined}
                onClick={() => { setViewportMode("desktop"); setMenuOpen(false); }}
              >
                <Monitor size={12} />
                <span>桌面 (1280px)</span>
              </button>
              <div className="pid-wb-popover-sep" />
              <div className="qj-preview-capture" ref={setCaptureAnchor} />
              <button
                type="button"
                role="menuitem"
                onClick={() => { setFeedbackOpen((open) => !open); setMenuOpen(false); }}
              >
                <MessageSquarePlus size={12} />
                <span>{feedbackOpen ? "隐藏反馈栏" : "反馈预览问题"}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleDetectDevServer()}
              >
                <Globe size={12} />
                <span>检测开发服务器</span>
              </button>
            </div>
          </div>
        </div>
        <div className="pid-wb-pane-actions qj-browser-actions">
          <button type="button" className="pid-wb-icon-btn qj-preview-mobile" aria-pressed={viewportMode === "mobile"}
            title={viewportMode === "mobile" ? "恢复自适应宽度" : "手机宽度 (390px)"}
            aria-label={viewportMode === "mobile" ? "恢复自适应宽度" : "手机宽度"}
            onClick={() => setViewportMode(viewportMode === "mobile" ? "responsive" : "mobile")}>
            {viewportMode === "mobile" ? <Maximize2 size={14} /> : <Smartphone size={15} />}
          </button>
          <button
            type="button"
            className="pid-wb-icon-btn"
            disabled={!activeUrl}
            title="在外部浏览器中打开" aria-label="在外部浏览器中打开"
            onClick={() => {
              if (activeUrl) void openUrl(activeUrl);
            }}
          >
            <ExternalLink size={13} />
          </button>
          {paneControls}
        </div>
      </form>

      {feedbackOpen && (
        <div className="pid-wb-preview-feedback" role="region" aria-label="预览问题反馈">
          <div className="pid-wb-preview-feedback-chips">
            {FEEDBACK_QUICK_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                className="pid-wb-pill"
                onClick={() => setFeedbackText((prev) => (prev.trim() ? `${prev.trim()}，${chip}` : chip))}
              >
                {chip}
              </button>
            ))}
            <button
              type="button"
              className="pid-wb-icon-btn"
              style={{ marginLeft: "auto" }}
              title="关闭反馈栏"
              onClick={() => setFeedbackOpen(false)}
            >
              <X size={12} />
            </button>
          </div>
          <div className="pid-wb-preview-feedback-row">
            <input
              type="text"
              className="pid-wb-preview-feedback-input"
              placeholder="描述你在预览中看到的问题或修改建议…"
              value={feedbackText}
              onChange={(event) => setFeedbackText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void handleSendFeedback(false);
                }
              }}
            />
            <button
              type="button"
              className="pid-wb-btn small"
              disabled={!feedbackText.trim()}
              onClick={() => void handleSendFeedback(true)}
            >
              填入输入框
            </button>
            <button
              type="button"
              className="pid-wb-btn small primary"
              disabled={!feedbackText.trim() || sendingFeedback}
              onClick={() => void handleSendFeedback(false)}
            >
              <Send size={11} />
              <span>{sendingFeedback ? "发送中…" : "发给 Agent"}</span>
            </button>
          </div>
        </div>
      )}

      <SlotHost
        key={sessionKey} slotKey="webPreview.review" kind="single" scope="root"
        props={{
          sessionKey, snapshot: agentBrowser ?? null, activeUrl, viewport: viewportMode, onLoadUrl: navigateUrl,
          renderCaptureAction: request => captureAnchor && createPortal(
            <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); request(); }}>
              <Monitor size={13} />请 Agent 截图
            </button>, captureAnchor,
          ),
        } satisfies SlotPropsOf<"webPreview.review">}
        fallback={agentBrowser?.screenshot && /^image\/(png|jpeg|webp)$/i.test(agentBrowser.screenshot.mimeType) && (
        <div className="pid-wb-browser-snapshot">
          <div className="pid-wb-section-header">
            <span>Agent 浏览器最新快照：{agentBrowser.title}</span>
            {safeAgentBrowserUrl && (
              <button type="button" className="pid-wb-btn small" onClick={() => navigateUrl(safeAgentBrowserUrl)}>载入此地址</button>
            )}
          </div>
          <img
            className="pid-wb-browser-shot-img"
            src={`data:${agentBrowser.screenshot.mimeType};base64,${agentBrowser.screenshot.data}`}
            alt={agentBrowser.title}
          />
        </div>
        )}
      />

      <div className={`pid-wb-preview-stage is-${viewportMode}`}>
        {isBlockedCandidate ? (
          <div className="pid-wb-empty error">
            <ShieldAlert size={22} className="pid-wb-empty-icon" />
            <p>已拦截不安全的预览地址：仅允许独立的 http:// 或 https:// 页面（禁止伪协议、内部 IPC 域名或宿主同源地址）。</p>
          </div>
        ) : activeUrl ? (
          <div className={`pid-wb-preview-frame-wrap is-${viewportMode}`}>
            <iframe
              key={`${activeUrl}:${reloadNonce}`}
              className="pid-wb-iframe"
              src={activeUrl}
              title="Web 预览"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
            />
          </div>
        ) : (
          <div className="pid-wb-empty pid-wb-claude-empty">
            <div className="pid-wb-empty-halo">
              <Globe size={20} strokeWidth={1.5} />
            </div>
            <strong>与 Agent 协同浏览</strong>
            <p>在上方输入网址，或打开本地项目。</p>
            {favorite && (
              <button type="button" className="pid-wb-inline-strong-btn"
                title={favorite} onClick={() => openAddress(favorite)}>
                打开常用地址
              </button>
            )}
            <div className="pid-wb-empty-hint-row">
              <span className="qj-dev-caption">本地预览</span>
              <button
                type="button"
                className="pid-wb-inline-strong-btn"
                disabled={detectingServer}
                onClick={() => void handleDetectDevServer()}
              >
                {detectingServer ? "正在检测…" : "检测开发服务器"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
