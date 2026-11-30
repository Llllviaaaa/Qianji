/**
 * JSON-RPC 2.0 `bot.files.*` endpoints & ticketed loopback preview stream
 * (`packages/host/src/bot/bot-files-rpc.ts`).
 */
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, join } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import {
  ErrorCode,
  type BotFileExportLocalResult,
  type BotFileLocation,
  type BotFileReadResult,
  type BotFileStageUploadResult,
} from "@qianji/protocol";
import { RpcError } from "@qianji/rpc";
import {
  boundWebServerPort,
  classifyBotFile,
  isBoxAbsolutePath,
  isWindowsOrUncPath,
  MEDIA_PREVIEW_KINDS,
  readLocalTextChunk,
  readStreamToBuffer,
  sanitizeUploadFileName,
  TEXT_PREVIEW_KINDS,
  toBoxPath,
  toLocalCandidate,
  type BotFileMeta,
} from "./bot-files-helpers.ts";
import { openLocalVerifiedReadStream, writeStreamAtomicVerified } from "./computer/file-transfer.ts";
import { LocalPathGuardError, resolveLocalReadPath } from "./computer/local-path-guard.ts";
import type { RemoteBox } from "./computer/remote-box.ts";
import type { BotStateStore } from "./store.ts";

export { classifyBotFile };

const BOT_FILES_PREFIX = "/bot-files";
const MAX_TEXT_READ_BYTES = 512 * 1024;
const MAX_INLINE_MEDIA_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_INLINE_BYTES = 12 * 1024 * 1024;
const MAX_STAGE_UPLOAD_BYTES = 32 * 1024 * 1024;
const MAX_EXPORT_BYTES = 128 * 1024 * 1024;
const TICKET_TTL_MS = 30 * 60_000;
const MAX_TICKETS = 256;

interface PreviewTicketEntry {
  readonly location: BotFileLocation;
  readonly resolvedPath: string;
  readonly mimeType: string;
  readonly fileName: string;
  readonly expiresAt: number;
}

function rethrowBotFileError(err: unknown): never {
  if (err instanceof RpcError) throw err;
  if (err instanceof LocalPathGuardError) {
    throw new RpcError(ErrorCode.InvalidParams, err.message);
  }
  throw new RpcError(ErrorCode.InternalError, err instanceof Error ? err.message : String(err));
}

async function resolveActiveBox(store: BotStateStore, rawPath: string): Promise<RemoteBox | null> {
  const current = store.computer.getActiveBox();
  if (current) return current;
  if (!isWindowsOrUncPath(rawPath) && (isBoxAbsolutePath(rawPath) || !rawPath.startsWith("/"))) {
    await store.computer.getSnapshot().catch(() => null);
    return store.computer.getActiveBox();
  }
  return null;
}

