/**
 * Deliverable file extraction, path classification, local-image Markdown cleanup,
 * and CSV preview parsing for Bot Mode (`botDeliverableFiles.ts`).
 */
import type { BotDeliverableFileCard, BotFileCardKind } from "@qianji/protocol";

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "ico"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "m4a", "ogg", "flac", "aac"]);
const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "mkv"]);
const ARCHIVE_EXTS = new Set(["zip", "tar", "gz", "tgz", "7z", "rar"]);
const OFFICE_EXTS = new Set(["doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp"]);
const CODE_EXTS = new Set([
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rs", "go", "java", "kt", "c", "cpp", "h", "hpp",
  "cs", "rb", "php", "swift", "css", "scss", "less", "sql", "sh", "bash", "zsh", "ps1", "bat",
  "yaml", "yml", "toml", "xml", "ini", "cfg", "conf", "vue", "svelte",
]);
const TEXT_EXTS = new Set(["txt", "log", "rtf", "srt", "vtt"]);

const SKIPPED_BASENAMES = new Set(["skill.md", "soul.md", "memory.md"]);
const EXTERNAL_URL_RE = /^(?:https?:|mailto:|tel:|data:|blob:|javascript:|#)/i;
const MARKDOWN_LINK_OR_IMG_RE = /(!)?\[([^\]\r\n]*)\]\(([^)\r\n]+)\)/g;
const BOX_PATH_TOKEN_RE = /(?:^|[\s`"'（(【[])((?:\/workspace|\/home\/box)\/[^\s`"'）)】\],;!?]+?\.[a-zA-Z0-9]{1,8})(?=$|[\s`"'）)】\],;!?])/g;
const LOCAL_MD_IMAGE_RE = /!\[([^\]\r\n]*)\]\(([^)\r\n]+)\)/g;

export function botFileKindLabel(kind: BotFileCardKind, ext: string): string {
  switch (kind) {
    case "markdown":
      return "Markdown 文档";
    case "html":
      return "HTML 网页";
    case "svg":
      return "SVG 矢量图";
    case "csv":
      return "数据表格";
    case "json":
      return "JSON 数据";
    case "pdf":
      return "PDF 文档";
    case "image":
      return ext !== "" ? `${ext.toUpperCase()} 图片` : "图片";
    case "audio":
      return ext !== "" ? `${ext.toUpperCase()} 音频` : "音频";
    case "video":
      return ext !== "" ? `${ext.toUpperCase()} 视频` : "视频";
    case "archive":
      return "压缩包";
    case "office":
      return ext !== "" ? `${ext.toUpperCase()} 文档` : "办公文档";
    case "code":
      return ext !== "" ? `${ext.toUpperCase()} 代码` : "代码文件";
    case "text":
      return "文本文档";
    default:
      return ext !== "" ? `${ext.toUpperCase()} 文件` : "文件";
  }
}

export function classifyBotDeliverablePath(
  rawPath: string,
  title?: string,
  description?: string,
): BotDeliverableFileCard {
  const cleaned = cleanFileTarget(rawPath);
  const norm = cleaned.replace(/\\/g, "/").replace(/\/+$/, "");
  const fileName = norm.split("/").pop() || cleaned;
  const dot = fileName.lastIndexOf(".");
  const ext = dot > 0 && dot < fileName.length - 1 ? fileName.slice(dot + 1).toLowerCase() : "";

  let kind: BotFileCardKind = "binary";
  if (ext === "md" || ext === "markdown" || ext === "mdx") kind = "markdown";
  else if (ext === "html" || ext === "htm") kind = "html";
  else if (ext === "svg") kind = "svg";
  else if (ext === "csv" || ext === "tsv") kind = "csv";
  else if (ext === "json" || ext === "jsonc") kind = "json";
  else if (ext === "pdf") kind = "pdf";
  else if (IMAGE_EXTS.has(ext)) kind = "image";
  else if (AUDIO_EXTS.has(ext)) kind = "audio";
  else if (VIDEO_EXTS.has(ext)) kind = "video";
  else if (ARCHIVE_EXTS.has(ext)) kind = "archive";
  else if (OFFICE_EXTS.has(ext)) kind = "office";
  else if (CODE_EXTS.has(ext)) kind = "code";
  else if (TEXT_EXTS.has(ext)) kind = "text";

  const cleanTitle = title?.trim();
  const cleanDesc = description?.trim();
  return {
    path: cleaned,
    fileName,
    ext,
    kind,
    ...(cleanTitle && cleanTitle !== "" ? { title: cleanTitle } : {}),
    ...(cleanDesc && cleanDesc !== "" ? { description: cleanDesc } : {}),
  };
}

