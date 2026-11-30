/**
 * Rich-media clipboard paste extraction, file staging (`bot.files.stageUpload`),
 * and thumbnail / media-chip preview strip for `BotChatComposer`.
 */
import type { ReactElement } from "react";
import {
  AudioLines,
  FileArchive,
  FileCode,
  FileSpreadsheet,
  FileText,
  Film,
  LoaderCircle,
  X,
} from "lucide-react";
import type { AttachmentPayload } from "@qianji/client";
import type { BotFileStageUploadResult } from "@qianji/protocol";
import type { BotActiveFilePreviewTarget } from "./botUiAtoms";

export const MAX_BOT_IMAGE_BYTES = 12 * 1024 * 1024;
export const MAX_BOT_MEDIA_BYTES = 32 * 1024 * 1024;

export interface ClipboardDataLike {
  readonly files?: ArrayLike<File> | null;
  readonly items?: ArrayLike<{ readonly kind: string; readonly type?: string; getAsFile?: () => File | null }> | null;
  readonly types?: ArrayLike<string> | null;
  getData?(format: string): string;
}

export type RichPastePayload =
  | { readonly kind: "none" }
  | { readonly kind: "files"; readonly files: readonly File[] }
  | { readonly kind: "data-urls"; readonly dataUrls: readonly string[] };

export interface BotRpcCaller {
  call<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
}

const INLINE_HTML_DATA_IMAGE_RE = /<img\b[^>]*\bsrc=["'](data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+)["']/gi;
const TEXT_EXT_RE = /\.(?:md|markdown|txt|csv|tsv|json|jsonc|xml|ya?ml|toml|html?|css|scss|less|js|mjs|cjs|jsx|ts|tsx|py|rs|go|java|kt|c|cpp|h|hpp|cs|rb|php|sh|ps1|sql|log|svg)$/i;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|bmp|avif|ico)$/i;
const VIDEO_EXT_RE = /\.(?:mp4|webm|mov|mkv)$/i;
const AUDIO_EXT_RE = /\.(?:mp3|wav|m4a|ogg|flac|aac)$/i;
const SHEET_EXT_RE = /\.(?:csv|tsv|xlsx?|ods)$/i;
const CODE_EXT_RE = /\.(?:ts|tsx|js|jsx|mjs|cjs|py|rs|go|java|kt|c|cpp|h|cs|rb|php|html?|css|scss|json|ya?ml|toml|sql|sh|ps1)$/i;
const ARCHIVE_EXT_RE = /\.(?:zip|tar|gz|tgz|7z|rar)$/i;

let pastedMediaSeq = 0;

function fileKey(file: File): string {
  return `${file.name}::${file.size}::${file.type}::${file.lastModified}`;
}

function isFilenameEcho(plainText: string, files: readonly File[]): boolean {
  const lines = plainText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (lines.length === 0 || lines.length > files.length) return false;
  const names = new Set(files.map((f) => f.name.trim().toLowerCase()).filter(Boolean));
  return lines.every((line) => {
    const leaf = line.replace(/\\/g, "/").split("/").pop()?.toLowerCase() ?? "";
    return names.has(line.toLowerCase()) || (leaf !== "" && names.has(leaf));
  });
}

function isImageFile(file: File): boolean {
  return file.type.startsWith("image/") || (file.type === "" && IMAGE_EXT_RE.test(file.name));
}

export function extractRichPastePayload(clipboardData: ClipboardDataLike | null | undefined): RichPastePayload {
  if (!clipboardData) return { kind: "none" };
  const collected: File[] = [];
  const seen = new Set<string>();

  const pushFile = (file: File | null | undefined) => {
    if (!file) return;
    const key = fileKey(file);
    if (seen.has(key)) return;
    seen.add(key);
    collected.push(file);
  };

  if (clipboardData.files) {
    for (let i = 0; i < clipboardData.files.length; i += 1) {
      pushFile(clipboardData.files[i]);
    }
  }
  if (clipboardData.items) {
    for (let i = 0; i < clipboardData.items.length; i += 1) {
      const item = clipboardData.items[i];
      if (item && item.kind === "file" && typeof item.getAsFile === "function") {
        pushFile(item.getAsFile());
      }
    }
  }

  const plainText = typeof clipboardData.getData === "function" ? clipboardData.getData("text/plain") : "";
  const typesList: string[] = [];
  if (clipboardData.types) {
    for (let i = 0; i < clipboardData.types.length; i += 1) {
      const t = clipboardData.types[i];
      if (typeof t === "string") typesList.push(t.toLowerCase());
    }
  }
  const hasRtf = typesList.includes("text/rtf");

  if (collected.length > 0) {
    const hasNonImage = collected.some((file) => !isImageFile(file));
    if (hasNonImage) {
      return { kind: "files", files: collected };
    }
    if (plainText.trim() === "" || (!hasRtf && isFilenameEcho(plainText, collected))) {
      return { kind: "files", files: collected };
    }
    return { kind: "none" };
  }

  if (plainText.trim() === "" && typeof clipboardData.getData === "function") {
    const html = clipboardData.getData("text/html");
    if (html && html.includes("data:image/")) {
      const dataUrls: string[] = [];
      INLINE_HTML_DATA_IMAGE_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = INLINE_HTML_DATA_IMAGE_RE.exec(html)) !== null) {
        const uri = match[1]?.replace(/\s+/g, "");
        if (uri) dataUrls.push(uri);
        if (dataUrls.length >= 8) break;
      }
      if (dataUrls.length > 0) {
        return { kind: "data-urls", dataUrls };
      }
    }
  }

  return { kind: "none" };
}

