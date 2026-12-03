import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { arch, platform, release } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { redactSensitiveText } from "@qianji/protocol";
import type { CrashRecord, ObservabilityExportResult } from "./types.ts";

export interface HostInfoView {
  readonly version: string;
  readonly protocolVersion: string;
  readonly dataDir: string;
  readonly startedAt: Date;
}

export interface LivePluginSummaryItem {
  id?: string;
  name?: string;
  tier?: string;
  status?: string;
  enabled?: boolean;
  missingInject?: string[];
  error?: string;
  clientError?: { phase?: string; message?: string; stack?: string; etag?: string };
}

interface ZipFileEntry {
  name: string;
  data: Buffer;
}

const STATE_FILENAME = "observability-state.json";

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function computeCrc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    const tableVal = CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0;
    crc = tableVal ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipArchive(entries: readonly ZipFileEntry[], now = new Date()): Buffer {
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const compressed = deflateRawSync(entry.data);
    const crc = computeCrc32(entry.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, centralDir, eocd]);
}

function formatCompactStamp(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
    + `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export function exportDiagnosticsBundle(
  hostInfo: HostInfoView,
  dataDir: string,
  logsDir: string,
): ObservabilityExportResult {
  const now = new Date();
  mkdirSync(logsDir, { recursive: true });

  const encodeRedacted = (raw: string): Buffer => Buffer.from(redactSensitiveText(raw), "utf8");

  const about = {
    createdAt: now.toISOString(),
    host: {
      version: hostInfo.version,
      protocolVersion: hostInfo.protocolVersion,
      startedAt: hostInfo.startedAt.toISOString(),
      pid: process.pid,
    },
    runtime: {
      platform: platform(),
      release: release(),
      arch: arch(),
      versions: process.versions,
    },
  };

  const entries: ZipFileEntry[] = [
    { name: "about.json", data: encodeRedacted(`${JSON.stringify(about, null, 2)}\n`) },
  ];

  for (const rootJson of ["harness.json", "plugins.json"]) {
    const fullPath = join(dataDir, rootJson);
    if (existsSync(fullPath)) {
      try {
        entries.push({ name: rootJson, data: encodeRedacted(readFileSync(fullPath, "utf8")) });
      } catch {
        // Ignore unreadable config file.
      }
    }
  }

  if (existsSync(logsDir)) {
    const logNames = readdirSync(logsDir)
      .filter((fileName) => fileName.endsWith(".log") || fileName.endsWith(".jsonl"))
      .sort((a, b) => a.localeCompare(b));
    for (const fileName of logNames) {
      try {
        entries.push({
          name: `logs/${fileName}`,
          data: encodeRedacted(readFileSync(join(logsDir, fileName), "utf8")),
        });
      } catch {
        // Ignore concurrently removed log file.
      }
    }
  }

  const zipBuffer = buildZipArchive(entries, now);
  const outPath = join(logsDir, `qianji-diagnostics-${formatCompactStamp(now)}.zip`);
  writeFileSync(outPath, zipBuffer);

  return {
    path: outPath,
    sizeBytes: zipBuffer.byteLength,
    files: entries.map((item) => item.name),
  };
}

export function readLastAckedAt(logsDir: string): string | null {
  const statePath = join(logsDir, STATE_FILENAME);
  if (!existsSync(statePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(statePath, "utf8")) as Record<string, unknown>;
    return typeof parsed.lastAckedAt === "string" && parsed.lastAckedAt !== ""
      ? parsed.lastAckedAt
      : null;
  } catch {
    return null;
  }
}

export function writeLastAckedAt(logsDir: string, acknowledgedAt: string): void {
  try {
    mkdirSync(logsDir, { recursive: true });
    writeFileSync(
      join(logsDir, STATE_FILENAME),
      `${JSON.stringify({ v: 1, lastAckedAt: acknowledgedAt }, null, 2)}\n`,
      "utf8",
    );
  } catch {
    // Non-fatal on read-only file systems.
  }
}

export function countUnackedIncidents(incidents: readonly CrashRecord[], lastAckedAt: string | null): number {
  if (lastAckedAt === null) return incidents.length;
  const ackEpoch = Date.parse(lastAckedAt);
  if (!Number.isFinite(ackEpoch)) return incidents.length;
  let count = 0;
  for (const item of incidents) {
    const ts = Date.parse(item.timestamp);
    if (!Number.isFinite(ts) || ts > ackEpoch) {
      count += 1;
    }
  }
  return count;
}

export function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

export function formatBytesMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatUptime(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1_000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ${sec % 60}s`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m`;
}
