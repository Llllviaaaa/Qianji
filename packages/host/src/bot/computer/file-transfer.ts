/**
 * Bounded-memory chunked streaming file transfer with dirty-read detection,
 * `.part` staging, streaming SHA-256 verification, and atomic rename commit
 * (`packages/host/src/bot/computer/file-transfer.ts`).
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdir, open, rename, unlink } from "node:fs/promises";
import { dirname } from "node:path";

export const DEFAULT_TRANSFER_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MiB
const HASH_READ_BUFFER_BYTES = 1024 * 1024;

export interface StreamTransferBox {
  openDownloadStream(path: string, opts?: { maxBytes?: number; signal?: AbortSignal }): AsyncIterable<Uint8Array>;
  uploadFileStream(
    path: string,
    chunks: AsyncIterable<Uint8Array>,
    opts?: { expectedBytes?: number; signal?: AbortSignal },
  ): Promise<{ bytes: number; sha256: string }>;
}

export async function streamFileSha256(filePath: string): Promise<{ bytes: number; sha256: string }> {
  const handle = await open(filePath, "r");
  try {
    const st = await handle.stat();
    if (!st.isFile()) throw new Error(`Not a regular file: ${filePath}`);
    const hash = createHash("sha256");
    const buf = Buffer.allocUnsafe(Math.min(HASH_READ_BUFFER_BYTES, Math.max(1, st.size)));
    let total = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buf, 0, buf.length, null);
      if (bytesRead === 0) break;
      hash.update(buf.subarray(0, bytesRead));
      total += bytesRead;
    }
    return { bytes: total, sha256: hash.digest("hex") };
  } finally {
    await handle.close();
  }
}

/**
 * Streams a local file in bounded chunks while asserting `[dev, ino, size, mtimeMs]`
 * remains unchanged across reads so mid-transfer edits fail instead of producing a torn copy.
 */
export async function* openLocalVerifiedReadStream(
  filePath: string,
  options: {
    chunkBytes?: number;
    maxBytes?: number;
    signal?: AbortSignal;
    onAfterChunk?: () => Promise<void> | void;
  } = {},
): AsyncIterable<Uint8Array> {
  const chunkSize = Math.max(1024, Math.min(8 * 1024 * 1024, options.chunkBytes ?? DEFAULT_TRANSFER_CHUNK_BYTES));
  const maxBytes = options.maxBytes ?? Number.POSITIVE_INFINITY;
  options.signal?.throwIfAborted();

  const handle = await open(filePath, "r");
  try {
    const initial = await handle.stat();
    if (!initial.isFile()) throw new Error(`Not a regular file: ${filePath}`);
    if (Number.isFinite(maxBytes) && initial.size > maxBytes) {
      throw new Error(`File ${filePath} exceeds transfer limit (${initial.size} > ${maxBytes})`);
    }
    const baseline = {
      dev: initial.dev,
      ino: initial.ino,
      size: initial.size,
      mtimeMs: Math.trunc(initial.mtimeMs),
    };

    let offset = 0;
    const buffer = Buffer.allocUnsafe(Math.min(chunkSize, Math.max(1, initial.size)));
    while (offset < baseline.size) {
      options.signal?.throwIfAborted();
      const cur = await handle.stat();
      if (
        cur.dev !== baseline.dev ||
        cur.ino !== baseline.ino ||
        cur.size !== baseline.size ||
        Math.trunc(cur.mtimeMs) !== baseline.mtimeMs
      ) {
        throw new Error(`Source file modified during transfer: ${filePath}`);
      }
      const toRead = Math.min(buffer.length, baseline.size - offset);
      const { bytesRead } = await handle.read(buffer, 0, toRead, offset);
      if (bytesRead <= 0) break;
      offset += bytesRead;
      yield Uint8Array.from(buffer.subarray(0, bytesRead));
      if (options.onAfterChunk) await options.onAfterChunk();
    }

    // Re-verify once after final chunk so a concurrent truncation/append at the tail is caught.
    const finalStat = await handle.stat();
    if (
      finalStat.dev !== baseline.dev ||
      finalStat.ino !== baseline.ino ||
      finalStat.size !== baseline.size ||
      Math.trunc(finalStat.mtimeMs) !== baseline.mtimeMs
    ) {
      throw new Error(`Source file modified during transfer: ${filePath}`);
    }
  } finally {
    await handle.close();
  }
}

/**
 * Writes an async stream of chunks into `<target>.part.<rand>`, verifies total bytes and
 * SHA-256 against expected values when supplied, and commits via atomic `rename`.
 */
export async function writeStreamAtomicVerified(
  targetPath: string,
  chunks: AsyncIterable<Uint8Array>,
  options: {
    expectedBytes?: number;
    expectedSha256?: string;
    signal?: AbortSignal;
  } = {},
): Promise<{ bytes: number; sha256: string }> {
  await mkdir(dirname(targetPath), { recursive: true });
  const partPath = `${targetPath}.part.${process.pid}.${randomBytes(6).toString("hex")}`;
  const hash = createHash("sha256");
  let total = 0;
  let committed = false;

  const handle = await open(partPath, "w");
  try {
    for await (const rawChunk of chunks) {
      options.signal?.throwIfAborted();
      if (rawChunk.byteLength === 0) continue;
      const buf = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
      let written = 0;
      while (written < buf.length) {
        const { bytesWritten } = await handle.write(buf, written, buf.length - written, null);
        if (bytesWritten <= 0) throw new Error("Short write during atomic file staging");
        written += bytesWritten;
      }
      hash.update(buf);
      total += buf.length;
    }
    await handle.close();

    const actualSha256 = hash.digest("hex");
    if (options.expectedBytes !== undefined && total !== options.expectedBytes) {
      throw new Error(`Transfer size mismatch: expected ${options.expectedBytes}, received ${total}`);
    }
    if (options.expectedSha256 !== undefined && actualSha256 !== options.expectedSha256) {
      throw new Error(`Transfer SHA-256 mismatch: expected ${options.expectedSha256}, received ${actualSha256}`);
    }

    await rename(partPath, targetPath);
    committed = true;
    return { bytes: total, sha256: actualSha256 };
  } finally {
    await handle.close().catch(() => undefined);
    if (!committed) {
      await unlink(partPath).catch(() => undefined);
    }
  }
}

export async function streamTransferBetweenBoxes(params: {
  source: StreamTransferBox;
  sourcePath: string;
  dest: StreamTransferBox;
  destPath: string;
  maxBytes?: number;
  signal?: AbortSignal;
}): Promise<{ bytes: number; sha256: string }> {
  const { source, sourcePath, dest, destPath, maxBytes, signal } = params;
  const sourceHash = createHash("sha256");
  let sourceBytes = 0;

  async function* meteredSource(): AsyncIterable<Uint8Array> {
    for await (const chunk of source.openDownloadStream(sourcePath, { maxBytes, signal })) {
      signal?.throwIfAborted();
      sourceHash.update(chunk);
      sourceBytes += chunk.byteLength;
      yield chunk;
    }
  }

  const destResult = await dest.uploadFileStream(destPath, meteredSource(), { signal });
  const expectedSha = sourceHash.digest("hex");
  if (destResult.bytes !== sourceBytes || destResult.sha256 !== expectedSha) {
    throw new Error(
      `End-to-end transfer verification failed: source=(${sourceBytes}, ${expectedSha}) dest=(${destResult.bytes}, ${destResult.sha256})`,
    );
  }
  return destResult;
}
