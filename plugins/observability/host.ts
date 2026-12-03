/**
 * Host entry for `observability` (`系统可观测与诊断`).
 *
 * Provides 3-plane log aggregation (`desktop-*.log` + `host-*.log` + live Cordis
 * ring buffer), crash forensics (`desktop-crashes.jsonl` + `host-crashes.jsonl` +
 * log-derived incidents), tool error/latency tracking, redacted `.zip` export,
 * `/logs` diagnostic command, and the read-only `observability_inspect` Agent tool.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Logger, type Context, type Exporter } from "@deepseek-ai/cordis";
import "@qianji/commands";
import { redactSensitiveText } from "@qianji/protocol";
import "@qianji/rpc";
import type { ToolEnv } from "@qianji/tools";
import { registerObservabilityToolsAndCommands } from "./commands.ts";
import {
  clampInt,
  countUnackedIncidents,
  exportDiagnosticsBundle,
  readLastAckedAt,
  writeLastAckedAt,
  type HostInfoView,
  type LivePluginSummaryItem,
} from "./exporter.ts";
import {
  collectDiagnosticsSnapshot,
  extractPluginId,
  levelMeetsMinimum,
  listAvailableLogDates,
  loadDateLogEntries,
  localDayString,
} from "./log-parser.ts";
import type {
  LogEntry,
  LogLevel,
  LogPlane,
  ObservabilityAckResult,
  ObservabilityExportResult,
  ObservabilityOverviewResult,
  ObservabilityPluginConfig,
  ObservabilityQueryLogsParams,
  ObservabilityQueryLogsResult,
  ToolIssueEntry,
} from "./types.ts";

function readHostInfo(ctx: Context): HostInfoView {
  return (ctx as unknown as { readonly hostInfo: HostInfoView }).hostInfo;
}

export const name = "observability";
export const inject = ["hostInfo", "tools", "commands"];

const LIVE_LOG_BUFFER_CAP = 300;
const TOOL_ISSUES_CAP = 50;
const SLOW_TOOL_THRESHOLD_MS = 5_000;

const VALID_PLANES = new Set<LogPlane>(["desktop", "host", "renderer", "webview"]);
const VALID_MIN_LEVELS = new Set<"debug" | "info" | "warn" | "error">([
  "debug",
  "info",
  "warn",
  "error",
]);

export function apply(ctx: Context, config: ObservabilityPluginConfig = {}): void {
  const liveLogs: LogEntry[] = [];
  const toolIssues: ToolIssueEntry[] = [];
  const callStartTimes = new Map<string, number>();
  let toolFailuresSession = 0;
  let toolIssueSeq = 0;

  const hostInfo = readHostInfo(ctx);
  const getDataDir = (): string => hostInfo.dataDir;
  const getLogsDir = (): string => join(hostInfo.dataDir, "logs");
  let cachedKnownIds: { dataDir: string; at: number; ids: ReadonlySet<string> } | null = null;
  const collectKnownPluginIds = (allowCache = false): ReadonlySet<string> => {
    const dataDir = getDataDir();
    const now = Date.now();
    if (allowCache && cachedKnownIds && cachedKnownIds.dataDir === dataDir && now - cachedKnownIds.at < 2000) {
      return cachedKnownIds.ids;
    }
    const ids = new Set<string>();
    const scanDir = (dir: string): void => {
      try {
        if (!existsSync(dir)) return;
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          if (entry.isDirectory() && !entry.name.startsWith(".")) {
            ids.add(entry.name);
          }
        }
      } catch {
        // Ignore unreadable plugin directories during diagnostics collection.
      }
    };
    scanDir(join(dataDir, "plugins"));
    scanDir(join(dataDir, "bundled-plugins"));
    scanDir(join(process.cwd(), "plugins"));
    scanDir(join(process.execPath, "..", "bundled-plugins"));
    scanDir(join(process.execPath, "..", "harness", "bundled-plugins"));
    scanDir(join(process.execPath, "..", "resources", "harness", "bundled-plugins"));
    try {
      const storePath = join(dataDir, "plugins.json");
      if (existsSync(storePath)) {
        const parsed = JSON.parse(readFileSync(storePath, "utf8")) as {
          plugins?: Record<string, unknown>;
          workspacePlugins?: Record<string, unknown>;
        };
        for (const bucket of [parsed?.plugins, parsed?.workspacePlugins]) {
          if (bucket && typeof bucket === "object" && !Array.isArray(bucket)) {
            for (const id of Object.keys(bucket)) {
              if (id.trim()) ids.add(id.trim());
            }
          }
        }
      }
    } catch {
      // Ignore malformed plugins.json when gathering known IDs.
    }
    cachedKnownIds = { dataDir, at: now, ids };
    return ids;
  };

  ctx.effect(() => {
    const liveExporter: Exporter = {
      colors: false,
      levels: { default: 3 },
      export(message) {
        const formatted = redactSensitiveText(Logger.format(liveExporter, message));
        const lines = formatted.split(/\r?\n/);
        const firstLine = (lines[0] ?? "").trim();
        const stack = lines.length > 1 ? lines.slice(1).join("\n") : undefined;
        const epochMs = typeof message.ts === "number" && Number.isFinite(message.ts)
          ? message.ts
          : Date.now();
        const level: LogLevel =
          message.type === "error" || message.type === "warn" || message.type === "debug"
            ? message.type
            : "info";
        const component = message.name || "host";
        const pluginId = extractPluginId(component, firstLine, stack, collectKnownPluginIds(true));

        liveLogs.push({
          id: `live:${message.sn}`,
          timestamp: new Date(epochMs).toISOString(),
          epochMs,
          plane: "host",
          level,
          component,
          ...(pluginId === undefined ? {} : { pluginId }),
          message: firstLine,
          ...(stack === undefined || stack === "" ? {} : { stack }),
          file: "memory:live",
        });
        if (liveLogs.length > LIVE_LOG_BUFFER_CAP) {
          liveLogs.shift();
        }
      },
    };

    const disposeExporter = ctx.logger.exporter(liveExporter);

    const offPreExecute = ctx.on("tools/pre-execute", (call) => {
      if (call.id === "obs-plugins" || call.id.startsWith("obs-internal:")) {
        return undefined;
      }
      if (callStartTimes.size >= 200) {
        const oldestKey = callStartTimes.keys().next().value;
        if (oldestKey !== undefined) {
          callStartTimes.delete(oldestKey);
        }
      }
      callStartTimes.set(call.id, Date.now());
      return undefined;
    });

    const offResult = ctx.on("tools/result", (call, _env, output) => {
      if (call.id === "obs-plugins" || call.id.startsWith("obs-internal:")) {
        return;
      }
      const startedAt = callStartTimes.get(call.id);
      callStartTimes.delete(call.id);
      const durationMs = startedAt !== undefined ? Math.max(0, Date.now() - startedAt) : undefined;
      const isError = output.isError === true;

      if (isError) {
        toolFailuresSession += 1;
      }

      if (!isError && (durationMs === undefined || durationMs <= SLOW_TOOL_THRESHOLD_MS)) {
        return;
      }

      const rawPreview = output.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      const redactedPreview = redactSensitiveText(rawPreview);
      const preview = redactedPreview.length > 240
        ? `${redactedPreview.slice(0, 240)}…`
        : redactedPreview || (isError ? `${call.name} failed` : `${call.name} slow execution`);

      toolIssueSeq += 1;
      toolIssues.push({
        id: `tool:${toolIssueSeq}:${call.id}`,
        timestamp: new Date().toISOString(),
        toolName: call.name,
        ...(durationMs === undefined ? {} : { durationMs }),
        isError,
        preview,
      });
      if (toolIssues.length > TOOL_ISSUES_CAP) {
        toolIssues.shift();
      }
    });

    return () => {
      void disposeExporter();
      offPreExecute();
      offResult();
      callStartTimes.clear();
    };
  }, "observability:live-telemetry");

  const buildOverview = (dedupeOverride?: boolean): ObservabilityOverviewResult => {
    const dataDir = getDataDir();
    const logsDir = getLogsDir();
    const dedupe = dedupeOverride ?? config.dedupeMirroredStderr ?? true;
    const snap = collectDiagnosticsSnapshot(logsDir, {
      dedupeMirroredStderr: dedupe,
      liveEntries: liveLogs,
      knownPluginIds: collectKnownPluginIds(),
    });
    const lastAckedAt = readLastAckedAt(logsDir);
    const mem = process.memoryUsage();

    return {
      host: {
        version: hostInfo.version,
        protocolVersion: hostInfo.protocolVersion,
        startedAt: hostInfo.startedAt.toISOString(),
        uptimeMs: Math.max(0, Date.now() - hostInfo.startedAt.getTime()),
        pid: process.pid,
        memoryRssBytes: mem.rss,
        heapUsedBytes: mem.heapUsed,
        dataDir,
        logsDir,
      },
      logFiles: snap.logFiles,
      counts: {
        unackedCrashes: countUnackedIncidents(snap.recentIncidents, lastAckedAt),
        totalIncidents: snap.recentIncidents.length,
        errorLogsToday: snap.errorLogsToday,
        warnLogsToday: snap.warnLogsToday,
        toolFailuresSession,
      },
      pluginErrorCounts: snap.pluginErrorCounts,
      recentIncidents: snap.recentIncidents,
      recentToolIssues: [...toolIssues].reverse(),
      lastAckedAt,
    };
  };

  const queryLogs = (rawParams: ObservabilityQueryLogsParams = {}): ObservabilityQueryLogsResult => {
    const logsDir = getLogsDir();
    const today = localDayString();
    const diskDates = listAvailableLogDates(logsDir);
    const datesSet = new Set<string>(diskDates);
    if (liveLogs.length > 0) {
      datesSet.add(today);
    }
    const availableDates = [...datesSet].sort((a, b) => b.localeCompare(a));

    const dedupe = rawParams.dedupeMirroredStderr ?? config.dedupeMirroredStderr ?? true;
    const defaultLimit = clampInt(config.defaultTailLines, 200, 50, 1_000);
    const limit = clampInt(rawParams.limit, defaultLimit, 1, 2_000);

    const requestedDate = typeof rawParams.date === "string" ? rawParams.date.trim() : "";
    let targetDates: string[];
    let includeLiveOnFallback = false;

    if (requestedDate === "all") {
      targetDates = availableDates.length > 0 ? [...availableDates].reverse() : [today];
    } else if (requestedDate !== "" && requestedDate !== "latest" && requestedDate !== "today") {
      targetDates = [requestedDate];
    } else if (diskDates.includes(today) || diskDates.length === 0) {
      targetDates = [today];
    } else {
      const latestDiskDate = diskDates[0] ?? today;
      targetDates = [latestDiskDate];
      includeLiveOnFallback = true;
    }

    const knownPluginIds = collectKnownPluginIds();
    const combined: LogEntry[] = [];
    for (const d of targetDates) {
      const useLive = d === today || includeLiveOnFallback;
      combined.push(...loadDateLogEntries(logsDir, d, dedupe, useLive ? liveLogs : [], knownPluginIds));
    }

    const planeFilter =
      typeof rawParams.plane === "string" && VALID_PLANES.has(rawParams.plane as LogPlane)
        ? (rawParams.plane as LogPlane)
        : undefined;
    const minLevel =
      typeof rawParams.minLevel === "string"
      && VALID_MIN_LEVELS.has(rawParams.minLevel as "debug" | "info" | "warn" | "error")
        ? (rawParams.minLevel as "debug" | "info" | "warn" | "error")
        : "debug";
    const pluginFilter =
      typeof rawParams.pluginId === "string" && rawParams.pluginId.trim() !== ""
        ? rawParams.pluginId.trim()
        : undefined;
    const searchNeedle =
      typeof rawParams.search === "string" && rawParams.search.trim() !== ""
        ? rawParams.search.trim().toLowerCase()
        : undefined;

    const matched = combined.filter((entry) => {
      if (planeFilter !== undefined && entry.plane !== planeFilter) return false;
      if (!levelMeetsMinimum(entry.level, minLevel)) return false;
      if (pluginFilter !== undefined && entry.pluginId !== pluginFilter) return false;
      if (searchNeedle !== undefined) {
        const haystack = `${entry.component} ${entry.pluginId ?? ""} ${entry.message} ${entry.stack ?? ""}`.toLowerCase();
        if (!haystack.includes(searchNeedle)) return false;
      }
      return true;
    });

    const totalMatched = matched.length;
    const truncated = totalMatched > limit;
    const entries = truncated ? matched.slice(totalMatched - limit) : matched;

    return {
      entries,
      totalMatched,
      availableDates,
      truncated,
    };
  };

  const ackIncidents = (): ObservabilityAckResult => {
    const logsDir = getLogsDir();
    const snap = collectDiagnosticsSnapshot(logsDir, {
      dedupeMirroredStderr: config.dedupeMirroredStderr ?? true,
      liveEntries: liveLogs,
      knownPluginIds: collectKnownPluginIds(),
    });
    let maxEpochMs = Date.now();
    for (const item of snap.recentIncidents) {
      const epoch = Date.parse(item.timestamp);
      if (Number.isFinite(epoch) && epoch > maxEpochMs) {
        maxEpochMs = epoch;
      }
    }
    const acknowledgedAt = new Date(maxEpochMs).toISOString();
    writeLastAckedAt(logsDir, acknowledgedAt);
    return { acknowledgedAt };
  };

  const exportDiagnostics = (): ObservabilityExportResult =>
    exportDiagnosticsBundle(hostInfo, getDataDir(), getLogsDir());

  const queryLivePluginsViaTool = async (
    env: ToolEnv,
    pluginId?: string,
  ): Promise<{ available: boolean; items: LivePluginSummaryItem[] }> => {
    if (ctx.tools.get("qianji_inspect") === undefined) {
      return { available: false, items: [] };
    }
    try {
      const out = await ctx.tools.execute(
        {
          id: "obs-plugins",
          name: "qianji_inspect",
          args: {
            topic: "plugins",
            ...(pluginId === undefined ? {} : { pluginId }),
          },
        },
        env,
      );
      if (out.isError === true) {
        return { available: false, items: [] };
      }
      const rawText = out.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("\n")
        .trim();
      const parsed = JSON.parse(rawText) as {
        plugins?: { available?: boolean; items?: LivePluginSummaryItem[] };
      };
      return {
        available: parsed.plugins?.available === true,
        items: Array.isArray(parsed.plugins?.items) ? parsed.plugins.items : [],
      };
    } catch {
      return { available: false, items: [] };
    }
  };

  // Headless-safe RPC registration: activates when `rpc` is mounted in desktop/web mode.
  ctx.inject(["rpc"], (rpcCtx) => {
    rpcCtx.effect(
      () =>
        rpcCtx.rpc.method("observability.overview", (rawParams) => {
          const p = (typeof rawParams === "object" && rawParams !== null ? rawParams : {}) as Record<
            string,
            unknown
          >;
          const dedupeOverride =
            typeof p.dedupeMirroredStderr === "boolean" ? p.dedupeMirroredStderr : undefined;
          return buildOverview(dedupeOverride);
        }),
      "observability.overview",
    );

    rpcCtx.effect(
      () =>
        rpcCtx.rpc.method("observability.queryLogs", (rawParams) => {
          const p = (typeof rawParams === "object" && rawParams !== null
            ? rawParams
            : {}) as ObservabilityQueryLogsParams;
          return queryLogs(p);
        }),
      "observability.queryLogs",
    );

    rpcCtx.effect(
      () => rpcCtx.rpc.method("observability.ackIncidents", () => ackIncidents()),
      "observability.ackIncidents",
    );

    rpcCtx.effect(
      () => rpcCtx.rpc.method("observability.exportDiagnostics", () => exportDiagnostics()),
      "observability.exportDiagnostics",
    );
  });

  registerObservabilityToolsAndCommands(ctx, {
    buildOverview,
    queryLogs,
    getRecentToolIssues: () => [...toolIssues].reverse(),
    getToolFailuresSession: () => toolFailuresSession,
    queryLivePluginsViaTool,
  });
}