async function readBlobAsBase64(blob: Blob): Promise<string> {
  if (typeof FileReader !== "undefined") {
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const raw = typeof reader.result === "string" ? reader.result : "";
        const comma = raw.indexOf(",");
        resolve(comma >= 0 ? raw.slice(comma + 1) : raw);
      };
      reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
      reader.readAsDataURL(blob);
    });
  }
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const chunks: string[] = [];
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + step)));
  }
  return btoa(chunks.join(""));
}

function inferMimeType(file: File): string {
  if (file.type && file.type.trim() !== "") return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    bmp: "image/bmp",
    mp4: "video/mp4",
    webm: "video/webm",
    mov: "video/quicktime",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    m4a: "audio/mp4",
    ogg: "audio/ogg",
    pdf: "application/pdf",
    md: "text/markdown",
    txt: "text/plain",
    csv: "text/csv",
    json: "application/json",
    html: "text/html",
  };
  return map[ext] ?? "application/octet-stream";
}

function normalizeImageFileName(rawName: string, mimeType: string): string {
  pastedMediaSeq += 1;
  if (rawName && rawName !== "image.png" && rawName !== "blob") return rawName;
  const sub = mimeType.split("/")[1]?.replace("jpeg", "jpg").replace("+xml", "") || "png";
  return `粘贴的图片 ${pastedMediaSeq}.${sub}`;
}

export async function convertFilesToBotAttachments(
  files: readonly File[],
  options: {
    readonly rpcService?: BotRpcCaller;
    readonly onError?: (message: string) => void;
  } = {},
): Promise<AttachmentPayload[]> {
  const { rpcService, onError } = options;
  const loaded: AttachmentPayload[] = [];

  for (const file of files) {
    const mimeType = inferMimeType(file);
    const isImg = mimeType.startsWith("image/");
    const maxBytes = isImg ? MAX_BOT_IMAGE_BYTES : MAX_BOT_MEDIA_BYTES;
    if (file.size > maxBytes) {
      const limitMb = Math.round(maxBytes / (1024 * 1024));
      onError?.(`「${file.name || "文件"}」超出 ${limitMb} MB 限制，已跳过`);
      continue;
    }

    try {
      const base64 = await readBlobAsBase64(file);
      const displayName = isImg ? normalizeImageFileName(file.name, mimeType) : file.name || "未命名文件";
      let staged: BotFileStageUploadResult | null = null;
      if (rpcService) {
        staged = await rpcService
          .call<BotFileStageUploadResult>("bot.files.stageUpload", {
            fileName: displayName,
            mimeType,
            dataBase64: base64,
          })
          .catch(() => null);
      }

      if (isImg) {
        loaded.push({
          path: staged?.path ?? `pasted:${Date.now()}-${pastedMediaSeq}`,
          fileName: displayName,
          mimeType,
          size: staged?.size ?? file.size,
          kind: "image",
          data: base64,
        });
      } else {
        const isText = mimeType.startsWith("text/") || mimeType === "application/json" || TEXT_EXT_RE.test(displayName);
        const text = isText && !staged ? await file.text().catch(() => "") : undefined;
        loaded.push({
          path: staged?.path ?? displayName,
          fileName: staged?.fileName ?? displayName,
          mimeType,
          size: staged?.size ?? file.size,
          kind: isText ? "text" : "file",
          ...(text !== undefined ? { text } : {}),
        });
      }
    } catch {
      onError?.(`读取「${file.name || "文件"}」失败`);
    }
  }
  return loaded;
}

