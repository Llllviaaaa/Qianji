import { join } from "node:path";
import {
  loadDateLogEntries,
  parseDesktopLogText,
  parseHostLogText,
  type ParsedLogEntry,
} from "./line-parsers.ts";
import {
  MAX_LOG_TAIL_BYTES,
  extractPluginId,
  isValidPluginId,
  levelMeetsMinimum,
  listAvailableLogDates,
  listLogFileSummaries,
  localDayString,
  parseTimestampEpoch,
  readTailUtf8,
} from "./log-files.ts";
import type { CrashRecord, LogEntry, LogFileSummary } from "./types.ts";

export {
  MAX_LOG_TAIL_BYTES,
  extractPluginId,
  levelMeetsMinimum,
  listAvailableLogDates,
  listLogFileSummaries,
  loadDateLogEntries,
  localDayString,
  parseDesktopLogText,
  parseHostLogText,
  readTailUtf8,
};

export type { ParsedLogEntry };

const MAX_INCIDENTS = 50;
const RECENT_SCAN_DAYS = 7;

const VALID_CRASH_KINDS = new Set<CrashRecord["kind"]>([
  "unclean_desktop_exit",
  "rust_panic",
  "webview_process_failed",
  "harness_unexpected_exit",
  "harness_crash_loop",
  "uncaughtException",
  "unhandledRejection",
  "startupFailure",
  "renderer_crash",
  "plugin_error",
]);

const VALID_CRASH_PLANES = new Set<CrashRecord["plane"]>(["desktop", "host", "webview"]);

export interface DiagnosticsSnapshot {
  logFiles: LogFileSummary[];
  availableDates: string[];
  todayEntries: LogEntry[];
  errorLogsToday: number;
  warnLogsToday: number;
  pluginErrorCounts: Record<string, number>;
  recentIncidents: CrashRecord[];
}

function parseJsonlCrashFile(filePath: string, fallbackPlane: CrashRecord["plane"]): CrashRecord[] {
  const text = readTailUtf8(filePath);
  if (text === "") return [];
  const records: CrashRecord[] = [];
  let idx = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed === "") continue;
    idx += 1;
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (typeof parsed !== "object" || parsed === null) continue;
      const rawKind = typeof parsed.kind === "string" ? parsed.kind : "";
      if (!VALID_CRASH_KINDS.has(rawKind as CrashRecord["kind"])) continue;
      const rawPlane = typeof parsed.plane === "string" ? parsed.plane : fallbackPlane;
      const plane: CrashRecord["plane"] = VALID_CRASH_PLANES.has(rawPlane as CrashRecord["plane"])
        ? (rawPlane as CrashRecord["plane"])
        : fallbackPlane;
      const timestamp = typeof parsed.timestamp === "string" && parsed.timestamp !== ""
        ? parsed.timestamp
        : new Date(0).toISOString();
      const summary = typeof parsed.summary === "string" && parsed.summary.trim() !== ""
        ? parsed.summary.trim()
        : rawKind;
      const detail = typeof parsed.detail === "string" && parsed.detail.trim() !== ""
        ? parsed.detail
        : undefined;
      const explicitPlugin = typeof parsed.pluginId === "string" && isValidPluginId(parsed.pluginId)
        ? parsed.pluginId
        : extractPluginId(rawKind, summary, detail);
      records.push({
        v: 1,
        id: typeof parsed.id === "string" && parsed.id !== "" ? parsed.id : `jsonl:${plane}:${idx}`,
        timestamp,
        plane,
        kind: rawKind as CrashRecord["kind"],
        summary,
        ...(detail === undefined ? {} : { detail }),
        ...(explicitPlugin === undefined ? {} : { pluginId: explicitPlugin }),
        ...(typeof parsed.exitCode === "number" && Number.isFinite(parsed.exitCode)
          ? { exitCode: parsed.exitCode }
          : {}),
        ...(typeof parsed.pid === "number" && Number.isFinite(parsed.pid) ? { pid: parsed.pid } : {}),
      });
    } catch {
      // Skip malformed JSONL lines gracefully.
    }
  }
  return records;
}

