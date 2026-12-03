import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  LEVEL_RANK,
  extractPluginId,
  parseTimestampEpoch,
  readTailUtf8,
} from "./log-files.ts";
import type { LogEntry, LogLevel, LogPlane } from "./types.ts";

const DESKTOP_LINE_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})) (.*)$/;
const HOST_LINE_RE =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))\s+(debug|info|warn|error|fatal)\s+\[([^\]]+)\]\s?(.*)$/i;

const DESKTOP_SUPERVISOR_HARNESS_RE =
  /Harness Host (?:exited unexpectedly|did not start|reported no port|crashed|kept crashing)|failed to (?:start|poll|read|send settings to) (?:the )?Harness Host|KEEPS_CRASHING/i;

const CORDIS_STDERR_LINE_RE =
  /^(?:\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?\s+)?\[([IWED])\]\s+([^\s]+)\s*(.*)$/;

const STACK_CONTINUATION_BODY_RE = /^(?:\s{2,}(?:at\b|\d+:)|Backtrace:$|Caused by:)/;
const JS_ERROR_CONTINUATION_RE = /^(?:(?:[A-Z][A-Za-z0-9_]*)?(?:Error|Exception):|Uncaught\s+[A-Z])/;

export interface ParsedLogEntry extends LogEntry {
  mirroredStderr?: boolean;
}

function classifyDesktopBody(rawBody: string): {
  plane: LogPlane;
  level: LogLevel;
  component: string;
  message: string;
  mirroredStderr?: boolean;
} {
  if (rawBody.startsWith("[panic]")) {
    return {
      plane: "desktop",
      level: "fatal",
      component: "panic",
      message: rawBody.slice("[panic]".length).trim() || rawBody,
    };
  }

  if (rawBody.startsWith("[webview]")) {
    const msg = rawBody.slice("[webview]".length).trim();
    const level: LogLevel = /circuit_broken/i.test(msg)
      ? "fatal"
      : /ProcessFailed|failed|crash|error/i.test(msg)
        ? "error"
        : /unresponsive|warn|reload|recover/i.test(msg)
          ? "warn"
          : "info";
    return {
      plane: "webview",
      level,
      component: "webview",
      message: msg || rawBody,
    };
  }

  const rendererMatch = /^\[renderer:(error|warn)\]\s*(?:\(([^)]+)\)\s*)?(.*)$/i.exec(rawBody);
  if (rendererMatch !== null) {
    const sev = (rendererMatch[1] ?? "error").toLowerCase() === "warn" ? "warn" : "error";
    const sourceLabel = (rendererMatch[2] ?? "").trim() || "renderer";
    const msg = (rendererMatch[3] ?? "").trim() || rawBody;
    return {
      plane: "renderer",
      level: sev,
      component: sourceLabel,
      message: msg,
    };
  }

  if (rawBody.startsWith("[desktop]")) {
    const msg = rawBody.slice("[desktop]".length).trim();
    const level: LogLevel = /exited uncleanly|unclean|panic|fatal|error|failed/i.test(msg)
      ? "error"
      : /warn/i.test(msg)
        ? "warn"
        : "info";
    return {
      plane: "desktop",
      level,
      component: "desktop",
      message: msg || rawBody,
    };
  }

  if (rawBody.startsWith("[harness]")) {
    const rest = rawBody.slice("[harness]".length).trim();
    if (DESKTOP_SUPERVISOR_HARNESS_RE.test(rest)) {
      const level: LogLevel = /KEEPS_CRASHING|kept crashing|crashed repeatedly/i.test(rest)
        ? "fatal"
        : "error";
      return {
        plane: "desktop",
        level,
        component: "harness",
        message: rest,
        mirroredStderr: false,
      };
    }

    const cordisMatch = CORDIS_STDERR_LINE_RE.exec(rest);
    if (cordisMatch !== null) {
      const code = cordisMatch[1];
      const loggerName = cordisMatch[2] ?? "harness";
      const text = (cordisMatch[3] ?? "").trim();
      const level: LogLevel =
        code === "E" ? "error" : code === "W" ? "warn" : code === "D" ? "debug" : "info";
      return {
        plane: "host",
        level,
        component: loggerName,
        message: text || rest,
        mirroredStderr: true,
      };
    }

    const mirroredLevel: LogLevel =
      /uncaughtException|unhandledRejection|startupFailure|\berror\b|circuit-breaking/i.test(rest)
        ? "error"
        : /\bwarn(?:ing)?\b/i.test(rest)
          ? "warn"
          : "info";
    return {
      plane: "host",
      level: mirroredLevel,
      component: "harness",
      message: rest || rawBody,
      mirroredStderr: true,
    };
  }

  const fallbackCordis = CORDIS_STDERR_LINE_RE.exec(rawBody);
  if (fallbackCordis !== null) {
    const code = fallbackCordis[1];
    return {
      plane: "host",
      level: code === "E" ? "error" : code === "W" ? "warn" : code === "D" ? "debug" : "info",
      component: fallbackCordis[2] ?? "host",
      message: (fallbackCordis[3] ?? "").trim() || rawBody,
      mirroredStderr: true,
    };
  }

  const inferredLevel: LogLevel = /\bfatal\b/i.test(rawBody)
    ? "fatal"
    : /\b(?:error|failed|panic)\b/i.test(rawBody)
      ? "error"
      : /\bwarn(?:ing)?\b/i.test(rawBody)
        ? "warn"
        : "info";

  return {
    plane: "desktop",
    level: inferredLevel,
    component: "desktop",
    message: rawBody,
  };
}