export async function convertDataUrlsToBotAttachments(
  dataUrls: readonly string[],
  options: {
    readonly rpcService?: BotRpcCaller;
    readonly onError?: (message: string) => void;
  } = {},
): Promise<AttachmentPayload[]> {
  const { rpcService, onError } = options;
  const loaded: AttachmentPayload[] = [];
  for (const uri of dataUrls) {
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(uri);
    if (!match?.[1] || !match[2]) continue;
    const mimeType = match[1];
    const base64 = match[2];
    const approxBytes = Math.floor((base64.length * 3) / 4);
    if (approxBytes > MAX_BOT_IMAGE_BYTES) {
      onError?.("粘贴的图片超出 12 MB 限制，已跳过");
      continue;
    }
    const fileName = normalizeImageFileName("", mimeType);
    let staged: BotFileStageUploadResult | null = null;
    if (rpcService) {
      staged = await rpcService
        .call<BotFileStageUploadResult>("bot.files.stageUpload", {
          fileName,
          mimeType,
          dataBase64: base64,
        })
        .catch(() => null);
    }
    loaded.push({
      path: staged?.path ?? `pasted:${Date.now()}-${pastedMediaSeq}`,
      fileName,
      mimeType,
      size: staged?.size ?? approxBytes,
      kind: "image",
      data: base64,
    });
  }
  return loaded;
}

export function formatAttachmentBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderMediaChipIcon(att: AttachmentPayload): ReactElement {
  const name = att.fileName;
  if (att.mimeType.startsWith("video/") || VIDEO_EXT_RE.test(name)) return <Film size={15} strokeWidth={1.85} />;
  if (att.mimeType.startsWith("audio/") || AUDIO_EXT_RE.test(name)) return <AudioLines size={15} strokeWidth={1.85} />;
  if (SHEET_EXT_RE.test(name)) return <FileSpreadsheet size={15} strokeWidth={1.85} />;
  if (ARCHIVE_EXT_RE.test(name)) return <FileArchive size={15} strokeWidth={1.85} />;
  if (CODE_EXT_RE.test(name)) return <FileCode size={15} strokeWidth={1.85} />;
  return <FileText size={15} strokeWidth={1.85} />;
}

export function BotComposerAttachmentStrip(props: {
  readonly attachments: readonly AttachmentPayload[];
  readonly stagingCount?: number;
  readonly onRemove: (index: number) => void;
  readonly onPreview?: (target: BotActiveFilePreviewTarget) => void;
}): ReactElement | null {
  const { attachments, stagingCount = 0, onRemove, onPreview } = props;
  if (attachments.length === 0 && stagingCount <= 0) return null;

  return (
    <>
      {attachments.map((att, idx) => {
        if (att.kind === "image" && att.data) {
          return (
            <div
              key={`${att.path}-${idx}`}
              className="qj-bot-composer-thumb"
              data-testid="bot-composer-image-thumb"
            >
              <button
                type="button"
                className="qj-bot-composer-thumb-preview"
                title={`预览 ${att.fileName}`}
                aria-label={`预览 ${att.fileName}`}
                onClick={() =>
                  onPreview?.({
                    path: att.path,
                    title: att.fileName,
                    inlineDataBase64: att.data,
                    inlineMimeType: att.mimeType,
                    sizeLabel: formatAttachmentBytes(att.size),
                  })
                }
              >
                <img src={`data:${att.mimeType};base64,${att.data}`} alt={att.fileName} />
              </button>
              <button
                type="button"
                className="qj-bot-composer-thumb-remove"
                aria-label={`移除 ${att.fileName}`}
                onClick={() => onRemove(idx)}
              >
                <X size={11} strokeWidth={2.2} />
              </button>
            </div>
          );
        }

        const dot = att.fileName.lastIndexOf(".");
        const ext = dot > 0 ? att.fileName.slice(dot + 1).toUpperCase().slice(0, 6) : "FILE";
        const sizeStr = formatAttachmentBytes(att.size);
        const subMeta = [ext, sizeStr].filter(Boolean).join(" · ");

        return (
          <div
            key={`${att.path}-${idx}`}
            className="qj-bot-composer-media-chip"
            data-testid="bot-composer-file-chip"
          >
            <button
              type="button"
              className="qj-bot-composer-media-main"
              title={att.path}
              onClick={() =>
                onPreview?.({
                  path: att.path,
                  title: att.fileName,
                  inlineText: att.text,
                  inlineMimeType: att.mimeType,
                  sizeLabel: sizeStr,
                })
              }
            >
              <span className="qj-bot-composer-media-icon" aria-hidden="true">
                {renderMediaChipIcon(att)}
              </span>
              <span className="qj-bot-composer-media-copy">
                <span className="qj-bot-composer-media-name">{att.fileName}</span>
                <span className="qj-bot-composer-media-meta">{subMeta}</span>
              </span>
            </button>
            <button
              type="button"
              className="qj-bot-composer-media-remove"
              aria-label={`移除 ${att.fileName}`}
              onClick={() => onRemove(idx)}
            >
              <X size={12} strokeWidth={2.1} />
            </button>
          </div>
        );
      })}

      {stagingCount > 0 && (
        <span className="qj-sanctuary-attachment-chip qj-bot-staging-chip" role="status">
          <LoaderCircle size={12} className="qj-bot-spin" aria-hidden="true" />
          <span>正在准备附件…</span>
        </span>
      )}
    </>
  );
}
