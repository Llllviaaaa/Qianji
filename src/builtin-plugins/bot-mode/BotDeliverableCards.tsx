/**
 * Meta Muse + Grok Bot Clickable Deliverable File & Image Cards (`BotDeliverableCards.tsx`).
 *
 * Renders Bot-returned documents, PDFs, spreadsheets, HTML pages, images, audio/video,
 * code, and archives directly inside the Bot chat stream. Clicking any card opens
 * `BotFilePreviewModal` in-place without jumping to the Agent workbench.
 */
import { useEffect, useState, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import {
  AudioLines,
  ChevronRight,
  Eye,
  FileArchive,
  FileCode,
  FileSpreadsheet,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
} from "lucide-react";
import { useFrontendService } from "@qianji/client";
import type { BotDeliverableFileCard, BotFileCardKind, BotFileReadResult } from "@qianji/protocol";
import { botFileKindLabel } from "./botDeliverableFiles";
import type { BotActiveFilePreviewTarget } from "./botUiAtoms";

function renderCardIcon(kind: BotFileCardKind): ReactElement {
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

function formatCardBytes(bytes?: number): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function BotImageDeliverableCard({
  item,
  ctx,
  onOpenFile,
}: {
  readonly item: BotDeliverableFileCard;
  readonly ctx?: Context;
  readonly onOpenFile: (target: BotActiveFilePreviewTarget) => void;
}): ReactElement {
  const rpcService = useFrontendService("rpcService", ctx);
  const [loaded, setLoaded] = useState<BotFileReadResult | null>(null);

  useEffect(() => {
    if (!rpcService || typeof window === "undefined") return undefined;
    let cancelled = false;
    void rpcService
      .call<BotFileReadResult>("bot.files.read", { path: item.path })
      .then((res) => {
        if (!cancelled && res) setLoaded(res);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [item.path, rpcService]);

  const imgSrc =
    loaded?.previewUrl ??
    (loaded?.dataBase64 ? `data:${loaded.mimeType};base64,${loaded.dataBase64}` : null);
  const label = item.title || item.fileName;
  const sizeStr = formatCardBytes(loaded?.size ?? item.sizeBytes);
  const sub = item.description || [botFileKindLabel(item.kind, item.ext), sizeStr].filter(Boolean).join(" · ");

  const openPreview = () =>
    onOpenFile({
      path: item.path,
      title: label,
      description: item.description,
      ...(loaded?.dataBase64 ? { inlineDataBase64: loaded.dataBase64, inlineMimeType: loaded.mimeType } : {}),
      ...(sizeStr ? { sizeLabel: sizeStr } : {}),
    });

  if (imgSrc !== null) {
    return (
      <button
        type="button"
        className="qj-bot-image-artifact-card"
        data-testid="bot-file-card"
        data-file-kind={item.kind}
        data-file-path={item.path}
        title={`点击查看 ${label}`}
        onClick={openPreview}
      >
        <div className="qj-bot-image-artifact-frame">
          <img src={imgSrc} alt={label} loading="lazy" />
        </div>
        <div className="qj-bot-image-artifact-foot">
          <span className="qj-bot-image-artifact-copy">
            <span className="qj-bot-file-card-title">{label}</span>
            <span className="qj-bot-file-card-sub">{sub}</span>
          </span>
          <span className="qj-bot-file-card-cta">
            <Eye size={13} strokeWidth={1.9} />
            <span>查看</span>
          </span>
        </div>
      </button>
    );
  }

  return (
    <button
      type="button"
      className="qj-bot-file-card"
      data-testid="bot-file-card"
      data-file-kind={item.kind}
      data-file-path={item.path}
      title={`点击查看 ${label}`}
      onClick={openPreview}
    >
      <span className={`qj-bot-file-card-icon kind-${item.kind}`} aria-hidden="true">
        {renderCardIcon(item.kind)}
      </span>
      <span className="qj-bot-file-card-copy">
        <span className="qj-bot-file-card-title">{label}</span>
        <span className="qj-bot-file-card-sub">{sub || "点击查看图片"}</span>
      </span>
      <span className="qj-bot-file-card-cta" aria-hidden="true">
        <span>查看</span>
        <ChevronRight size={13.5} strokeWidth={2} />
      </span>
    </button>
  );
}

export function BotDeliverableCardList({
  files,
  ctx,
  onOpenFile,
}: {
  readonly files?: readonly BotDeliverableFileCard[];
  readonly ctx?: Context;
  readonly onOpenFile?: (target: BotActiveFilePreviewTarget) => void;
}): ReactElement | null {
  if (!files || files.length === 0) return null;
  const handleOpen = onOpenFile ?? (() => undefined);

  return (
    <div className="qj-bot-deliverable-list" data-testid="bot-deliverable-list" aria-label="返回的文件">
      {files.map((item) => {
        if (item.kind === "image") {
          return (
            <BotImageDeliverableCard
              key={item.path}
              item={item}
              ctx={ctx}
              onOpenFile={handleOpen}
            />
          );
        }
        const label = item.title || item.fileName;
        const sizeStr = formatCardBytes(item.sizeBytes);
        const subtitle =
          item.description ||
          [botFileKindLabel(item.kind, item.ext), sizeStr, "点击查看"].filter(Boolean).join(" · ");

        return (
          <button
            key={item.path}
            type="button"
            className="qj-bot-file-card"
            data-testid="bot-file-card"
            data-file-kind={item.kind}
            data-file-path={item.path}
            title={item.path}
            onClick={() =>
              handleOpen({
                path: item.path,
                title: label,
                description: item.description,
                ...(sizeStr ? { sizeLabel: sizeStr } : {}),
              })
            }
          >
            <span className={`qj-bot-file-card-icon kind-${item.kind}`} aria-hidden="true">
              {renderCardIcon(item.kind)}
            </span>
            <span className="qj-bot-file-card-copy">
              <span className="qj-bot-file-card-title">{label}</span>
              <span className="qj-bot-file-card-sub">{subtitle}</span>
            </span>
            <span className="qj-bot-file-card-cta" aria-hidden="true">
              <span>查看</span>
              <ChevronRight size={13.5} strokeWidth={2} />
            </span>
          </button>
        );
      })}
    </div>
  );
}
