/**
 * Unified In-Bot File & Rich-Media Preview Modal (`BotFilePreviewModal.tsx`).
 *
 * Previews Markdown, Images, Video, Audio, PDF, HTML/SVG artifacts, CSV tables,
 * JSON/Code/Text, and Office/Archive deliverables directly inside Bot Mode without
 * switching `shellMode` to the Agent workbench.
 */
import { useEffect, useMemo, useState, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Maximize2,
  Minimize2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { agent, useBotRpcService, useFrontendService } from "@qianji/client";
import type {
  BotFileCardKind,
  BotFileExportLocalResult,
  BotFileReadResult,
} from "@qianji/protocol";
import {
  botFileKindLabel,
  classifyBotDeliverablePath,
  parseCsvPreviewRows,
} from "./botDeliverableFiles";
import { BotFilePreviewStage, renderBotPreviewKindIcon } from "./BotFilePreviewStage";
import { closeActiveBotModal, type BotActiveFilePreviewTarget } from "./botUiAtoms";

function formatFileBytes(bytes?: number): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function triggerBrowserDownload(blob: Blob, fileName: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function BotFilePreviewInner({
  ctx,
  target,
  onClose,
}: {
  readonly ctx?: Context;
  readonly target: BotActiveFilePreviewTarget;
  readonly onClose: () => void;
}): ReactElement {
  const rpcService = useBotRpcService(ctx);
  const navigationService = useFrontendService("navigationService", ctx);
  const isInlineOnly = target.path.startsWith("pasted:");
  const fallbackMeta = useMemo(
    () => classifyBotDeliverablePath(target.path, target.title, target.description),
    [target.description, target.path, target.title],
  );

  const [loaded, setLoaded] = useState<BotFileReadResult | null>(null);
  const [loading, setLoading] = useState<boolean>(() => !isInlineOnly && rpcService !== undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"preview" | "source">("preview");
  const [maximized, setMaximized] = useState(false);
  const [zoomFull, setZoomFull] = useState(false);
  const [copied, setCopied] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  useEffect(() => {
    if (isInlineOnly || !rpcService) return undefined;
    let cancelled = false;
    void rpcService
      .call<BotFileReadResult>("bot.files.read", { path: target.path })
      .then((res) => {
        if (cancelled) return;
        setLoaded(res);
        setLoading(false);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoading(false);
        setLoadError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [isInlineOnly, rpcService, target.path]);

  const effectiveMime = loaded?.mimeType ?? target.inlineMimeType ?? "application/octet-stream";
  const effectiveKind: BotFileCardKind =
    loaded?.kind ??
    (effectiveMime.startsWith("image/")
      ? "image"
      : effectiveMime.startsWith("video/")
        ? "video"
        : effectiveMime.startsWith("audio/")
          ? "audio"
          : effectiveMime === "application/pdf"
            ? "pdf"
            : fallbackMeta.kind);
  const fileName = loaded?.fileName ?? fallbackMeta.fileName;
  const displayTitle = target.title || fileName;
  const ext = loaded?.ext ?? fallbackMeta.ext;
  const textContent = loaded?.text ?? target.inlineText;
  const base64Data = loaded?.dataBase64 ?? target.inlineDataBase64;
  const mediaSrc =
    loaded?.previewUrl ??
    (base64Data ? `data:${effectiveMime};base64,${base64Data}` : null);
  const supportsSourceToggle =
    (effectiveKind === "markdown" ||
      effectiveKind === "html" ||
      effectiveKind === "svg" ||
      effectiveKind === "csv") &&
    typeof textContent === "string";

  const sizeLabel = formatFileBytes(loaded?.size) || target.sizeLabel || "";
  const locationLabel =
    loaded?.location === "box"
      ? "虚拟电脑 /workspace"
      : loaded?.location === "local"
        ? "本地工作区"
        : isInlineOnly
          ? "粘贴附件"
          : "";
  const subtitleText = [
    botFileKindLabel(effectiveKind, ext),
    sizeLabel,
    target.updatedLabel ?? "",
    locationLabel,
  ]
    .filter(Boolean)
    .join(" · ");

  const csvRows = useMemo(
    () => (effectiveKind === "csv" && typeof textContent === "string" ? parseCsvPreviewRows(textContent) : []),
    [effectiveKind, textContent],
  );
  const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  const handleCopyText = () => {
    if (typeof textContent !== "string") return;
    void navigator.clipboard?.writeText(textContent).catch(() => undefined);
    setCopied(true);
    navigationService?.showToast("已复制文件内容", "info");
    if (typeof window !== "undefined") {
      window.setTimeout(() => setCopied(false), 1400);
    }
  };

  const handleSaveAs = async () => {
    if (actionBusy) return;
    setActionBusy(true);
    try {
      if (inTauri && rpcService && !isInlineOnly) {
        const { save } = await import("@tauri-apps/plugin-dialog");
        const destination = await save({ title: "保存文件到本地", defaultPath: fileName });
        if (typeof destination === "string" && destination.trim() !== "") {
          const exported = await rpcService.call<BotFileExportLocalResult>("bot.files.exportLocal", {
            path: target.path,
            destPath: destination,
          });
          navigationService?.showToast(`已保存到 ${exported.localPath}`, "info");
        }
        return;
      }
      if (base64Data) {
        triggerBrowserDownload(base64ToBlob(base64Data, effectiveMime), fileName);
      } else if (typeof textContent === "string") {
        triggerBrowserDownload(new Blob([textContent], { type: effectiveMime }), fileName);
      } else if (loaded?.previewUrl) {
        const resp = await fetch(loaded.previewUrl);
        if (resp.ok) triggerBrowserDownload(await resp.blob(), fileName);
      } else {
        navigationService?.showToast("当前文件暂不支持直接下载", "warning");
      }
    } catch (err) {
      navigationService?.showToast(`保存失败：${err instanceof Error ? err.message : String(err)}`, "error");
    } finally {
      setActionBusy(false);
    }
  };

  const handleOpenExternal = async () => {
    if (!inTauri || actionBusy || isInlineOnly) return;
    setActionBusy(true);
    try {
      let localPath = loaded?.location === "local" ? loaded.resolvedPath : "";
      if (localPath === "" && rpcService) {
        const exported = await rpcService.call<BotFileExportLocalResult>("bot.files.exportLocal", {
          path: target.path,
        });
        localPath = exported.localPath;
      }
      if (localPath !== "") await agent.openFileInDefaultApp(localPath);
    } catch (err) {
      navigationService?.showToast(
        `无法使用系统默认应用打开：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div
      className="qj-bot-modal-backdrop qj-bot-preview-backdrop"
      data-testid="bot-file-preview-modal"
      data-maximized={maximized ? "true" : "false"}
      onClick={onClose}
    >
      <div
        className={`qj-bot-dialog qj-bot-file-preview-modal${maximized ? " is-maximized" : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="qj-bot-preview-head">
          <div className="qj-bot-preview-head-left">
            <span className={`qj-bot-file-card-icon kind-${effectiveKind}`} aria-hidden="true">
              {renderBotPreviewKindIcon(effectiveKind)}
            </span>
            <div className="qj-bot-preview-head-copy">
              <div className="qj-bot-preview-title" title={target.path}>
                {displayTitle}
              </div>
              <div className="qj-bot-preview-sub">{subtitleText || target.path}</div>
            </div>
          </div>

          <div className="qj-bot-preview-head-controls">
            {supportsSourceToggle && (
              <div className="qj-bot-preview-seg" role="tablist" aria-label="视图切换">
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "preview"}
                  className={viewMode === "preview" ? "active" : ""}
                  onClick={() => setViewMode("preview")}
                >
                  <Eye size={13} />
                  <span>预览</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "source"}
                  className={viewMode === "source" ? "active" : ""}
                  onClick={() => setViewMode("source")}
                >
                  <Code2 size={13} />
                  <span>源码</span>
                </button>
              </div>
            )}

            {effectiveKind === "image" && mediaSrc !== null && (
              <button
                type="button"
                className="qj-muse-modal-close"
                title={zoomFull ? "适应窗口" : "原始尺寸"}
                aria-label={zoomFull ? "适应窗口" : "原始尺寸"}
                onClick={() => setZoomFull((z) => !z)}
              >
                {zoomFull ? <ZoomOut size={15.5} /> : <ZoomIn size={15.5} />}
              </button>
            )}

            <button
              type="button"
              className="qj-muse-modal-close"
              title={maximized ? "恢复窗口大小" : "全屏预览"}
              aria-label={maximized ? "恢复窗口大小" : "全屏预览"}
              onClick={() => setMaximized((m) => !m)}
            >
              {maximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>

            <button
              type="button"
              aria-label="关闭文件预览"
              className="qj-muse-modal-close"
              onClick={onClose}
            >
              <X size={16} strokeWidth={1.85} />
            </button>
          </div>
        </header>

        <div className="qj-bot-preview-stage">
          <BotFilePreviewStage
            loading={loading}
            loadError={loadError}
            effectiveKind={effectiveKind}
            displayTitle={displayTitle}
            subtitle={subtitleText}
            textContent={textContent}
            mediaSrc={mediaSrc}
            csvRows={csvRows}
            supportsSourceToggle={supportsSourceToggle}
            viewMode={viewMode}
            zoomFull={zoomFull}
            inTauri={inTauri}
            isInlineOnly={isInlineOnly}
            actionBusy={actionBusy}
            onSaveAs={() => void handleSaveAs()}
            onOpenExternal={() => void handleOpenExternal()}
          />
          {loaded?.truncated && (
            <div className="qj-bot-preview-truncation-note">
              文件较大，仅展示前 512 KB；可点击下方「另存为」查看完整文件。
            </div>
          )}
        </div>

        <footer className="qj-bot-preview-foot">
          <div className="qj-bot-preview-foot-path" title={loaded?.resolvedPath ?? target.path}>
            {loaded?.resolvedPath ?? target.path}
          </div>
          <div className="qj-bot-preview-foot-actions">
            {typeof textContent === "string" && (
              <button type="button" className="qj-soft-btn qj-sheet-pill-xs" onClick={handleCopyText}>
                {copied ? <Check size={13} /> : <Copy size={13} />}
                <span>{copied ? "已复制" : "复制内容"}</span>
              </button>
            )}
            <button
              type="button"
              className="qj-soft-btn qj-sheet-pill-xs"
              disabled={actionBusy}
              onClick={() => void handleSaveAs()}
            >
              <Download size={13} />
              <span>另存为…</span>
            </button>
            {inTauri && !isInlineOnly && (
              <button
                type="button"
                className="qj-muse-blue-pill-btn sm"
                disabled={actionBusy}
                onClick={() => void handleOpenExternal()}
              >
                <ExternalLink size={13} />
                <span>默认应用打开</span>
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

export function BotFilePreviewModal({
  ctx,
  target,
  modalKey,
}: {
  readonly ctx?: Context;
  readonly target: BotActiveFilePreviewTarget;
  readonly modalKey: string;
}): ReactElement {
  return (
    <BotFilePreviewInner
      key={modalKey}
      ctx={ctx}
      target={target}
      onClose={() => closeActiveBotModal()}
    />
  );
}
