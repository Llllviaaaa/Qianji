import type { LogVerbosity } from "@qianji/protocol";
import { closeSync, existsSync, fstatSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { LogFileSummary, LogLevel } from "./types.ts";

/** Read at most the trailing 512 KB per file so queries stay well under 20 ms even on busy disks. */
export const MAX_LOG_TAIL_BYTES = 512 * 1024;

export const LEVEL_RANK: Readonly<Record<LogLevel, number>> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  fatal: 4,
};

const LOG_FILE_DATE_RE = /^(?:desktop|host)-(\d{4}-\d{2}-\d{2})\.log$/;

export function localDayString(date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function levelMeetsMinimum(
  level: LogLevel,
  minLevel: LogVerbosity,
): boolean {
  return LEVEL_RANK[level] >= LEVEL_RANK[minLevel];
}

export function isValidPluginId(candidate: string | undefined): candidate is string {
  if (candidate === undefined || candidate === "") return false;
  if (candidate === "http" || candidate === "https" || candidate === "file" || candidate === "node") {
    return false;
  }
  return /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(candidate);
}

export function parseTimestampEpoch(ts: string): number {
  const parsed = Date.parse(ts);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Extract attributed plugin ID from component tags, structured markers, or plugin path stack frames. */
export function extractPluginId(
  component: string,
  message: string,
  stack?: string,
  knownPluginIds?: ReadonlySet<string>,
): string | undefined {
  const slotMatch = /^plugin-slot:([a-z0-9][a-z0-9._-]{0,63}):/i.exec(component);
  if (isValidPluginId(slotMatch?.[1])) return slotMatch[1];

  const loadCompMatch = /^plugin-load:([a-z0-9][a-z0-9._-]{0,63})$/i.exec(component);
  if (isValidPluginId(loadCompMatch?.[1])) return loadCompMatch[1];

  const combined = stack ? `${component} ${message}\n${stack}` : `${component} ${message}`;

  const patterns: readonly RegExp[] = [
    /\bplugin-slot:([a-z0-9][a-z0-9._-]{0,63}):/i,
    /\bplugin-load:([a-z0-9][a-z0-9._-]{0,63})\b/i,
    /\bplugin=([a-z0-9][a-z0-9._-]{0,63})\b/i,
    /\(plugin:([a-z0-9][a-z0-9._-]{0,63})\)/i,
    /\bplugin:([a-z0-9][a-z0-9._-]{0,63})(?=[\s):,/]|$)/i,
    /\bplugin\s+"([a-z0-9][a-z0-9._-]{0,63})"/i,
    /\bqianji-plugin:\/\/([a-z0-9][a-z0-9._-]{0,63})\//i,
    /\/plugins\/([a-z0-9][a-z0-9._-]{0,63})\/client\.js(?=[?:#\s)/]|$)/i,
  ];
  for (const re of patterns) {
    const match = re.exec(combined);
    if (isValidPluginId(match?.[1])) return match[1];
  }

  if (component === "rpc" && knownPluginIds !== undefined && knownPluginIds.size > 0) {
    const rpcMatch = /^[a-z0-9]+\s+([a-z0-9_-]+)\.[a-z0-9_.-]+\s+failed\b/i.exec(message);
    const ns = rpcMatch?.[1];
    if (ns !== undefined) {
      if (knownPluginIds.has(ns) && isValidPluginId(ns)) return ns;
      const hyphenated = ns.replace(/_/g, "-");
      if (knownPluginIds.has(hyphenated) && isValidPluginId(hyphenated)) return hyphenated;
    }
  }

  if (component === "plugins") {
    const pluginsLoggerPatterns: readonly RegExp[] = [
      /^plugin\s+([a-z0-9][a-z0-9._-]{0,63})\s+(?:import|apply|reload|rollback|compile|client)\b/i,
      /\bHMR sync failed for\s+([a-z0-9][a-z0-9._-]{0,63}):/i,
      /\bwatcher error for\s+([a-z0-9][a-z0-9._-]{0,63})\b/i,
      /\bcould not watch plugin\s+([a-z0-9][a-z0-9._-]{0,63})\b/i,
      /\bclient bundle compile failed for\s+([a-z0-9][a-z0-9._-]{0,63})\b/i,
    ];
    for (const re of pluginsLoggerPatterns) {
      const match = re.exec(message);
      if (isValidPluginId(match?.[1])) return match[1];
    }
  }

  const stackPathMatch = /[/\\](?:bundled-plugins|plugins)[/\\]([a-z0-9][a-z0-9._-]{0,63})[/\\]/i.exec(
    combined,
  );
  if (isValidPluginId(stackPathMatch?.[1])) return stackPathMatch[1];

  return undefined;
}

/** Read trailing bytes of a text file safely, discarding a partial first line when truncated. */
export function readTailUtf8(filePath: string, maxBytes = MAX_LOG_TAIL_BYTES): string {
  if (!existsSync(filePath)) return "";
  let fd: number | undefined;
  try {
    fd = openSync(filePath, "r");
    const size = fstatSync(fd).size;
    if (size <= 0) return "";
    const readOffset = size > maxBytes ? size - maxBytes : 0;
    const length = size - readOffset;
    const buffer = Buffer.allocUnsafe(length);
    const bytesRead = readSync(fd, buffer, 0, length, readOffset);
    const text = buffer.subarray(0, bytesRead).toString("utf8");
    if (readOffset > 0) {
      const firstNewline = text.indexOf("\n");
      return firstNewline >= 0 ? text.slice(firstNewline + 1) : "";
    }
    return text;
  } catch {
    return "";
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close errors.
      }
    }
  }
}

export function listLogFileSummaries(logsDir: string): LogFileSummary[] {
  if (!existsSync(logsDir)) return [];
  try {
    const items: LogFileSummary[] = [];
    for (const name of readdirSync(logsDir)) {
      if (!name.endsWith(".log") && !name.endsWith(".jsonl")) continue;
      try {
        const st = statSync(join(logsDir, name));
        if (!st.isFile()) continue;
        items.push({
          name,
          sizeBytes: st.size,
          updatedAt: st.mtime.toISOString(),
        });
      } catch {
        // File rotated concurrently; skip.
      }
    }
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.name.localeCompare(a.name));
  } catch {
    return [];
  }
}

export function listAvailableLogDates(logsDir: string): string[] {
  if (!existsSync(logsDir)) return [];
  try {
    const dates = new Set<string>();
    for (const name of readdirSync(logsDir)) {
      const match = LOG_FILE_DATE_RE.exec(name);
      if (match?.[1] !== undefined) {
        dates.add(match[1]);
      }
    }
    return [...dates].sort((a, b) => b.localeCompare(a));
  } catch {
    return [];
  }
}
