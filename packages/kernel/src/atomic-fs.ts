/**
 * Race-safe atomic file persistence (`writeFileAtomic` / `writeJsonAtomic`).
 *
 * Writes into a sibling temporary file qualified by `(process.pid, threadId, monotonicSeq)`
 * inside `dirname(filePath)`, then atomically renames into place (with brief Windows
 * `EPERM`/`EACCES` retry backoff and safe fallback when an open reader blocks rename).
 * On any failure, unlinks the temporary file before rethrowing so failed writes never
 * leak stray `.tmp` artifacts.
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { threadId } from "node:worker_threads";

let atomicWriteSeq = 0;
const WIN32_RENAME_BACKOFF_MS = [5, 10, 20, 40] as const;
const SYNC_SLEEP_ARRAY =
  typeof SharedArrayBuffer === "function" ? new Int32Array(new SharedArrayBuffer(4)) : null;

export interface WriteFileAtomicOptions {
  /** Optional POSIX file mode (for example `0o600` for secrets or private memory files). */
  mode?: number;
}

export interface WriteJsonAtomicOptions extends WriteFileAtomicOptions {
  /** JSON indentation width in spaces. Default `2`. */
  spaces?: number;
  /** Whether to append a trailing newline. Default `true`. */
  trailingNewline?: boolean;
}

function writeDirect(
  targetPath: string,
  content: string | Uint8Array,
  mode: number | undefined,
): void {
  if (typeof content === "string") {
    writeFileSync(targetPath, content, mode === undefined ? "utf8" : { encoding: "utf8", mode });
  } else {
    writeFileSync(targetPath, content, mode === undefined ? undefined : { mode });
  }
}

function isWin32ShareConflict(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code = (error as { code?: unknown }).code;
  return code === "EPERM" || code === "EACCES";
}

function sleepSyncMs(ms: number): void {
  if (SYNC_SLEEP_ARRAY !== null) {
    Atomics.wait(SYNC_SLEEP_ARRAY, 0, 0, ms);
    return;
  }
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // Fallback spin when SharedArrayBuffer is unavailable.
  }
}

/**
 * Atomically write UTF-8 text or raw bytes (`Uint8Array` / `Buffer`) to `filePath`.
 * Creates missing parent directories automatically and cleans up the temp file on error.
 */
export function writeFileAtomic(
  filePath: string,
  content: string | Uint8Array,
  options?: WriteFileAtomicOptions,
): void {
  mkdirSync(dirname(filePath), { recursive: true });
  atomicWriteSeq += 1;
  const tempPath = `${filePath}.${process.pid}.${threadId}.${atomicWriteSeq}.tmp`;
  const mode = options?.mode;
  try {
    writeDirect(tempPath, content, mode);
    try {
      renameSync(tempPath, filePath);
    } catch (renameError) {
      if (process.platform !== "win32" || !isWin32ShareConflict(renameError)) {
        throw renameError;
      }
      let renamed = false;
      for (const delayMs of WIN32_RENAME_BACKOFF_MS) {
        sleepSyncMs(delayMs);
        try {
          renameSync(tempPath, filePath);
          renamed = true;
          break;
        } catch (retryError) {
          if (!isWin32ShareConflict(retryError)) {
            throw retryError;
          }
        }
      }
      if (!renamed) {
        writeDirect(filePath, content, mode);
        rmSync(tempPath, { force: true });
      }
    }
  } catch (error) {
    try {
      rmSync(tempPath, { force: true });
    } catch {
      // Preserve the original write/rename failure.
    }
    throw error;
  }
}

/**
 * Atomically serialize `value` as formatted JSON and replace `filePath`.
 */
export function writeJsonAtomic(
  filePath: string,
  value: unknown,
  options?: WriteJsonAtomicOptions,
): void {
  const spaces = options?.spaces ?? 2;
  const trailingNewline = options?.trailingNewline ?? true;
  const json = JSON.stringify(value, null, spaces);
  const payload = trailingNewline ? `${json}\n` : json;
  writeFileAtomic(filePath, payload, options?.mode === undefined ? undefined : { mode: options.mode });
}