function finalizeEntry(
  draft: ParsedLogEntry,
  stackLines: string[],
  knownPluginIds?: ReadonlySet<string>,
): ParsedLogEntry {
  if (stackLines.length > 0) {
    draft.stack = stackLines.join("\n");
  }
  const attributed = extractPluginId(draft.component, draft.message, draft.stack, knownPluginIds);
  if (attributed !== undefined) {
    draft.pluginId = attributed;
  }
  return draft;
}

export function parseDesktopLogText(
  content: string,
  fileName: string,
  knownPluginIds?: ReadonlySet<string>,
): ParsedLogEntry[] {
  if (content === "") return [];
  const rawLines = content.split(/\r?\n/);
  const entries: ParsedLogEntry[] = [];
  let current: ParsedLogEntry | undefined;
  let stackLines: string[] = [];
  let seq = 0;

  for (const line of rawLines) {
    if (line === "" && current === undefined) continue;
    const match = DESKTOP_LINE_RE.exec(line);
    if (match === null) {
      if (current !== undefined && line !== "") {
        stackLines.push(line);
      }
      continue;
    }

    const timestamp = match[1] ?? "";
    const body = match[2] ?? "";

    if (current !== undefined && body.startsWith("[harness|]")) {
      const stripped = body.startsWith("[harness|] ")
        ? body.slice("[harness|] ".length)
        : body.slice("[harness|]".length);
      stackLines.push(stripped);
      continue;
    }

    // Sidecar stderr or multi-line outputs forwarded line-by-line can carry a fresh timestamp
    // followed immediately by indented stack frames (`    at ...`), `Backtrace:`,
    // or a bare `Error:` / `TypeError:` header from legacy unframed multi-line output.
    const entryEpochMs = parseTimestampEpoch(timestamp);
    const closeInTime =
      current !== undefined &&
      (entryEpochMs === 0 || current.epochMs === 0 || Math.abs(entryEpochMs - current.epochMs) <= 250);
    if (
      current !== undefined &&
      (STACK_CONTINUATION_BODY_RE.test(body) ||
        (JS_ERROR_CONTINUATION_RE.test(body) && (current.plane === "host" || stackLines.length === 0) && closeInTime))
    ) {
      stackLines.push(body);
      continue;
    }

    if (current !== undefined) {
      entries.push(finalizeEntry(current, stackLines, knownPluginIds));
      stackLines = [];
    }

    if (body.trim() === "") {
      current = undefined;
      continue;
    }

    seq += 1;
    const classified = classifyDesktopBody(body);
    current = {
      id: `${fileName}:${seq}`,
      timestamp,
      epochMs: parseTimestampEpoch(timestamp),
      plane: classified.plane,
      level: classified.level,
      component: classified.component,
      message: classified.message,
      file: fileName,
      ...(classified.mirroredStderr === true ? { mirroredStderr: true } : {}),
    };
  }

  if (current !== undefined) {
    entries.push(finalizeEntry(current, stackLines, knownPluginIds));
  }
  return entries;
}

