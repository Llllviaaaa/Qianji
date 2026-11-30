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
