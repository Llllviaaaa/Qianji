import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { arch, platform, release } from "node:os";
import { join } from "node:path";
import { zip, type ZipEntry } from "@qianji/kernel";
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

const STATE_FILENAME = "observability-state.json";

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

  const entries: ZipEntry[] = [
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

  const zipBuffer = zip(entries, now);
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