function deriveIncidentFromLogEntry(entry: LogEntry): CrashRecord | undefined {
  if (entry.plane === "desktop" && entry.component === "panic") {
    const pidMatch = /\bpid=(\d+)/.exec(entry.message);
    const pid = pidMatch?.[1] !== undefined ? Number(pidMatch[1]) : undefined;
    return {
      v: 1,
      id: `log:${entry.id}`,
      timestamp: entry.timestamp,
      plane: "desktop",
      kind: "rust_panic",
      summary: entry.message,
      ...(entry.stack === undefined ? {} : { detail: entry.stack }),
      ...(pid !== undefined && Number.isFinite(pid) ? { pid } : {}),
    };
  }

  if (entry.plane === "webview" && /ProcessFailed/i.test(entry.message)) {
    const codeMatch = /\bexit_code=(-?\d+)/.exec(entry.message);
    const exitCode = codeMatch?.[1] !== undefined ? Number(codeMatch[1]) : undefined;
    return {
      v: 1,
      id: `log:${entry.id}`,
      timestamp: entry.timestamp,
      plane: "webview",
      kind: "webview_process_failed",
      summary: entry.message,
      ...(entry.stack === undefined ? {} : { detail: entry.stack }),
      ...(exitCode !== undefined && Number.isFinite(exitCode) ? { exitCode } : {}),
    };
  }

  if (entry.plane === "desktop" && entry.component === "harness") {
    if (/KEEPS_CRASHING|kept crashing|crashed repeatedly/i.test(entry.message)) {
      return {
        v: 1,
        id: `log:${entry.id}`,
        timestamp: entry.timestamp,
        plane: "desktop",
        kind: "harness_crash_loop",
        summary: entry.message,
        ...(entry.stack === undefined ? {} : { detail: entry.stack }),
      };
    }
    if (/Harness Host exited unexpectedly/i.test(entry.message)) {
      const codeMatch = /\bwith code (-?\d+)/.exec(entry.message);
      const exitCode = codeMatch?.[1] !== undefined ? Number(codeMatch[1]) : undefined;
      return {
        v: 1,
        id: `log:${entry.id}`,
        timestamp: entry.timestamp,
        plane: "desktop",
        kind: "harness_unexpected_exit",
        summary: entry.message,
        ...(entry.stack === undefined ? {} : { detail: entry.stack }),
        ...(exitCode !== undefined && Number.isFinite(exitCode) ? { exitCode } : {}),
      };
    }
  }

  if (entry.plane === "desktop" && /previous session.*exited uncleanly/i.test(entry.message)) {
    const pidMatch = /\bpid=(\d+)/.exec(entry.message);
    const pid = pidMatch?.[1] !== undefined ? Number(pidMatch[1]) : undefined;
    return {
      v: 1,
      id: `log:${entry.id}`,
      timestamp: entry.timestamp,
      plane: "desktop",
      kind: "unclean_desktop_exit",
      summary: entry.message,
      ...(pid !== undefined && Number.isFinite(pid) ? { pid } : {}),
    };
  }

  if (entry.plane === "host" && entry.component === "crash-guard") {
    const kind: CrashRecord["kind"] = /^unhandledRejection\b/i.test(entry.message)
      ? "unhandledRejection"
      : /^startupFailure\b/i.test(entry.message)
        ? "startupFailure"
        : "uncaughtException";
    return {
      v: 1,
      id: `log:${entry.id}`,
      timestamp: entry.timestamp,
      plane: "host",
      kind,
      summary: entry.message,
      ...(entry.stack === undefined ? {} : { detail: entry.stack }),
      ...(entry.pluginId === undefined ? {} : { pluginId: entry.pluginId }),
    };
  }

  if (entry.plane === "renderer" && entry.level === "error") {
    const kind: CrashRecord["kind"] = entry.pluginId !== undefined ? "plugin_error" : "renderer_crash";
    return {
      v: 1,
      id: `log:${entry.id}`,
      timestamp: entry.timestamp,
      plane: "webview",
      kind,
      summary: `[${entry.component}] ${entry.message}`,
      ...(entry.stack === undefined ? {} : { detail: entry.stack }),
      ...(entry.pluginId === undefined ? {} : { pluginId: entry.pluginId }),
    };
  }

  if (
    entry.plane === "host" &&
    (entry.component === "plugins" || entry.component === "rpc") &&
    entry.level === "error" &&
    entry.pluginId !== undefined
  ) {
    return {
      v: 1,
      id: `log:${entry.id}`,
      timestamp: entry.timestamp,
      plane: "host",
      kind: "plugin_error",
      summary: entry.component === "rpc" ? `[rpc] ${entry.message}` : entry.message,
      ...(entry.stack === undefined ? {} : { detail: entry.stack }),
      pluginId: entry.pluginId,
    };
  }

  return undefined;
}