export function parseHostLogText(
  content: string,
  fileName: string,
  knownPluginIds?: ReadonlySet<string>,
): ParsedLogEntry[] {
  if (content === "") return [];
  const rawLines = content.split(/\r?\n/);
  const entries: ParsedLogEntry[] = [];
  let current: ParsedLogEntry | undefined;
  let stackLines: string[] = [];
  let seq = 0;

  for (const line of rawLines) {
    if (line === "" && current === undefined) continue;
    const match = HOST_LINE_RE.exec(line);
    if (match === null) {
      if (current !== undefined && line !== "") {
        stackLines.push(line);
      }
      continue;
    }

    if (current !== undefined) {
      entries.push(finalizeEntry(current, stackLines, knownPluginIds));
      stackLines = [];
    }

    const timestamp = match[1] ?? "";
    const rawLevel = (match[2] ?? "info").toLowerCase() as LogLevel;
    const component = (match[3] ?? "host").trim() || "host";
    const message = (match[4] ?? "").trim();

    seq += 1;
    current = {
      id: `${fileName}:${seq}`,
      timestamp,
      epochMs: parseTimestampEpoch(timestamp),
      plane: "host",
      level: rawLevel in LEVEL_RANK ? rawLevel : "info",
      component,
      message,
      file: fileName,
    };
  }

  if (current !== undefined) {
    entries.push(finalizeEntry(current, stackLines, knownPluginIds));
  }
  return entries;
}

function stripInternalFlags(entry: ParsedLogEntry): LogEntry {
  const { mirroredStderr: _ignored, ...clean } = entry;
  return clean;
}

/** Merge disk logs for `date` with optional live in-memory entries, deduplicating mirrored lines. */
export function loadDateLogEntries(
  logsDir: string,
  date: string,
  dedupeMirroredStderr: boolean,
  liveEntries: readonly LogEntry[] = [],
  knownPluginIds?: ReadonlySet<string>,
): LogEntry[] {
  const desktopFile = `desktop-${date}.log`;
  const hostFile = `host-${date}.log`;
  const desktopPath = join(logsDir, desktopFile);
  const hostPath = join(logsDir, hostFile);

  const desktopParsed = parseDesktopLogText(readTailUtf8(desktopPath), desktopFile, knownPluginIds);
  const hostParsed = parseHostLogText(readTailUtf8(hostPath), hostFile, knownPluginIds);
  const hasHostSource = hostParsed.length > 0 || existsSync(hostPath);

  const merged: Array<{ entry: LogEntry; order: number }> = [];
  let order = 0;

  for (const item of desktopParsed) {
    if (dedupeMirroredStderr && hasHostSource && item.mirroredStderr === true) {
      continue;
    }
    order += 1;
    merged.push({ entry: stripInternalFlags(item), order });
  }

  for (const item of hostParsed) {
    order += 1;
    merged.push({ entry: stripInternalFlags(item), order });
  }

  // Merge live in-memory exporter entries that have not yet flushed or when running without logFileExporter.
  for (const live of liveEntries) {
    const duplicateOnDisk = hostParsed.some(
      (disk) =>
        disk.component === live.component
        && disk.level === live.level
        && disk.message === live.message
        && Math.abs(disk.epochMs - live.epochMs) <= 2_000,
    );
    if (!duplicateOnDisk) {
      order += 1;
      merged.push({ entry: live, order });
    }
  }

  merged.sort((a, b) => a.entry.epochMs - b.entry.epochMs || a.order - b.order);
  return merged.map((item) => item.entry);
}
