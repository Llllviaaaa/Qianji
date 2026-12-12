import { formatBytesMb, formatUptime, summarizeIncidents } from "./format.ts";
import type { Context } from "@deepseek-ai/cordis";
import "@qianji/commands";
import { textOutput, type ToolEnv } from "@qianji/tools";
import {
  clampInt,
  type LivePluginSummaryItem,
} from "./exporter.ts";
import type {
  ObservabilityOverviewResult,
  ObservabilityQueryLogsParams,
  ObservabilityQueryLogsResult,
  ToolIssueEntry,
} from "./types.ts";

export interface ObservabilityService {
  buildOverview(dedupeOverride?: boolean): ObservabilityOverviewResult;
  queryLogs(rawParams?: ObservabilityQueryLogsParams): ObservabilityQueryLogsResult;
  getRecentToolIssues(): ToolIssueEntry[];
  getToolFailuresSession(): number;
  queryLivePluginsViaTool(
    env: ToolEnv,
    pluginId?: string,
  ): Promise<{ available: boolean; items: LivePluginSummaryItem[] }>;
}

export function registerObservabilityToolsAndCommands(
  ctx: Context,
  service: ObservabilityService,
): void {
  // Read-only Agent self-diagnostic tool (`readOnly: true` runs without approval prompts).
  ctx.tools.register({
    name: "observability_inspect",
    description:
      "Read-only system observability & crash forensics tool: inspect Desktop/Host/WebView crash records (`闪退`), unified 3-plane logs (`desktop-*.log` + `host-*.log`), plugin health (`error` / `clientError` stacks + historical error counts), and slow/failed tool calls.",
    readOnly: true,
    parameters: {
      type: "object",
      properties: {
        topic: {
          type: "string",
          description:
            'Diagnostic topic: "overview" | "crashes" | "logs" | "plugins" | "tools" (default: "overview")',
        },
        plane: {
          type: "string",
          description: 'Plane filter: "all" | "desktop" | "host" | "renderer" | "webview"',
        },
        minLevel: {
          type: "string",
          description: 'Minimum severity when topic="logs": "debug" | "info" | "warn" | "error"',
        },
        search: {
          type: "string",
          description: "Case-insensitive keyword filter for summaries, messages, or stack traces",
        },
        pluginId: {
          type: "string",
          description: "Optional plugin ID filter for crashes, logs, or plugin health",
        },
        date: {
          type: "string",
          description: 'Log date in YYYY-MM-DD format (or "all" across retained log files)',
        },
        limit: {
          type: "integer",
          description: "Maximum items to return (1..500)",
        },
      },
    },
    async execute(args, env) {
      const topic =
        typeof args.topic === "string" && args.topic.trim() !== ""
          ? args.topic.trim()
          : "overview";
      const pluginId =
        typeof args.pluginId === "string" && args.pluginId.trim() !== ""
          ? args.pluginId.trim()
          : undefined;
      const search =
        typeof args.search === "string" && args.search.trim() !== ""
          ? args.search.trim().toLowerCase()
          : undefined;

      if (topic === "overview") {
        return textOutput(JSON.stringify(service.buildOverview(), null, 2));
      }

      if (topic === "crashes") {
        const overview = service.buildOverview();
        const limit = clampInt(args.limit, 30, 1, 200);
        const plane =
          typeof args.plane === "string" && args.plane !== "all" ? args.plane.trim() : undefined;
        const filtered = overview.recentIncidents
          .filter((item) => {
            if (plane !== undefined && item.plane !== plane) return false;
            if (pluginId !== undefined && item.pluginId !== pluginId) return false;
            if (search !== undefined) {
              const hay = `${item.kind} ${item.pluginId ?? ""} ${item.summary} ${item.detail ?? ""}`.toLowerCase();
              if (!hay.includes(search)) return false;
            }
            return true;
          })
          .slice(0, limit);
        return textOutput(
          JSON.stringify(
            {
              lastAckedAt: overview.lastAckedAt,
              unackedCrashes: overview.counts.unackedCrashes,
              totalIncidents: overview.counts.totalIncidents,
              matchedCount: filtered.length,
              incidents: filtered,
            },
            null,
            2,
          ),
        );
      }

      if (topic === "logs") {
        const result = service.queryLogs({
          ...(typeof args.date === "string" ? { date: args.date } : {}),
          ...(typeof args.plane === "string"
            ? { plane: args.plane as ObservabilityQueryLogsParams["plane"] }
            : {}),
          ...(typeof args.minLevel === "string"
            ? { minLevel: args.minLevel as ObservabilityQueryLogsParams["minLevel"] }
            : {}),
          ...(typeof args.search === "string" ? { search: args.search } : {}),
          ...(pluginId === undefined ? {} : { pluginId }),
          limit: clampInt(args.limit, 80, 1, 500),
        });
        return textOutput(JSON.stringify(result, null, 2));
      }

      if (topic === "plugins") {
        const overview = service.buildOverview();
        const live = await service.queryLivePluginsViaTool(env, pluginId);
        const limit = clampInt(args.limit, 40, 1, 200);
        const enrichedItems = live.items.map((item) => {
          const id = item.id ?? "";
          const historicalErrors = id !== "" ? (overview.pluginErrorCounts[id] ?? 0) : 0;
          const unhealthy =
            item.status === "errored"
            || Boolean(item.error)
            || Boolean(item.clientError)
            || (Array.isArray(item.missingInject) && item.missingInject.length > 0)
            || historicalErrors > 0;
          return {
            ...item,
            historicalErrorCount: historicalErrors,
            unhealthy,
          };
        });
        const recentPluginLogs = service
          .queryLogs({
            date: "all",
            minLevel: "warn",
            ...(pluginId === undefined ? {} : { pluginId }),
            limit,
          })
          .entries.filter((entry) => entry.pluginId !== undefined);
        const recentPluginIncidents = overview.recentIncidents.filter((inc) =>
          pluginId !== undefined ? inc.pluginId === pluginId : inc.pluginId !== undefined,
        );

        return textOutput(
          JSON.stringify(
            {
              livePluginsAvailable: live.available,
              unhealthyPlugins: enrichedItems.filter((item) => item.unhealthy),
              allPlugins: enrichedItems,
              pluginErrorCounts:
                pluginId !== undefined
                  ? { [pluginId]: overview.pluginErrorCounts[pluginId] ?? 0 }
                  : overview.pluginErrorCounts,
              recentPluginIncidents: recentPluginIncidents.slice(0, limit),
              recentPluginLogs,
            },
            null,
            2,
          ),
        );
      }

      if (topic === "tools") {
        const limit = clampInt(args.limit, 30, 1, 100);
        const issues = service
          .getRecentToolIssues()
          .filter((item) =>
            search === undefined
              ? true
              : `${item.toolName} ${item.preview}`.toLowerCase().includes(search),
          )
          .slice(0, limit);
        return textOutput(
          JSON.stringify(
            {
              toolFailuresSession: service.getToolFailuresSession(),
              matchedCount: issues.length,
              issues,
            },
            null,
            2,
          ),
        );
      }

      return textOutput(
        `Unknown topic "${topic}". Expected one of: overview, crashes, logs, plugins, tools.`,
        true,
      );
    },
  });

  // Slash command `/logs` (`[crashes | plugins | <关键词>]`)
  ctx.commands.register({
    name: "logs",
    argsHint: "[crashes | plugins | <关键词>]",
    description: "查看三端闪退取证记录、插件异常堆栈与最新错误日志摘要（无参数时打开可观测面板）",
    source: "plugin",
    async execute(rawArgs, env) {
      const arg = rawArgs.trim();
      const lower = arg.toLowerCase();
      const overview = service.buildOverview();
      const toolEnv: ToolEnv = {
        sessionId: env.sessionId ?? "",
        cwd: env.cwd,
        signal: env.signal,
      };

      if (lower === "crashes" || lower === "crash") {
        const events = summarizeIncidents(overview);
        const lines: string[] = [
          `### 闪退与异常取证报告`,
          ``,
          `- **日志目录**：\`${overview.host.logsDir}\``,
          `- **最近异常**：**${overview.counts.totalIncidents}** 组，累计 **${events.occurrences}** 次（今日未读 ${events.todayUnread} 组，历史未读 ${events.historyUnread} 组）`,
          ``,
        ];
        if (overview.recentIncidents.length === 0) {
          lines.push(`暂未检测到桌面闪退、Sidecar 异常退出或未捕获异常记录。`);
        } else {
          for (const inc of overview.recentIncidents.slice(0, 12)) {
            const pluginTag = inc.pluginId !== undefined ? ` · 插件 \`${inc.pluginId}\`` : "";
            lines.push(
              `- **[${inc.plane.toUpperCase()} / ${inc.kind}]** \`${inc.timestamp}\`${pluginTag}：${inc.summary}`,
            );
            if (inc.detail !== undefined) {
              const snippet = inc.detail.split(/\r?\n/).slice(0, 4).join("\n  ");
              lines.push(`  \`\`\`text\n  ${snippet}\n  \`\`\``);
            }
          }
        }
        return { output: lines.join("\n") };
      }

      if (lower === "plugins" || lower === "plugin") {
        const live = await service.queryLivePluginsViaTool(toolEnv);
        const unhealthyLive = live.items.filter(
          (p) =>
            p.status === "errored"
            || Boolean(p.error)
            || Boolean(p.clientError)
            || (Array.isArray(p.missingInject) && p.missingInject.length > 0),
        );
        const errorCountEntries = Object.entries(overview.pluginErrorCounts).sort(
          (a, b) => b[1] - a[1],
        );
        const lines: string[] = [
          `### 插件健康诊断摘要`,
          ``,
          `- **已加载插件数**：${live.available ? `${live.items.length} 个` : "（当前环境未挂载实时列表）"}`,
          `- **当前异常插件**：**${unhealthyLive.length}** 个`,
          `- **日志归因报错插件**：**${errorCountEntries.length}** 个`,
          ``,
        ];

        if (unhealthyLive.length === 0 && errorCountEntries.length === 0) {
          lines.push(`所有插件运行正常，未发现加载报错、渲染熔断或历史异常堆栈。`);
        } else {
          for (const p of unhealthyLive) {
            lines.push(
              `- **\`${p.id ?? "unknown"}\`**（状态：\`${p.status ?? "unknown"}\`，层级：\`${p.tier ?? "-"}\`）`,
            );
            if (p.error) {
              lines.push(`  - Host 错误：\`${p.error.split(/\r?\n/)[0]}\``);
            }
            if (p.clientError) {
              lines.push(
                `  - 前端熔断 (\`${p.clientError.phase ?? "render"}\`)：\`${p.clientError.message ?? ""}\``,
              );
            }
          }
          if (errorCountEntries.length > 0) {
            lines.push(
              `- **历史日志报错统计**：${errorCountEntries.map(([id, cnt]) => `\`${id}\` (${cnt})`).join("、")}`,
            );
          }
        }
        return { output: lines.join("\n") };
      }

      if (arg !== "") {
        const logs = service.queryLogs({ date: "all", search: arg, limit: 15 });
        const lines: string[] = [
          `### 日志检索结果：\`${arg}\`（共匹配 ${logs.totalMatched} 条）`,
          ``,
        ];
        if (logs.entries.length === 0) {
          lines.push(`未在最近日志中找到包含 \`${arg}\` 的记录。`);
        } else {
          for (const entry of logs.entries) {
            const pluginBadge = entry.pluginId !== undefined ? ` (plugin:${entry.pluginId})` : "";
            lines.push(
              `- \`${entry.timestamp}\` **[${entry.level.toUpperCase()}]** \`[${entry.plane}:${entry.component}]\`${pluginBadge} ${entry.message}`,
            );
          }
        }
        return { output: lines.join("\n") };
      }

      // Default `/logs` summary (used in CLI / headless or direct command invocation)
      const events = summarizeIncidents(overview);
      const recentProblems = service.queryLogs({ minLevel: "warn", limit: 10 });
      const live = await service.queryLivePluginsViaTool(toolEnv);
      const unhealthyCount = live.items.filter(
        (p) => p.status === "errored" || Boolean(p.error) || Boolean(p.clientError),
      ).length;

      const lines: string[] = [
        `### 系统可观测与诊断概览`,
        ``,
        `- **Host 运行状态**：v${overview.host.version} · PID \`${overview.host.pid}\` · 已运行 \`${formatUptime(overview.host.uptimeMs)}\` · 内存 \`${formatBytesMb(overview.host.memoryRssBytes)}\``,
        `- **日志目录**：\`${overview.host.logsDir}\`（文件 ${overview.logFiles.length} 个）`,
        `- **异常统计**：最近 ${overview.counts.totalIncidents} 组，累计 ${events.occurrences} 次 · 今日未读 ${events.todayUnread} 组 · 历史未读 ${events.historyUnread} 组`,
        `- **日志与工具**：今日错误 **${overview.counts.errorLogsToday}** 条 · 今日警告 **${overview.counts.warnLogsToday}** 条 · 工具失败 **${overview.counts.toolFailuresSession}** 次`,
        `- **插件健康**：当前异常插件 **${unhealthyCount}** 个 · 历史报错归因 **${Object.keys(overview.pluginErrorCounts).length}** 个`,
      ];

      if (overview.recentIncidents.length > 0) {
        lines.push(``, `#### 最近闪退与严重异常`);
        for (const inc of overview.recentIncidents.slice(0, 5)) {
          const pluginTag = inc.pluginId !== undefined ? ` (\`${inc.pluginId}\`)` : "";
          lines.push(`- **[${inc.plane}/${inc.kind}]** \`${inc.timestamp}\`${pluginTag}：${inc.summary}`);
        }
      }

      if (recentProblems.entries.length > 0) {
        lines.push(``, `#### 最新警告与错误日志`);
        for (const entry of recentProblems.entries) {
          lines.push(
            `- \`${entry.timestamp}\` **[${entry.level.toUpperCase()}]** \`[${entry.plane}:${entry.component}]\` ${entry.message}`,
          );
        }
      }

      return { output: lines.join("\n") };
    },
  });
}