function normalizeIncidentSignature(rec: CrashRecord): string {
  const firstLine = rec.summary.split(/\r?\n/, 1)[0] ?? "";
  let normalized = firstLine.trim();
  if (rec.kind === "plugin_error") {
    normalized = normalized
      .replace(/^\[client:[^\]]+\]\s*plugin=[^:\s]+:\s*/i, "")
      .replace(/^\[[^\]]+\]\s*/, "")
      .replace(/^\(plugin[-a-z]*:[^)]+\)\s*/i, "")
      .replace(/,\s*keeping previous fiber\b/gi, "")
      .replace(/^plugin[=\s]+[^\s:]+\s+(?:(?:reload|HMR)\s+)?(?:import|apply|client bundle compile|reload)\s+failed(?:\s*\([^)]*\))?:\s*/i, "")
      .replace(/^HMR sync failed for\s+[^:\s]+:\s*/i, "")
      .replace(/^client bundle compile failed for\s+[^:\s]+:\s*/i, "")
      .replace(/^[a-z0-9_-]+\s+([a-z0-9_-]+\.[a-z0-9_.-]+\s+failed)\b/i, "$1");
  } else {
    normalized = normalized.replace(/\bpid=\d+\b/g, "pid=*");
  }
  return normalized.replace(/\s+/g, " ").toLowerCase();
}

function incidentFingerprint(rec: CrashRecord): string {
  return `${rec.kind}\0${rec.pluginId ?? ""}\0${normalizeIncidentSignature(rec)}`;
}

