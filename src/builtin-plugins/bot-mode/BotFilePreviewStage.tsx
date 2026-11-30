/**
 * Content stage renderers & file-kind icons for `BotFilePreviewModal`
 * (`src/builtin-plugins/bot-mode/BotFilePreviewStage.tsx`).
 */
import type { ReactElement } from "react";
import {
  AlertCircle,
  AudioLines,
  Download,
  ExternalLink,
  FileArchive,
  FileCode,
  FileSpreadsheet,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  LoaderCircle,
} from "lucide-react";
import { Markdown } from "@qianji/client-primitives";
import type { BotFileCardKind } from "@qianji/protocol";
import { openBotFilePreview } from "./botUiAtoms";

export function renderBotPreviewKindIcon(kind: BotFileCardKind): ReactElement {
  switch (kind) {
    case "image":
    case "svg":
      return <ImageIcon size={17} strokeWidth={1.85} />;
    case "video":
      return <Film size={17} strokeWidth={1.85} />;
    case "audio":
      return <AudioLines size={17} strokeWidth={1.85} />;
    case "csv":
      return <FileSpreadsheet size={17} strokeWidth={1.85} />;
    case "html":
      return <Globe size={17} strokeWidth={1.85} />;
    case "code":
    case "json":
      return <FileCode size={17} strokeWidth={1.85} />;
    case "archive":
      return <FileArchive size={17} strokeWidth={1.85} />;
    default:
      return <FileText size={17} strokeWidth={1.85} />;
  }
}

function buildSvgStageDocument(svgSource: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8" /><style>
    html, body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 16px; box-sizing: border-box; background: transparent; }
    svg { max-width: 100%; height: auto; }
  </style></head><body>${svgSource}</body></html>`;
}

export function BotFilePreviewStage(props: {
  readonly loading: boolean;
  readonly loadError: string | null;
  readonly effectiveKind: BotFileCardKind;
  readonly displayTitle: string;
  readonly subtitle: string;
  readonly textContent?: string;
  readonly mediaSrc: string | null;
  readonly csvRows: readonly (readonly string[])[];
  readonly supportsSourceToggle: boolean;
  readonly viewMode: "preview" | "source";
  readonly zoomFull: boolean;
  readonly inTauri: boolean;
  readonly isInlineOnly: boolean;
  readonly actionBusy: boolean;
  readonly onSaveAs: () => void;
  readonly onOpenExternal: () => void;
}): ReactElement {
  const {
    loading,
    loadError,
    effectiveKind,
    displayTitle,
    subtitle,
    textContent,
    mediaSrc,
    csvRows,
    supportsSourceToggle,
    viewMode,
    zoomFull,
    inTauri,
    isInlineOnly,
    actionBusy,
    onSaveAs,
    onOpenExternal,
  } = props;

  if (loading && textContent === undefined && mediaSrc === null) {
    return (
      <div className="qj-bot-preview-state">
        <LoaderCircle size={20} className="qj-bot-spin" />
        <span>正在加载文件预览…</span>
      </div>
    );
  }

  if (loadError !== null && textContent === undefined && mediaSrc === null) {
    return (
      <div className="qj-bot-preview-state is-error">
        <AlertCircle size={22} />
        <div className="qj-bot-preview-state-title">无法直接加载文件内容</div>
        <div className="qj-bot-preview-state-sub">{loadError}</div>
      </div>
    );
  }

  if (supportsSourceToggle && viewMode === "source" && typeof textContent === "string") {
    return <pre className="qj-bot-preview-code">{textContent}</pre>;
  }

  if (effectiveKind === "markdown" && typeof textContent === "string") {
    return (
      <div className="qj-bot-preview-markdown">
        <Markdown
          content={textContent}
          onOpenFile={(nextPath) => openBotFilePreview({ path: nextPath })}
        />
      </div>
    );
  }

  if (effectiveKind === "image" && mediaSrc !== null) {
    return (
      <div className={`qj-bot-preview-image-stage${zoomFull ? " is-full" : ""}`}>
        <img src={mediaSrc} alt={displayTitle} />
      </div>
    );
  }

  if (effectiveKind === "video" && mediaSrc !== null) {
    return (
      <div className="qj-bot-preview-media-stage">
        <video controls playsInline src={mediaSrc} />
      </div>
    );
  }

  if (effectiveKind === "audio" && mediaSrc !== null) {
    return (
      <div className="qj-bot-preview-audio-stage">
        <div className="qj-bot-preview-audio-disc" aria-hidden="true">
          <AudioLines size={28} strokeWidth={1.7} />
        </div>
        <div className="qj-bot-preview-audio-name">{displayTitle}</div>
        <audio controls src={mediaSrc} />
      </div>
    );
  }

  if (effectiveKind === "pdf" && mediaSrc !== null) {
    return <iframe className="qj-bot-preview-iframe" src={mediaSrc} title={displayTitle} />;
  }

  if ((effectiveKind === "html" || effectiveKind === "svg") && typeof textContent === "string") {
    const srcDoc = effectiveKind === "svg" ? buildSvgStageDocument(textContent) : textContent;
    return (
      <iframe
        className="qj-bot-preview-iframe"
        sandbox="allow-scripts"
        srcDoc={srcDoc}
        title={displayTitle}
      />
    );
  }

  if (effectiveKind === "csv" && csvRows.length > 0) {
    const [header, ...bodyRows] = csvRows;
    return (
      <div className="qj-bot-csv-wrap">
        <table className="qj-bot-csv-table">
          {header && (
            <thead>
              <tr>
                {header.map((cell, idx) => (
                  <th key={idx}>{cell}</th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {bodyRows.map((row, rIdx) => (
              <tr key={rIdx}>
                {row.map((cell, cIdx) => (
                  <td key={cIdx}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (typeof textContent === "string") {
    return <pre className="qj-bot-preview-code">{textContent}</pre>;
  }

  return (
    <div className="qj-bot-preview-binary-card">
      <span className={`qj-bot-file-card-icon kind-${effectiveKind}`} aria-hidden="true">
        {renderBotPreviewKindIcon(effectiveKind)}
      </span>
      <div className="qj-bot-preview-state-title">{displayTitle}</div>
      <div className="qj-bot-preview-state-sub">
        {subtitle || "该文件格式适合下载或使用系统默认应用查看"}
      </div>
      <div className="qj-bot-preview-binary-actions">
        <button
          type="button"
          className="qj-muse-blue-pill-btn sm"
          disabled={actionBusy}
          onClick={onSaveAs}
        >
          <Download size={13.5} />
          <span>另存到本地…</span>
        </button>
        {inTauri && !isInlineOnly && (
          <button
            type="button"
            className="qj-soft-btn qj-sheet-pill-xs"
            disabled={actionBusy}
            onClick={onOpenExternal}
          >
            <ExternalLink size={13.5} />
            <span>使用默认应用打开</span>
          </button>
        )}
      </div>
    </div>
  );
}
