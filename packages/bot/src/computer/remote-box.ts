/**
 * Unified `SandBox` interface & `RemoteBox` client speaking to either the local
 * Docker `box` gateway or a remote `ExecutionNode` (`packages/host/src/bot/computer/remote-box.ts`).
 */
import { createHash, randomBytes } from "node:crypto";
import type { StreamTransferBox } from "./file-transfer.ts";

export interface BoxExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface BoxReadFileResult {
  content: string;
  truncated: boolean;
  size: number;
}

export interface BoxDirEntry {
  name: string;
  kind: "file" | "dir";
  size: number;
}

export interface BoxScreenshotResult {
  mimeType: string;
  dataBase64: string;
  width: number;
  height: number;
}

export interface BoxWindowEntry {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BoxGuiActionInput {
  action: "click" | "double_click" | "move" | "drag" | "scroll" | "type" | "key";
  x?: number;
  y?: number;
  endX?: number;
  endY?: number;
  deltaY?: number;
  button?: "left" | "middle" | "right";
  text?: string;
  key?: string;
}

export interface SandBox extends StreamTransferBox {
  exec(command: string, opts?: { cwd?: string; timeoutMs?: number; signal?: AbortSignal }): Promise<BoxExecResult>;
  readFile(path: string, opts?: { offset?: number; limit?: number; signal?: AbortSignal }): Promise<BoxReadFileResult>;
  writeFile(path: string, content: string, opts?: { signal?: AbortSignal }): Promise<void>;
  listDir(path: string, opts?: { signal?: AbortSignal }): Promise<BoxDirEntry[]>;
}

function encodeVarint(value: number | bigint): Buffer {
  let n = BigInt(value);
  const out: number[] = [];
  while (n >= 0x80n) {
    out.push(Number((n & 0x7fn) | 0x80n));
    n >>= 7n;
  }
  out.push(Number(n));
  return Buffer.from(out);
}

function decodeVarint(buf: Uint8Array, startOffset: number): { value: bigint; offset: number } {
  let result = 0n;
  let shift = 0n;
  let pos = startOffset;
  while (pos < buf.length) {
    const byte = buf[pos] ?? 0;
    pos += 1;
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value: result, offset: pos };
    shift += 7n;
    if (shift > 64n) throw new Error("Invalid protobuf varint");
  }
  throw new Error("Truncated protobuf varint");
}

function encodeStringField(fieldNumber: number, text: string): Buffer {
  const bytes = Buffer.from(text, "utf8");
  return Buffer.concat([encodeVarint((fieldNumber << 3) | 2), encodeVarint(bytes.length), bytes]);
}

function parseConnectExportPayload(payload: Uint8Array): Uint8Array | undefined {
  let offset = 0;
  let chunk: Uint8Array | undefined;
  while (offset < payload.length) {
    const tag = decodeVarint(payload, offset);
    offset = tag.offset;
    const fieldNumber = Number(tag.value >> 3n);
    const wireType = Number(tag.value & 7n);
    if (wireType === 2) {
      const len = decodeVarint(payload, offset);
      offset = len.offset;
      const end = offset + Number(len.value);
      if (end > payload.length) throw new Error("Truncated Connect ExportFile payload");
      if (fieldNumber === 1) chunk = payload.subarray(offset, end);
      offset = end;
    } else if (wireType === 0) {
      offset = decodeVarint(payload, offset).offset;
    } else if (wireType === 1) {
      offset += 8;
    } else if (wireType === 5) {
      offset += 4;
    } else {
      throw new Error(`Unsupported protobuf wire type ${wireType}`);
    }
  }
  return chunk;
}

