/**
 * File classification, path normalization, and bounded stream helpers for
 * `bot-files-rpc.ts` (`packages/host/src/bot/bot-files-helpers.ts`).
 */
import { botFileKind } from "@qianji/protocol";
import { open } from "node:fs/promises";
import { extname, join, posix } from "node:path";
import type { BotFileCardKind } from "@qianji/protocol";

export interface BotFileMeta {
  readonly fileName: string;
  readonly ext: string;
  readonly mimeType: string;
  readonly kind: BotFileCardKind;
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  md: "text/markdown; charset=utf-8",
  markdown: "text/markdown; charset=utf-8",
  mdx: "text/markdown; charset=utf-8",
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  svg: "image/svg+xml",
  csv: "text/csv; charset=utf-8",
  tsv: "text/tab-separated-values; charset=utf-8",
  json: "application/json; charset=utf-8",
  jsonc: "application/json; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  log: "text/plain; charset=utf-8",
  xml: "application/xml; charset=utf-8",
  yaml: "text/yaml; charset=utf-8",
  yml: "text/yaml; charset=utf-8",
  toml: "text/plain; charset=utf-8",
  css: "text/css; charset=utf-8",
  scss: "text/plain; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  cjs: "text/javascript; charset=utf-8",
  ts: "text/typescript; charset=utf-8",
  tsx: "text/typescript; charset=utf-8",
  jsx: "text/javascript; charset=utf-8",
  py: "text/x-python; charset=utf-8",
  rs: "text/plain; charset=utf-8",
  go: "text/plain; charset=utf-8",
  java: "text/plain; charset=utf-8",
  sql: "text/plain; charset=utf-8",
  sh: "text/plain; charset=utf-8",
  ps1: "text/plain; charset=utf-8",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  avif: "image/avif",
  ico: "image/x-icon",
  pdf: "application/pdf",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  flac: "audio/flac",
  aac: "audio/aac",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  zip: "application/zip",
  tar: "application/x-tar",
  gz: "application/gzip",
  "7z": "application/x-7z-compressed",
  rar: "application/vnd.rar",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

export const TEXT_PREVIEW_KINDS = new Set<BotFileCardKind>([
  "markdown", "html", "svg", "csv", "json", "code", "text",
]);
export const MEDIA_PREVIEW_KINDS = new Set<BotFileCardKind>([
  "image", "pdf", "audio", "video",
]);

export function classifyBotFile(rawPath: string): BotFileMeta {
  const normalized = rawPath.replace(/\\/g, "/").replace(/\/+$/, "");
  const fileName = normalized.split("/").pop() || "file";
  const ext = extname(fileName).replace(/^\./, "").toLowerCase();
  const mimeType = MIME_BY_EXT[ext] ?? "application/octet-stream";

  const kind = botFileKind(ext);

  return { fileName, ext, mimeType, kind };
}

export function sanitizeUploadFileName(raw: string): string {
  const leaf = raw.replace(/\\/g, "/").split("/").pop() ?? "attachment";
  const withoutControl = Array.from(leaf)
    .map((ch) => (ch.charCodeAt(0) < 32 ? "_" : ch))
    .join("");
  const cleaned = withoutControl
    .replace(/[<>:"|?*]/g, "_")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 120);
  return cleaned !== "" ? cleaned : "attachment";
}

export function isWindowsOrUncPath(raw: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith("\\\\");
}

export function isBoxAbsolutePath(raw: string): boolean {
  return raw.startsWith("/workspace") || raw.startsWith("/home/box") || raw.startsWith("/tmp/");
}

export function toBoxPath(raw: string): string {
  const norm = raw.replace(/\\/g, "/").trim();
  if (norm.startsWith("/")) return posix.normalize(norm);
  return posix.normalize(posix.join("/workspace", norm));
}

export function toLocalCandidate(raw: string, workspaceDir: string): string {
  const norm = raw.replace(/\\/g, "/").trim();
  if (norm === "/workspace" || norm.startsWith("/workspace/")) {
    const sub = norm.slice("/workspace".length).replace(/^\/+/, "");
    return sub !== "" ? join(workspaceDir, sub) : workspaceDir;
  }
  if (norm.startsWith("/home/box/")) {
    return join(workspaceDir, norm.slice("/home/box/".length));
  }
  return raw;
}

export async function readStreamToBuffer(stream: AsyncIterable<Uint8Array>, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error(`File exceeds preview byte limit (${total} > ${maxBytes})`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total);
}

export async function readLocalTextChunk(
  filePath: string,
  limit: number,
): Promise<{ content: string; size: number; truncated: boolean }> {
  const handle = await open(filePath, "r");
  try {
    const st = await handle.stat();
    if (!st.isFile()) throw new Error(`Not a regular file: ${filePath}`);
    const toRead = Math.min(limit, st.size);
    const buf = Buffer.alloc(toRead);
    const { bytesRead } = await handle.read(buf, 0, toRead, 0);
    return {
      content: buf.subarray(0, bytesRead).toString("utf8"),
      size: st.size,
      truncated: bytesRead < st.size,
    };
  } finally {
    await handle.close();
  }
}
