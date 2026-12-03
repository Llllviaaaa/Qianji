/**
 * Race-safe atomic file persistence (`writeFileAtomic` / `writeJsonAtomic`).
 *
 * Writes into a sibling temporary file qualified by `(process.pid, monotonicSeq)`
 * inside `dirname(filePath)`, then atomically renames into place. On any write
 * or rename failure, unlinks the temporary file before rethrowing so failed
 * writes never leak stray `.tmp` artifacts.
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

let atomicWriteSeq = 0;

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
  const tempPath = `${filePath}.${process.pid}.${atomicWriteSeq}.tmp`;
  const mode = options?.mode;
  try {
    if (typeof content === "string") {
      writeFileSync(tempPath, content, mode === undefined ? "utf8" : { encoding: "utf8", mode });
    } else {
      writeFileSync(tempPath, content, mode === undefined ? undefined : { mode });
    }
    renameSync(tempPath, filePath);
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