function safeDecodeUri(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function cleanFileTarget(raw: string): string {
  let target = raw.trim();
  if (target.startsWith("<") && target.endsWith(">")) {
    target = target.slice(1, -1).trim();
  }
  const spaceTitleIdx = target.search(/\s+["']/);
  if (spaceTitleIdx > 0) target = target.slice(0, spaceTitleIdx).trim();

  if (/^pifile:\/\//i.test(target)) {
    const withoutScheme = target.slice("pifile://".length).split("#")[0] ?? "";
    target = safeDecodeUri(withoutScheme);
  } else if (/^file:\/\//i.test(target)) {
    const withoutScheme = target.replace(/^file:\/\/(?:localhost)?/i, "").split("#")[0] ?? "";
    const decoded = safeDecodeUri(withoutScheme);
    target = /^\/[A-Za-z]:[\\/]/.test(decoded) ? decoded.slice(1) : decoded;
  } else {
    target = target.split("#")[0] ?? target;
  }
  // Strip optional `:line` suffix (keeping Windows drive prefix `C:\`).
  const colonLine = /^(.*?):(\d+)(?::\d+)?$/.exec(target);
  if (colonLine?.[1] && !/^[A-Za-z]$/.test(colonLine[1])) {
    target = colonLine[1];
  }
  return target.trim();
}

function isLocalFileTarget(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed === "" || EXTERNAL_URL_RE.test(trimmed) || trimmed.startsWith("//")) return false;
  const cleaned = cleanFileTarget(trimmed);
  if (cleaned === "" || cleaned.includes("://")) return false;
  const norm = cleaned.replace(/\\/g, "/");
  const leaf = norm.split("/").pop() ?? "";
  return /\.[a-zA-Z0-9]{1,8}$/.test(leaf);
}

function isIgnoredInternalPath(rawPath: string, explicitPresent: boolean): boolean {
  const norm = rawPath.replace(/\\/g, "/").trim();
  if (norm === "") return true;
  if (explicitPresent) return false;
  const segments = norm.split("/").filter(Boolean);
  const leaf = (segments[segments.length - 1] ?? "").toLowerCase();
  if (SKIPPED_BASENAMES.has(leaf)) return true;
  if (segments.some((seg) => seg === "node_modules" || seg === ".git" || seg.startsWith("."))) return true;
  if (norm.startsWith("/tmp/")) return true;
  return false;
}

function dedupeKeyForPath(rawPath: string): string {
  const norm = rawPath.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").trim();
  const withoutWorkspace = norm.startsWith("/workspace/") ? norm.slice("/workspace/".length) : norm;
  return withoutWorkspace.toLowerCase();
}

export function extractBotTurnDeliverables(
  group: ReadonlyArray<{ readonly toolCalls?: readonly unknown[] }>,
  finalProse: string,
): readonly BotDeliverableFileCard[] | undefined {
  const byKey = new Map<string, BotDeliverableFileCard>();

  const upsert = (rawPath: string, opts: { title?: string; description?: string; explicit?: boolean } = {}) => {
    const cleaned = cleanFileTarget(rawPath);
    if (cleaned === "" || isIgnoredInternalPath(cleaned, opts.explicit === true)) return;
    const card = classifyBotDeliverablePath(cleaned, opts.title, opts.description);
    const key = dedupeKeyForPath(card.path);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, card);
      return;
    }
    byKey.set(key, {
      ...existing,
      // Prefer richer explicit path (e.g. `/workspace/...` over bare name) and explicit metadata.
      path: opts.explicit || card.path.length > existing.path.length ? card.path : existing.path,
      ...(card.title ? { title: card.title } : existing.title ? { title: existing.title } : {}),
      ...(card.description ? { description: card.description } : existing.description ? { description: existing.description } : {}),
    });
  };

  for (const msg of group) {
    for (const rawCall of msg.toolCalls ?? []) {
      if (typeof rawCall !== "object" || rawCall === null) continue;
      const call = rawCall as {
        name?: unknown;
        args?: Record<string, unknown>;
        isError?: unknown;
        running?: unknown;
      };
      if (call.isError === true || call.running === true) continue;
      const name = typeof call.name === "string" ? call.name : "";
      const args = call.args && typeof call.args === "object" ? call.args : undefined;
      if (!args) continue;

      if (name === "bot_present_file" && typeof args.path === "string") {
        upsert(args.path, {
          title: typeof args.title === "string" ? args.title : undefined,
          description: typeof args.description === "string" ? args.description : undefined,
          explicit: true,
        });
      } else if ((name === "write" || name === "edit") && typeof args.path === "string") {
        upsert(args.path);
      } else if (name === "copy_from_box") {
        const target = typeof args.localPath === "string" && args.localPath.trim() !== ""
          ? args.localPath
          : typeof args.boxPath === "string"
            ? args.boxPath
            : "";
        if (target !== "") upsert(target, { explicit: true });
      }
    }
  }

  // Scan final assistant prose (outside fenced code blocks) for local/box links & images.
  const proseParts = finalProse.split(/(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$))/);
  for (let idx = 0; idx < proseParts.length; idx += 2) {
    const chunk = proseParts[idx] ?? "";
    if (chunk === "") continue;

    MARKDOWN_LINK_OR_IMG_RE.lastIndex = 0;
    let linkMatch: RegExpExecArray | null;
    while ((linkMatch = MARKDOWN_LINK_OR_IMG_RE.exec(chunk)) !== null) {
      const label = (linkMatch[2] ?? "").trim();
      const target = (linkMatch[3] ?? "").trim();
      if (!isLocalFileTarget(target)) continue;
      const cleaned = cleanFileTarget(target);
      const niceTitle = label !== "" && label !== cleaned && !label.includes("/") ? label : undefined;
      upsert(cleaned, { title: niceTitle, explicit: true });
    }

    BOX_PATH_TOKEN_RE.lastIndex = 0;
    let boxMatch: RegExpExecArray | null;
    while ((boxMatch = BOX_PATH_TOKEN_RE.exec(chunk)) !== null) {
      const token = boxMatch[1];
      if (token) upsert(token);
    }
  }

  return byKey.size > 0 ? [...byKey.values()].slice(0, 12) : undefined;
}

/** Remove local/box `![alt](path)` image syntax so `<Markdown>` doesn't render broken `pifile://` `<img>` tags. */
export function stripLocalMarkdownImages(markdown: string): string {
  if (!markdown.includes("![")) return markdown;
  const parts = markdown.split(/(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`)/);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      LOCAL_MD_IMAGE_RE.lastIndex = 0;
      return part.replace(LOCAL_MD_IMAGE_RE, (full, _alt: string, target: string) =>
        isLocalFileTarget(target) ? "" : full,
      );
    })
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function parseCsvPreviewRows(raw: string, maxRows = 200): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const delimiter = raw.includes("\t") && !raw.includes(",") ? "\t" : ",";

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '"' && raw[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && raw[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim() !== "")) {
        rows.push(row);
        if (rows.length >= maxRows) return rows;
      }
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== "") && rows.length < maxRows) {
    rows.push(row);
  }
  return rows;
}