export function collectDiagnosticsSnapshot(
  logsDir: string,
  options: {
    dedupeMirroredStderr: boolean;
    liveEntries: readonly LogEntry[];
    knownPluginIds?: ReadonlySet<string>;
    now?: Date;
  },
): DiagnosticsSnapshot {
  const now = options.now ?? new Date();
  const today = localDayString(now);
  const logFiles = listLogFileSummaries(logsDir);
  const diskDates = listAvailableLogDates(logsDir);
  const datesSet = new Set<string>(diskDates);
  if (options.liveEntries.length > 0) {
    datesSet.add(today);
  }
  const availableDates = [...datesSet].sort((a, b) => b.localeCompare(a));

  const recentDates = availableDates.slice(0, RECENT_SCAN_DAYS);
  if (!recentDates.includes(today)) {
    recentDates.unshift(today);
  }

  const pluginErrorCounts: Record<string, number> = {};
  const fallbackCandidates: CrashRecord[] = [];
  let todayEntries: LogEntry[] = [];

  for (const date of recentDates) {
    const entries = loadDateLogEntries(
      logsDir,
      date,
      options.dedupeMirroredStderr,
      date === today ? options.liveEntries : [],
      options.knownPluginIds,
    );
    if (date === today) {
      todayEntries = entries;
    }
    for (const entry of entries) {
      if ((entry.level === "error" || entry.level === "fatal") && entry.pluginId !== undefined) {
        pluginErrorCounts[entry.pluginId] = (pluginErrorCounts[entry.pluginId] ?? 0) + 1;
      }
      const derived = deriveIncidentFromLogEntry(entry);
      if (derived !== undefined) {
        fallbackCandidates.push(derived);
      }
    }
  }

  const jsonlRecords = [
    ...parseJsonlCrashFile(join(logsDir, "desktop-crashes.jsonl"), "desktop"),
    ...parseJsonlCrashFile(join(logsDir, "host-crashes.jsonl"), "host"),
  ];

  const distinctOccurrences: Array<{ record: CrashRecord; epochMs: number; fromJsonl: boolean; fingerprint: string }> = [];

  for (const rec of jsonlRecords) {
    const epochMs = parseTimestampEpoch(rec.timestamp);
    const dup = distinctOccurrences.some(
      (k) =>
        k.record.kind === rec.kind
        && (k.record.pluginId ?? "") === (rec.pluginId ?? "")
        && k.record.summary === rec.summary
        && Math.abs(k.epochMs - epochMs) <= 2_000,
    );
    if (!dup) {
      distinctOccurrences.push({ record: rec, epochMs, fromJsonl: true, fingerprint: incidentFingerprint(rec) });
    }
  }

  // Ensure JSONL-only plugin crashes also reflect in pluginErrorCounts even when log files rotated.
  const jsonlPluginTotals: Record<string, number> = {};
  for (const item of distinctOccurrences) {
    const pid = item.record.pluginId;
    if (pid !== undefined) {
      jsonlPluginTotals[pid] = (jsonlPluginTotals[pid] ?? 0) + 1;
    }
  }
  for (const [pid, count] of Object.entries(jsonlPluginTotals)) {
    if ((pluginErrorCounts[pid] ?? 0) < count) {
      pluginErrorCounts[pid] = count;
    }
  }

  for (const cand of fallbackCandidates) {
    const epochMs = parseTimestampEpoch(cand.timestamp);
    const fp = incidentFingerprint(cand);
    const coveredByJsonl = distinctOccurrences.some(
      (k) =>
        k.fromJsonl
        && k.record.kind === cand.kind
        && (k.record.pluginId ?? "") === (cand.pluginId ?? "")
        && Math.abs(k.epochMs - epochMs) <= 10_000,
    );
    if (coveredByJsonl) continue;

    // Cross-plane same-event merge (e.g. Host `[client:load]` + WebView `plugin-load:<id>` within 5s).
    const sameEvent = distinctOccurrences.find(
      (k) =>
        !k.fromJsonl
        && k.record.plane !== cand.plane
        && k.fingerprint === fp
        && Math.abs(k.epochMs - epochMs) <= 5_000,
    );
    if (sameEvent !== undefined) {
      if (sameEvent.record.detail === undefined && cand.detail !== undefined) {
        sameEvent.record = { ...sameEvent.record, detail: cand.detail };
      }
      continue;
    }
    distinctOccurrences.push({ record: cand, epochMs, fromJsonl: false, fingerprint: fp });
  }

  // Group repeated occurrences by fingerprint so burst loops (e.g. 35 HMR compile errors) collapse into one card.
  const grouped = new Map<string, {
    latest: CrashRecord;
    latestEpochMs: number;
    firstSeenAt: string;
    firstEpochMs: number;
    occurrences: number;
    fallbackDetail?: string;
  }>();
  for (const occ of distinctOccurrences) {
    const existing = grouped.get(occ.fingerprint);
    if (existing === undefined) {
      grouped.set(occ.fingerprint, {
        latest: occ.record,
        latestEpochMs: occ.epochMs,
        firstSeenAt: occ.record.timestamp,
        firstEpochMs: occ.epochMs,
        occurrences: 1,
        ...(occ.record.detail !== undefined ? { fallbackDetail: occ.record.detail } : {}),
      });
      continue;
    }
    existing.occurrences += 1;
    if (occ.epochMs < existing.firstEpochMs) {
      existing.firstEpochMs = occ.epochMs;
      existing.firstSeenAt = occ.record.timestamp;
    }
    if (occ.record.detail !== undefined) {
      existing.fallbackDetail = occ.record.detail;
    }
    if (
      occ.epochMs > existing.latestEpochMs
      || (occ.epochMs === existing.latestEpochMs && occ.record.timestamp.localeCompare(existing.latest.timestamp) > 0)
    ) {
      existing.latest = occ.record;
      existing.latestEpochMs = occ.epochMs;
    }
  }

  const aggregated = [...grouped.values()].map((bucket) => {
    const base: CrashRecord =
      bucket.latest.detail === undefined && bucket.fallbackDetail !== undefined
        ? { ...bucket.latest, detail: bucket.fallbackDetail }
        : bucket.latest;
    const item = bucket.occurrences > 1
      ? { ...base, occurrences: bucket.occurrences, firstSeenAt: bucket.firstSeenAt }
      : base;
    return { record: item, epochMs: bucket.latestEpochMs };
  });

  aggregated.sort((a, b) => b.epochMs - a.epochMs || b.record.timestamp.localeCompare(a.record.timestamp));
  const recentIncidents = aggregated.slice(0, MAX_INCIDENTS).map((item) => item.record);

  let errorLogsToday = 0;
  let warnLogsToday = 0;
  for (const entry of todayEntries) {
    if (entry.level === "error" || entry.level === "fatal") {
      errorLogsToday += 1;
    } else if (entry.level === "warn") {
      warnLogsToday += 1;
    }
  }

  return {
    logFiles,
    availableDates,
    todayEntries,
    errorLogsToday,
    warnLogsToday,
    pluginErrorCounts,
    recentIncidents,
  };
}