export function registerBotFilesRpc(rpcCtx: Context, store: BotStateStore): void {
  const tickets = new Map<string, PreviewTicketEntry>();

  const pruneTickets = (now = Date.now()) => {
    for (const [key, entry] of tickets) {
      if (entry.expiresAt <= now) tickets.delete(key);
    }
    while (tickets.size > MAX_TICKETS) {
      const oldest = tickets.keys().next().value;
      if (oldest === undefined) break;
      tickets.delete(oldest);
    }
  };

  const mintPreviewUrl = (entry: Omit<PreviewTicketEntry, "expiresAt">): string | null => {
    const port = boundWebServerPort(rpcCtx.get("webServer"));
    if (port === null) return null;
    pruneTickets();
    const ticket = randomBytes(18).toString("base64url");
    tickets.set(ticket, { ...entry, expiresAt: Date.now() + TICKET_TTL_MS });
    return `http://127.0.0.1:${port}${BOT_FILES_PREFIX}/${ticket}/${encodeURIComponent(entry.fileName)}`;
  };

  const serveBotFileRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
      res.end("method not allowed");
      return;
    }
    const pathname = new URL(req.url ?? "/", "http://harness.internal").pathname;
    const ticket = pathname.slice(BOT_FILES_PREFIX.length).replace(/^\/+/, "").split("/")[0] ?? "";
    const entry = tickets.get(ticket);
    if (!entry || entry.expiresAt <= Date.now()) {
      tickets.delete(ticket);
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("not found");
      return;
    }
    const headers: Record<string, string | number> = {
      "content-type": entry.mimeType,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    };

    try {
      if (entry.location === "local") {
        const st = await stat(entry.resolvedPath);
        if (!st.isFile()) {
          res.writeHead(404);
          res.end();
          return;
        }
        headers["content-length"] = st.size;
        res.writeHead(200, headers);
        if (req.method === "HEAD") {
          res.end();
          return;
        }
        createReadStream(entry.resolvedPath).pipe(res);
        return;
      }

      const activeBox = store.computer.getActiveBox();
      if (!activeBox) {
        res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
        res.end("bot box offline");
        return;
      }
      res.writeHead(200, headers);
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      for await (const chunk of activeBox.openDownloadStream(entry.resolvedPath, { maxBytes: MAX_EXPORT_BYTES })) {
        res.write(chunk);
      }
      res.end();
    } catch {
      if (!res.headersSent) res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("not found");
    }
  };

  rpcCtx.inject(["webServer"], (innerCtx) => {
    innerCtx.effect(
      () =>
        innerCtx.webServer.register({
          kind: "prefix",
          path: BOT_FILES_PREFIX,
          handler: serveBotFileRequest,
        }),
      "bot-files: /bot-files loopback preview stream",
    );
  });

  const readFromBox = async (
    box: RemoteBox,
    rawPath: string,
    meta: BotFileMeta,
    maxBytes: number,
  ): Promise<BotFileReadResult> => {
    const resolvedPath = toBoxPath(rawPath);
    const previewUrl = mintPreviewUrl({
      location: "box",
      resolvedPath,
      mimeType: meta.mimeType,
      fileName: meta.fileName,
    });
    if (TEXT_PREVIEW_KINDS.has(meta.kind)) {
      const res = await box.readFile(resolvedPath, { limit: maxBytes });
      return {
        path: rawPath,
        resolvedPath,
        location: "box",
        ...meta,
        size: res.size,
        truncated: res.truncated,
        isBinary: false,
        text: res.content,
        previewUrl,
      };
    }
    if (MEDIA_PREVIEW_KINDS.has(meta.kind)) {
      const inlineCap = meta.kind === "video" ? MAX_VIDEO_INLINE_BYTES : MAX_INLINE_MEDIA_BYTES;
      const shouldInline = meta.kind !== "video" || previewUrl === null;
      let dataBase64: string | undefined;
      let size = 0;
      if (shouldInline) {
        try {
          const buf = await readStreamToBuffer(box.openDownloadStream(resolvedPath, { maxBytes: inlineCap }), inlineCap);
          size = buf.length;
          dataBase64 = buf.toString("base64");
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const isOverLimit = /exceeds (?:transfer|preview byte) limit/i.test(msg);
          if (!isOverLimit || previewUrl === null) throw err;
        }
      } else {
        // Verify video exists inside box before minting a box stream ticket; otherwise allow local fallback.
        const probe = await box.readFile(resolvedPath, { limit: 1 });
        size = probe.size;
      }
      return {
        path: rawPath,
        resolvedPath,
        location: "box",
        ...meta,
        size,
        truncated: false,
        isBinary: true,
        ...(dataBase64 ? { dataBase64 } : {}),
        previewUrl,
      };
    }
    const probe = await box.readFile(resolvedPath, { limit: 64 });
    return {
      path: rawPath,
      resolvedPath,
      location: "box",
      ...meta,
      size: probe.size,
      truncated: false,
      isBinary: true,
      previewUrl,
    };
  };

  const readFromLocal = async (
    rawPath: string,
    meta: BotFileMeta,
    maxBytes: number,
  ): Promise<BotFileReadResult> => {
    const candidate = toLocalCandidate(rawPath, store.botWorkspaceDir);
    const resolvedPath = await resolveLocalReadPath({
      root: store.botWorkspaceDir,
      dataDir: store.dataDir,
      path: candidate,
    });
    const st = await stat(resolvedPath);
    if (!st.isFile()) throw new RpcError(ErrorCode.InvalidParams, `Target is not a regular file: ${rawPath}`);
    const previewUrl = mintPreviewUrl({
      location: "local",
      resolvedPath,
      mimeType: meta.mimeType,
      fileName: meta.fileName,
    });
    if (TEXT_PREVIEW_KINDS.has(meta.kind)) {
      const textRes = await readLocalTextChunk(resolvedPath, maxBytes);
      return {
        path: rawPath,
        resolvedPath,
        location: "local",
        ...meta,
        size: textRes.size,
        truncated: textRes.truncated,
        isBinary: false,
        text: textRes.content,
        previewUrl,
      };
    }
    if (MEDIA_PREVIEW_KINDS.has(meta.kind)) {
      const inlineCap = meta.kind === "video" ? MAX_VIDEO_INLINE_BYTES : MAX_INLINE_MEDIA_BYTES;
      const shouldInline = st.size <= inlineCap && (meta.kind !== "video" || previewUrl === null);
      const dataBase64 = shouldInline ? (await readFile(resolvedPath)).toString("base64") : undefined;
      return {
        path: rawPath,
        resolvedPath,
        location: "local",
        ...meta,
        size: st.size,
        truncated: false,
        isBinary: true,
        ...(dataBase64 ? { dataBase64 } : {}),
        previewUrl,
      };
    }
    return { path: rawPath, resolvedPath, location: "local", ...meta, size: st.size, truncated: false, isBinary: true, previewUrl };
  };

  rpcCtx.rpc.method("bot.files.read", async (raw): Promise<BotFileReadResult> => {
    try {
      const p = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
      const rawPath = typeof p.path === "string" ? p.path.trim() : "";
      if (rawPath === "") throw new RpcError(ErrorCode.InvalidParams, "path must be a non-empty string");
      const maxBytes =
        typeof p.maxBytes === "number" && Number.isFinite(p.maxBytes)
          ? Math.max(1024, Math.min(2 * 1024 * 1024, Math.round(p.maxBytes)))
          : MAX_TEXT_READ_BYTES;
      const meta = classifyBotFile(rawPath);
      const preferLocal =
        isWindowsOrUncPath(rawPath) ||
        rawPath.toLowerCase().startsWith(store.botWorkspaceDir.replace(/\\/g, "/").toLowerCase());

      if (preferLocal) return await readFromLocal(rawPath, meta, maxBytes);

      const activeBox = await resolveActiveBox(store, rawPath);
      if (activeBox) {
        try {
          return await readFromBox(activeBox, rawPath, meta, maxBytes);
        } catch (boxErr) {
          try {
            return await readFromLocal(rawPath, meta, maxBytes);
          } catch (localErr) {
            if (localErr instanceof LocalPathGuardError) throw localErr;
            throw boxErr;
          }
        }
      }
      return await readFromLocal(rawPath, meta, maxBytes);
    } catch (err) {
      rethrowBotFileError(err);
    }
  });

  rpcCtx.rpc.method("bot.files.stageUpload", async (raw): Promise<BotFileStageUploadResult> => {
    try {
      const p = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
      const rawName = typeof p.fileName === "string" ? p.fileName.trim() : "";
      const rawMime = typeof p.mimeType === "string" && p.mimeType.trim() !== "" ? p.mimeType.trim() : "application/octet-stream";
      const dataBase64 = typeof p.dataBase64 === "string" ? p.dataBase64.trim() : "";
      if (rawName === "") throw new RpcError(ErrorCode.InvalidParams, "fileName must be a non-empty string");
      if (dataBase64 === "") throw new RpcError(ErrorCode.InvalidParams, "dataBase64 must be a non-empty string");

      const bytes = Buffer.from(dataBase64, "base64");
      if (bytes.length > MAX_STAGE_UPLOAD_BYTES) {
        throw new RpcError(ErrorCode.InvalidParams, `File exceeds ${MAX_STAGE_UPLOAD_BYTES / (1024 * 1024)} MB upload limit`);
      }

      const safeName = sanitizeUploadFileName(rawName);
      const stampedName = `${Date.now()}-${safeName}`;
      const localUploadsDir = join(store.botWorkspaceDir, "uploads");
      await mkdir(localUploadsDir, { recursive: true });
      const localPath = join(localUploadsDir, stampedName);
      await writeStreamAtomicVerified(
        localPath,
        (async function* () {
          yield bytes;
        })(),
        { expectedBytes: bytes.length },
      );

      let primaryPath = localPath;
      const activeBox = await resolveActiveBox(store, "/workspace/uploads");
      if (activeBox) {
        const boxTarget = `/workspace/uploads/${stampedName}`;
        try {
          await activeBox.uploadFileStream(
            boxTarget,
            (async function* () {
              yield bytes;
            })(),
            { expectedBytes: bytes.length },
          );
          primaryPath = boxTarget;
        } catch {
          // Keep localPath if box upload fails.
        }
      }
      return { path: primaryPath, localPath, fileName: safeName, mimeType: rawMime, size: bytes.length };
    } catch (err) {
      rethrowBotFileError(err);
    }
  });

  rpcCtx.rpc.method("bot.files.exportLocal", async (raw): Promise<BotFileExportLocalResult> => {
    try {
      const p = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
      const rawPath = typeof p.path === "string" ? p.path.trim() : "";
      const rawDest = typeof p.destPath === "string" && p.destPath.trim() !== "" ? p.destPath.trim() : undefined;
      if (rawPath === "") throw new RpcError(ErrorCode.InvalidParams, "path must be a non-empty string");

      const meta = classifyBotFile(rawPath);
      const safeFileName = sanitizeUploadFileName(meta.fileName);
      const resolveValidatedDest = (targetDest: string) =>
        resolveLocalReadPath({ root: store.botWorkspaceDir, dataDir: store.dataDir, path: targetDest });

      const activeBox = isWindowsOrUncPath(rawPath) ? null : await resolveActiveBox(store, rawPath);
      if (activeBox) {
        const boxPath = toBoxPath(rawPath);
        const destPath = rawDest
          ? await resolveValidatedDest(rawDest)
          : join(store.botWorkspaceDir, "exports", safeFileName);
        try {
          const written = await writeStreamAtomicVerified(
            destPath,
            activeBox.openDownloadStream(boxPath, { maxBytes: MAX_EXPORT_BYTES }),
          );
          return { localPath: destPath, fileName: basename(destPath), bytes: written.bytes };
        } catch (boxErr) {
          if (boxErr instanceof LocalPathGuardError) throw boxErr;
        }
      }

      const sourceLocal = await resolveLocalReadPath({
        root: store.botWorkspaceDir,
        dataDir: store.dataDir,
        path: toLocalCandidate(rawPath, store.botWorkspaceDir),
      });
      const st = await stat(sourceLocal);
      if (!st.isFile()) throw new RpcError(ErrorCode.InvalidParams, `Target is not a regular file: ${rawPath}`);
      if (!rawDest) return { localPath: sourceLocal, fileName: basename(sourceLocal), bytes: st.size };
      const destPath = await resolveValidatedDest(rawDest);
      const written = await writeStreamAtomicVerified(
        destPath,
        openLocalVerifiedReadStream(sourceLocal, { maxBytes: MAX_EXPORT_BYTES }),
      );
      return { localPath: destPath, fileName: basename(destPath), bytes: written.bytes };
    } catch (err) {
      rethrowBotFileError(err);
    }
  });
}
