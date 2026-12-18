import type { AttachmentPayload } from "../types";
import { agent } from "./agent";

/** Matches the desktop's own limit in `read_attachment`. */
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;

/** Keep only a few native reads / base64 conversions in flight, in selection order. */
async function loadBatch<T>(
  files: readonly T[],
  read: (file: T) => Promise<AttachmentPayload>,
  onError: (reason: unknown) => void,
): Promise<AttachmentPayload[]> {
  const loaded: AttachmentPayload[] = [];
  const queue = files.entries();
  const worker = async () => {
    for (const [index, file] of queue) {
      try {
        loaded[index] = await read(file);
      } catch (reason) {
        onError(reason);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(files.length, 4) }, worker));
  return loaded.filter(Boolean);
}

export function loadAttachmentFiles(paths: readonly string[], onError: (reason: unknown) => void) {
  return loadBatch([...new Set(paths)], (path) => agent.readAttachment(path), onError);
}

export function loadAttachmentImages(files: readonly File[], onError: (reason: unknown) => void) {
  return loadBatch(files, imageAttachmentFromBlob, onError);
}

/** Appends attachments the list does not hold yet, keyed by path. */
export function mergeAttachments(current: AttachmentPayload[], added: readonly AttachmentPayload[]): AttachmentPayload[] {
  const seen = new Set(current.map(item => item.path));
  const next = [...current];
  for (const item of added) {
    if (!seen.has(item.path)) {
      seen.add(item.path);
      next.push(item);
    }
  }
  return next;
}

let pastedImageCount = 0;

/**
 * An image the webview handed over without a path on disk (a paste, or a drop
 * outside the desktop). Images travel as data, so the path is only a key.
 */
async function imageAttachmentFromBlob(file: File): Promise<AttachmentPayload> {
  if (!file.type.startsWith("image/")) throw new Error("浏览器中仅支持拖入图片");
  if (file.size === 0) throw new Error("图片内容为空，请重新复制");
  if (file.size > MAX_IMAGE_BYTES) throw new Error("单张图片不能超过 12 MB");
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error ?? new Error("图片读取失败，请重新复制"));
    reader.onabort = () => reject(new Error("图片读取已中断，请重试"));
    reader.readAsDataURL(file);
  });
  pastedImageCount += 1;
  const extension = file.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
  const fileName = file.name && file.name !== "image.png" ? file.name : `粘贴的图片 ${pastedImageCount}.${extension}`;
  return {
    path: `pasted:${Date.now()}-${pastedImageCount}`,
    fileName,
    mimeType: file.type,
    size: file.size,
    kind: "image",
    data,
  };
}