export class RemoteBox implements SandBox {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: { baseUrl: string; token: string; fetchFn?: typeof fetch }) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.token = options.token;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  get endpointUrl(): string {
    return this.baseUrl;
  }

  get bearerToken(): string {
    return this.token;
  }

  get vncUpstreamWsUrl(): string {
    const parsed = new URL(this.baseUrl);
    const wsScheme = parsed.protocol === "https:" ? "wss:" : "ws:";
    const basePath = parsed.pathname.replace(/\/+$/, "");
    return `${wsScheme}//${parsed.host}${basePath}/vnc/desktop/websockify`;
  }

  private authHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return {
      ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
      ...extra,
    };
  }

  private async requestJson<T>(
    path: string,
    init: { method: "GET" | "POST"; body?: unknown; timeoutMs?: number; signal?: AbortSignal },
  ): Promise<T> {
    const signals: AbortSignal[] = [AbortSignal.timeout(init.timeoutMs ?? 60_000)];
    if (init.signal) signals.push(init.signal);
    const response = await this.fetchFn(`${this.baseUrl}${path}`, {
      method: init.method,
      headers: this.authHeaders(init.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      redirect: "error",
      signal: AbortSignal.any(signals),
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw new Error(`Box ${path} HTTP ${response.status}: ${errText.slice(0, 240)}`);
    }
    return (await response.json()) as T;
  }

  async exec(
    command: string,
    opts: { cwd?: string; timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<BoxExecResult> {
    return this.requestJson<BoxExecResult>("/exec/shell", {
      method: "POST",
      body: { command, ...(opts.cwd ? { cwd: opts.cwd } : {}), ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}) },
      timeoutMs: (opts.timeoutMs ?? 60_000) + 10_000,
      signal: opts.signal,
    });
  }

  async readFile(
    path: string,
    opts: { offset?: number; limit?: number; signal?: AbortSignal } = {},
  ): Promise<BoxReadFileResult> {
    return this.requestJson<BoxReadFileResult>("/exec/read", {
      method: "POST",
      body: { path, ...(opts.offset !== undefined ? { offset: opts.offset } : {}), ...(opts.limit !== undefined ? { limit: opts.limit } : {}) },
      signal: opts.signal,
    });
  }

  async writeFile(path: string, content: string, opts: { signal?: AbortSignal } = {}): Promise<void> {
    await this.requestJson<{ ok: boolean }>("/exec/write", {
      method: "POST",
      body: { path, content },
      signal: opts.signal,
    });
  }

  async listDir(path: string, opts: { signal?: AbortSignal } = {}): Promise<BoxDirEntry[]> {
    const res = await this.requestJson<{ entries?: BoxDirEntry[] }>("/exec/list", {
      method: "POST",
      body: { path },
      signal: opts.signal,
    });
    return Array.isArray(res.entries) ? res.entries : [];
  }

  async *openDownloadStream(
    path: string,
    opts: { maxBytes?: number; signal?: AbortSignal } = {},
  ): AsyncIterable<Uint8Array> {
    const maxBytes = opts.maxBytes ?? Number.POSITIVE_INFINITY;
    opts.signal?.throwIfAborted();

    const exportRes = await this.fetchFn(
      `${this.baseUrl}/exec/export?path=${encodeURIComponent(path)}`,
      {
        method: "GET",
        headers: this.authHeaders(),
        redirect: "error",
        ...(opts.signal ? { signal: opts.signal } : {}),
      },
    );

    if (exportRes.ok && exportRes.body) {
      let received = 0;
      const reader = exportRes.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          opts.signal?.throwIfAborted();
          const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
          received += chunk.byteLength;
          if (received > maxBytes) {
            throw new Error(`Downloaded file exceeds transfer limit (${received} > ${maxBytes})`);
          }
          yield chunk;
        }
      } finally {
        reader.releaseLock();
      }
      return;
    }

    // Fallback: Connect server-streaming RPC `agent.v1.ControlService/ExportFile` for upstream sand-box nodes.
    const protoBody = Buffer.concat([encodeStringField(1, path), encodeStringField(2, "/workspace")]);
    const envelope = Buffer.allocUnsafe(5 + protoBody.length);
    envelope[0] = 0;
    envelope.writeUInt32BE(protoBody.length, 1);
    protoBody.copy(envelope, 5);

    const connectRes = await this.fetchFn(`${this.baseUrl}/exec/agent.v1.ControlService/ExportFile`, {
      method: "POST",
      headers: this.authHeaders({
        "content-type": "application/connect+proto",
        "connect-protocol-version": "1",
      }),
      body: new Uint8Array(envelope),
      redirect: "error",
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
    if (!connectRes.ok || !connectRes.body) {
      throw new Error(`Box export failed for ${path} (HTTP ${exportRes.status} / Connect HTTP ${connectRes.status})`);
    }

    let acc: Buffer = Buffer.alloc(0);
    let received = 0;
    const connectReader = connectRes.body.getReader();
    try {
      for (;;) {
        const { done, value } = await connectReader.read();
        if (done) break;
        opts.signal?.throwIfAborted();
        acc = Buffer.concat([acc, Buffer.from(value)]);
        while (acc.length >= 5) {
          const flags = acc[0] ?? 0;
          const len = acc.readUInt32BE(1);
          if (acc.length < 5 + len) break;
          const payload = acc.subarray(5, 5 + len);
          acc = acc.subarray(5 + len);
          if ((flags & 0x02) !== 0) continue; // End-of-stream trailer frame
          const contentChunk = parseConnectExportPayload(payload);
          if (contentChunk && contentChunk.byteLength > 0) {
            received += contentChunk.byteLength;
            if (received > maxBytes) throw new Error(`ExportFile exceeds transfer limit (${received} > ${maxBytes})`);
            yield Uint8Array.from(contentChunk);
          }
        }
      }
    } finally {
      connectReader.releaseLock();
    }
  }

  async uploadFileStream(
    path: string,
    chunks: AsyncIterable<Uint8Array>,
    opts: { expectedBytes?: number; signal?: AbortSignal } = {},
  ): Promise<{ bytes: number; sha256: string }> {
    const uploadId = randomBytes(12).toString("hex");
    const hash = createHash("sha256");
    let offset = 0;

    for await (const rawChunk of chunks) {
      opts.signal?.throwIfAborted();
      const buf = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
      if (buf.length === 0) continue;
      const chunkUrl = `${this.baseUrl}/exec/upload-chunk?uploadId=${encodeURIComponent(uploadId)}&path=${encodeURIComponent(path)}&offset=${offset}`;
      const res = await this.fetchFn(chunkUrl, {
        method: "POST",
        headers: this.authHeaders({ "content-type": "application/octet-stream" }),
        body: new Uint8Array(buf),
        redirect: "error",
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`Box upload chunk failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
      }
      hash.update(buf);
      offset += buf.length;
    }

    if (offset === 0) {
      // Ensure zero-byte upload still initializes staging entry before atomic commit.
      const initUrl = `${this.baseUrl}/exec/upload-chunk?uploadId=${encodeURIComponent(uploadId)}&path=${encodeURIComponent(path)}&offset=0`;
      const res = await this.fetchFn(initUrl, {
        method: "POST",
        headers: this.authHeaders({ "content-type": "application/octet-stream" }),
        body: new Uint8Array(0),
        redirect: "error",
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      if (!res.ok) throw new Error(`Box empty upload init failed (HTTP ${res.status})`);
    }

    const expectedSha256 = hash.digest("hex");
    if (opts.expectedBytes !== undefined && offset !== opts.expectedBytes) {
      throw new Error(`Upload byte count mismatch: ${offset} != ${opts.expectedBytes}`);
    }

    const commit = await this.requestJson<{ ok: boolean; bytes: number; sha256: string }>("/exec/upload-commit", {
      method: "POST",
      body: { uploadId, expectedBytes: offset, expectedSha256 },
      signal: opts.signal,
    });
    return { bytes: commit.bytes, sha256: commit.sha256 };
  }

  async screenshot(signal?: AbortSignal): Promise<BoxScreenshotResult> {
    return this.requestJson<BoxScreenshotResult>("/windows/screenshot", { method: "GET", signal });
  }

  async listWindows(signal?: AbortSignal): Promise<BoxWindowEntry[]> {
    const res = await this.requestJson<{ windows?: BoxWindowEntry[] }>("/windows/windows", { method: "GET", signal });
    return Array.isArray(res.windows) ? res.windows : [];
  }

  async guiAction(input: BoxGuiActionInput, signal?: AbortSignal): Promise<{ ok: boolean; stderr?: string }> {
    return this.requestJson<{ ok: boolean; stderr?: string }>("/windows/action", {
      method: "POST",
      body: input,
      signal,
    });
  }
}
