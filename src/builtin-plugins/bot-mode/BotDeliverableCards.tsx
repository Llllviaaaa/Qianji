import { featuresOf } from "./botFeatures";
import { useFeatureRpc } from "./botFeatureRpc";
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
  ChevronRight,
  Eye,
} from "lucide-react";
import { useBotRpcService } from "@qianji/client";
import type { BotDeliverableFileCard, BotFileReadResult } from "@qianji/protocol";
import { botFileKindLabel } from "./botDeliverableFiles";
import { useBotSnapshot, type BotActiveFilePreviewTarget } from "./botUiAtoms";
import { formatBotFileBytes, renderBotFileKindIcon } from "./botFileDisplay";

function BotImageDeliverableCard({
  item,
  ctx,
  onOpenFile,
}: {
  readonly item: BotDeliverableFileCard;
  readonly ctx?: Context;
  readonly onOpenFile: (target: BotActiveFilePreviewTarget) => void;
}): ReactElement {
  const rpcService = useFeatureRpc(useBotRpcService(ctx));
  const [loaded, setLoaded] = useState<BotFileReadResult | null>(null);

  useEffect(() => {
    if (!rpcService || typeof window === "undefined") return undefined;
    let cancelled = false;
    void rpcService
      .call("bot.files.read", { path: item.path })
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
  const sizeStr = formatBotFileBytes(loaded?.size ?? item.sizeBytes);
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
        {renderBotFileKindIcon(item.kind)}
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
  const enabled = featuresOf(useBotSnapshot()).files;
  if (!enabled || !files || files.length === 0) return null;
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
        const sizeStr = formatBotFileBytes(item.sizeBytes);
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
              {renderBotFileKindIcon(item.kind)}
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
