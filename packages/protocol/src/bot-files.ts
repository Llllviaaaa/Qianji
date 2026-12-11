/**
 * Wire protocol contracts for Bot deliverable file cards, in-Bot rich preview,
 * rich-media upload staging, and host export (`packages/protocol/src/bot-files.ts`).
 */

export type BotFileCardKind =
  | "markdown"
  | "html"
  | "svg"
  | "csv"
  | "json"
  | "code"
  | "text"
  | "image"
  | "pdf"
  | "audio"
  | "video"
  | "archive"
  | "office"
  | "binary";

export type BotFileLocation = "box" | "local";

export interface BotDeliverableFileCard {
  readonly path: string;
  readonly fileName: string;
  readonly ext: string;
  readonly kind: BotFileCardKind;
  readonly title?: string;
  readonly description?: string;
  readonly sizeBytes?: number;
}

export interface BotFileReadParams {
  path: string;
  maxBytes?: number;
}

export interface BotFileReadResult {
  readonly path: string;
  readonly resolvedPath: string;
  readonly location: BotFileLocation;
  readonly fileName: string;
  readonly ext: string;
  readonly mimeType: string;
  readonly kind: BotFileCardKind;
  readonly size: number;
  readonly truncated: boolean;
  readonly isBinary: boolean;
  readonly text?: string;
  readonly dataBase64?: string;
  /** Capability-authenticated loopback HTTP URL when Host `webServer` is mounted. */
  readonly previewUrl?: string | null;
}

export interface BotFileStageUploadParams {
  fileName: string;
  mimeType: string;
  /** Base64-encoded file bytes (`<= 32 MB`). */
  dataBase64: string;
}

export interface BotFileStageUploadResult {
  /** Primary path Bot tools should read (`/workspace/uploads/...` when `box` is running, else local path). */
  readonly path: string;
  /** Host mirror path under `<botWorkspaceDir>/uploads/...` so preview works even while `box` sleeps. */
  readonly localPath: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly size: number;
}

export interface BotFileExportLocalParams {
  path: string;
  /** Optional target file path on the local host; omits to materialize into `<botWorkspaceDir>/exports/`. */
  destPath?: string;
}

export interface BotFileExportLocalResult {
  readonly localPath: string;
  readonly fileName: string;
  readonly bytes: number;
}

export interface BotFilesRpcMethodMap {
  "bot.files.read": { params: BotFileReadParams; result: BotFileReadResult };
  "bot.files.stageUpload": { params: BotFileStageUploadParams; result: BotFileStageUploadResult };
  "bot.files.exportLocal": { params: BotFileExportLocalParams; result: BotFileExportLocalResult };
}

const BOT_FILE_EXTENSIONS: ReadonlyArray<readonly [BotFileCardKind, readonly string[]]> = [
  ["markdown", ["md", "markdown", "mdx"]],
  ["html", ["html", "htm"]],
  ["svg", ["svg"]],
  ["csv", ["csv", "tsv"]],
  ["json", ["json", "jsonc"]],
  ["pdf", ["pdf"]],
  ["image", ["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "ico"]],
  ["audio", ["mp3", "wav", "m4a", "ogg", "flac", "aac"]],
  ["video", ["mp4", "webm", "mov", "mkv"]],
  ["archive", ["zip", "tar", "gz", "tgz", "7z", "rar"]],
  ["office", ["doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp"]],
  ["code", [
    "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rs", "go", "java", "kt", "c", "cpp", "h", "hpp",
    "cs", "rb", "php", "swift", "css", "scss", "less", "sql", "sh", "bash", "zsh", "ps1", "bat",
    "yaml", "yml", "toml", "xml", "ini", "cfg", "conf", "env", "vue", "svelte", "dockerfile",
  ]],
  ["text", ["txt", "log", "rtf", "srt", "vtt"]],
];

const BOT_FILE_KIND_BY_EXTENSION = new Map(
  BOT_FILE_EXTENSIONS.flatMap(([kind, extensions]) => extensions.map((ext) => [ext, kind] as const)),
);

/** Card kind for a lower-case file extension without its dot; the Host and the renderer must agree on it. */
export function botFileKind(ext: string): BotFileCardKind {
  return BOT_FILE_KIND_BY_EXTENSION.get(ext) ?? "binary";
}
