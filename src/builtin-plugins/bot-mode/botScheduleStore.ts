/**
 * Shared schedule & side-thread state, RPC actions, and Chinese/English
 * natural-language schedule parser for `bot-mode` (`botScheduleStore.ts`).
 */
import { useCallback, useEffect, useState } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { FALLBACK_BOT_SNAPSHOT } from "./botFallbackData";
import { featuresOf } from "./botFeatures";
import { useFeatureRpc } from "./botFeatureRpc";
import { useBotRpcService, useFrontendService } from "@qianji/client";
import { createReactiveStore, useStoreValue } from "@qianji/client-store";
import type {
  BotSnapshotResult,
  ScheduledRunInfo,
  ScheduleTaskNotification,
  ScheduledTaskInfo,
} from "@qianji/protocol";
import { applyBotActionSnapshot, botDataStore, botUiStore, patchBotUi, useBotSnapshot, useBotUiState, type BotScheduledSummary } from "./botUiAtoms";
import { formatClock } from "@qianji/protocol";
import { pad2, WEEKDAY_NAMES_ZH, type BotScheduleFrequency } from "./botScheduleParser";
export { parseNaturalScheduleInput, type NaturalScheduleParseResult, type BotScheduleFrequency } from "./botScheduleParser";

export type BotScheduleSaveDraft = Omit<Partial<ScheduledTaskInfo>, "frequency"> & {
  readonly name: string;
  readonly prompt: string;
  readonly cwd?: string;
  readonly frequency?: BotScheduleFrequency;
  readonly intervalMinutes?: number;
  readonly runAt?: number;
  readonly scope?: "agent" | "bot";
};

type ExtendedTaskWire = Omit<Partial<BotScheduledSummary>, "id" | "name" | "cronOrInterval" | "enabled" | "frequency"> & {
  readonly id: string;
  readonly name: string;
  readonly frequency?: string;
  readonly enabled?: boolean;
};

const botScheduleRunsStore = createReactiveStore<readonly ScheduledRunInfo[]>([]);
/** The history is of all Bots together, so a quiet one needs a deeper read. */
const RUNS_READ = 200;
const botScheduleLoadingStore = createReactiveStore<boolean>(false);
let scheduleRefresh = 0;
let runsOf: string | undefined;
botDataStore.subscribe(() => {
  const { botId } = botDataStore.get();
  if (botId !== runsOf) {
    runsOf = botId;
    botScheduleRunsStore.set([]);
  }
  if (featuresOf(botDataStore.get()).schedule) return;
  scheduleRefresh++;
  if (botScheduleRunsStore.get().length) botScheduleRunsStore.set([]);
  botScheduleLoadingStore.set(false);
});
function buildHeartbeatSummary(pacing: BotSnapshotResult["pacing"]): BotScheduledSummary {
  const mins = Math.max(5, pacing.heartbeatIntervalMinutes || 30);
  return {
    id: "heartbeat",
    name: "Heartbeat",
    prompt: "按设定间隔检查已连接的服务与待办事项。",
    frequency: "interval",
    intervalMinutes: mins,
    cronOrInterval: `每${mins}分钟`,
    enabled: pacing.heartbeatEnabled,
    isHeartbeat: true,
  };
}

export function formatBotScheduleCadence(task: {
  readonly frequency?: string;
  readonly intervalMinutes?: number;
  readonly hour?: number;
  readonly minute?: number;
  readonly weekday?: number;
  readonly runAt?: number;
  readonly cronOrInterval?: string;
}): string {
  const h = pad2(task.hour ?? 9);
  const m = pad2(task.minute ?? 0);
  switch (task.frequency) {
    case "interval":
      return `每 ${Math.max(5, task.intervalMinutes ?? 30)} 分钟`;
    case "hourly":
      return (task.minute ?? 0) === 0 ? "每小时整点" : `每小时 :${m}`;
    case "daily":
      return `每天 ${h}:${m}`;
    case "weekdays":
      return `工作日 ${h}:${m}`;
    case "weekly":
      return `每${WEEKDAY_NAMES_ZH[task.weekday ?? 1] ?? "周一"} ${h}:${m}`;
    case "once":
      if (typeof task.runAt === "number" && Number.isFinite(task.runAt)) {
        const dt = new Date(task.runAt);
        return `单次 · ${dt.getMonth() + 1}/${dt.getDate()} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
      }
      return "单次定时";
    default:
      return task.cronOrInterval || "定时执行";
  }
}

export function formatRelativeNextRun(nextRunAt?: number | null, nowMs: number = Date.now()): string {
  if (typeof nextRunAt !== "number" || !Number.isFinite(nextRunAt) || nextRunAt <= 0) return "";
  const diffMs = nextRunAt - nowMs;
  if (diffMs <= 0) return "即将执行";
  if (diffMs < 60_000) return "1 分钟内";
  if (diffMs < 3_600_000) return `${Math.max(1, Math.round(diffMs / 60_000))} 分钟后`;

  const now = new Date(nowMs);
  const target = new Date(nextRunAt);
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const dayDiff = Math.round((startTarget - startToday) / 86_400_000);
  const hm = formatClock(nextRunAt);
  if (dayDiff === 0) return `今天 ${hm}`;
  if (dayDiff === 1) return `明天 ${hm}`;
  return `${target.getMonth() + 1}月${target.getDate()}日 ${hm}`;
}

/** Tasks and runs name their Bot, except those of the first one. */
function ofCurrentBot(item: { readonly botId?: string }): boolean {
  return item.botId === botDataStore.get().botId;
}

export function mapWireTaskToSummary(raw: ExtendedTaskWire): BotScheduledSummary {
  return {
    ...raw,
    id: raw.id,
    name: raw.name,
    frequency: (raw.frequency ?? "daily") as BotScheduledSummary["frequency"],
    cronOrInterval: formatBotScheduleCadence(raw),
    enabled: raw.enabled !== false,
    running: raw.running === true,
    isHeartbeat: false,
  };
}

export function syncBotScheduledTasks(
  wireTasks: readonly ExtendedTaskWire[] | null | undefined,
  pacing: BotSnapshotResult["pacing"] = botDataStore.get().pacing,
): void {
  const heartbeat = featuresOf(botDataStore.get()).patrol ? [buildHeartbeatSummary(pacing)] : [];
  if (!Array.isArray(wireTasks)) {
    const existingCustom = botUiStore.get().scheduledTasks.filter((t) => !t.isHeartbeat && t.id !== "heartbeat");
    patchBotUi({ scheduledTasks: [...heartbeat, ...existingCustom] });
    return;
  }
  patchBotUi({
    scheduledTasks: [
      ...heartbeat,
      ...wireTasks
        .filter((t) => t.id !== "heartbeat" && (t as { scope?: string }).scope !== "agent" && ofCurrentBot(t as { botId?: string }))
        .map(mapWireTaskToSummary),
    ],
  });
}

export function applyScheduleTaskNotification(payload: ScheduleTaskNotification): void {
  if (!featuresOf(botDataStore.get()).schedule) return;
  if (typeof payload?.id !== "string") return;
  const current = botUiStore.get().scheduledTasks;
  if ("deleted" in payload) {
    patchBotUi({ scheduledTasks: current.filter((t) => t.id !== payload.id) });
    return;
  }
  if (payload.task.scope === "agent" || !ofCurrentBot(payload.task)) return;
  const prevItem = current.find((t) => t.id === payload.id);
  const updated = mapWireTaskToSummary({ ...payload.task, running: prevItem?.running });
  const exists = current.some((t) => t.id === payload.id);
  patchBotUi({ scheduledTasks: exists ? current.map((t) => (t.id === payload.id ? updated : t)) : [...current, updated] });
}

export function applyScheduleRunNotification(run: ScheduledRunInfo): void {
  if (!featuresOf(botDataStore.get()).schedule) return;
  if (typeof run?.id !== "string" || typeof run.taskId !== "string" || !ofCurrentBot(run)) return;
  botScheduleRunsStore.set((prev) =>
    prev.some((r) => r.id === run.id) ? prev.map((r) => (r.id === run.id ? run : r)) : [run, ...prev].slice(0, 100),
  );
  botUiStore.set((prev) => ({
    ...prev,
    scheduledTasks: prev.scheduledTasks.map((t) =>
      t.id === run.taskId
        ? {
            ...t,
            running: run.status === "running",
            lastRunAt: run.finishedAt ?? run.startedAt,
            lastStatus: run.status,
            lastMessage: run.output ? run.output.slice(0, 140) : t.lastMessage,
          }
        : t,
    ),
  }));
}

export function useBotScheduleManager(ctx?: Context) {
  const rpcService = useFeatureRpc(useBotRpcService(ctx));
  const navigationService = useFrontendService("navigationService", ctx);
  const workspaceService = useFrontendService("workspaceService", ctx);
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const enabled = snapshot !== FALLBACK_BOT_SNAPSHOT && featuresOf(snapshot).schedule;
  const runs = useStoreValue(botScheduleRunsStore);
  const loading = useStoreValue(botScheduleLoadingStore);

  const [saving, setSaving] = useState(false);
  const [pendingIds, setPendingIds] = useState<readonly string[]>([]);
  const pending = useCallback((id: string, active: boolean) => {
    setPendingIds((ids) => active ? [...ids, id] : ids.filter((item) => item !== id));
  }, []);

  const reportError = useCallback((label: string, error: unknown) => {
    navigationService?.showToast(error instanceof Error ? `${label}：${error.message}` : label, "error");
  }, [navigationService]);

  const requireRpc = useCallback(() => {
    if (!rpcService) throw new Error("后台未连接，请稍后重试");
    return rpcService;
  }, [rpcService]);

  const refreshSchedules = useCallback(async () => {
    if (!rpcService || !featuresOf(botDataStore.get()).schedule) return;
    const generation = ++scheduleRefresh;
    botScheduleLoadingStore.set(true);
    try {
      const [tasks, history] = await Promise.allSettled([
        rpcService.call("schedule.list", {}),
        rpcService.call("schedule.runs", { limit: RUNS_READ }),
      ]);
      if (generation !== scheduleRefresh) return;
      if (tasks.status === "fulfilled") syncBotScheduledTasks(tasks.value.tasks);
      else reportError("刷新预定任务失败", tasks.reason);
      if (history.status === "fulfilled") botScheduleRunsStore.set(history.value.runs.filter(ofCurrentBot).slice(0, 40));
      else reportError("读取任务历史失败", history.reason);
    } finally {
      if (generation === scheduleRefresh) botScheduleLoadingStore.set(false);
    }
  }, [rpcService, reportError]);

  useEffect(() => {
    if (enabled && rpcService) void refreshSchedules();
  }, [enabled, refreshSchedules, rpcService, snapshot.botId]);

  const saveTask = useCallback(
    async (draft: BotScheduleSaveDraft): Promise<ScheduledTaskInfo | null> => {
      if (saving) return null;
      setSaving(true);
      try {
        const cwd = draft.cwd || snapshot.botCwd || workspaceService?.getSnapshot().cwd || "";
        const res = await requireRpc().call("schedule.save", {
          task: { ...draft, scope: "bot", ...(snapshot.botId ? { botId: snapshot.botId } : {}), cwd, permissionMode: draft.permissionMode ?? "ask" },
        });
        if (!res?.task?.id) throw new Error("后台未返回任务");
        applyScheduleTaskNotification({ id: res.task.id, task: res.task });
        navigationService?.showToast(`已保存预定任务：${draft.name}`, "info");
        return res.task;
      } catch (err) {
        reportError("保存预定任务失败", err);
        return null;
      } finally {
        setSaving(false);
      }
    },
    [navigationService, reportError, requireRpc, saving, snapshot.botCwd, snapshot.botId, workspaceService],
  );

  const toggleTaskEnabled = useCallback(
    async (task: BotScheduledSummary): Promise<void> => {
      pending(task.id, true);
      try {
        const rpc = requireRpc();
        if (task.isHeartbeat || task.id === "heartbeat") {
          const res = await rpc.call("bot.configure", { pacing: { heartbeatEnabled: !snapshot.pacing.heartbeatEnabled } });
          if (!res?.snapshot) throw new Error("后台未返回巡检状态");
          applyBotActionSnapshot(res.snapshot);
          syncBotScheduledTasks(null, res.snapshot.pacing);
        } else {
          const res = await rpc.call("schedule.save", { task: { ...task, enabled: !task.enabled, scope: "bot" } });
          if (!res?.task?.id) throw new Error("后台未返回任务");
          applyScheduleTaskNotification({ id: task.id, task: res.task });
        }
      } catch (err) {
        reportError("更改任务状态失败", err);
      } finally {
        pending(task.id, false);
      }
    },
    [pending, reportError, requireRpc, snapshot.pacing.heartbeatEnabled],
  );

  const runTaskNow = useCallback(
    async (task: BotScheduledSummary): Promise<ScheduledRunInfo | null> => {
      pending(task.id, true);
      try {
        const rpc = requireRpc();
        if (task.isHeartbeat || task.id === "heartbeat") {
          const res = await rpc.call("bot.patrol.runNow", { force: true });
          if (res?.snapshot) applyBotActionSnapshot(res.snapshot);
          if (!res?.triggered) throw new Error(res?.summary || "巡检未触发");
          navigationService?.showToast("已立即触发 Heartbeat 巡检", "info");
          return null;
        }
        const { run } = await rpc.call("schedule.run", { id: task.id });
        if (!run?.id) throw new Error("后台未返回运行记录");
        applyScheduleRunNotification(run);
        if (run.status === "success") navigationService?.showToast(`已完成运行：${task.name}`, "info");
        else if (run.status === "running") navigationService?.showToast(`已启动运行：${task.name}`, "info");
        else if (run.status === "cancelled") navigationService?.showToast("任务已取消", "info");
        else navigationService?.showToast(run.output || "任务执行失败", "error");
        return run;
      } catch (err) {
        reportError("立即运行失败", err);
        return null;
      } finally {
        pending(task.id, false);
      }
    },
    [navigationService, pending, reportError, requireRpc],
  );

  const cancelTaskRun = useCallback(async (taskId: string): Promise<void> => {
    try {
      await requireRpc().call("schedule.cancel", { id: taskId });
      await refreshSchedules();
    } catch (err) {
      reportError("取消运行失败", err);
    }
  }, [refreshSchedules, reportError, requireRpc]);

  const deleteTask = useCallback(async (taskId: string): Promise<boolean> => {
    if (taskId === "heartbeat") return false;
    pending(taskId, true);
    try {
      await requireRpc().call("schedule.delete", { id: taskId });
      applyScheduleTaskNotification({ id: taskId, deleted: true });
      if (botUiStore.get().selectedScheduledTaskId === taskId) patchBotUi({ selectedScheduledTaskId: null });
      navigationService?.showToast("已删除预定任务", "info");
      return true;
    } catch (err) {
      reportError("删除预定任务失败", err);
      return false;
    } finally {
      pending(taskId, false);
    }
  }, [navigationService, pending, reportError, requireRpc]);

  const fetchRunsForTask = useCallback(async (taskId?: string, limit: number = 30): Promise<readonly ScheduledRunInfo[]> => {
    if (!featuresOf(botDataStore.get()).schedule || taskId === "heartbeat") return [];
    try {
      const { runs } = await requireRpc().call("schedule.runs", { ...(taskId ? { taskId } : {}), limit });
      if (!taskId) botScheduleRunsStore.set(runs.filter(ofCurrentBot));
      return taskId ? runs : runs.filter(ofCurrentBot);
    } catch (err) {
      reportError("读取任务历史失败", err);
      return botScheduleRunsStore.get().filter((run) => !taskId || run.taskId === taskId);
    }
  }, [reportError, requireRpc]);

  const updateSideChat = useCallback(async (id: string, patch: { title?: string; pinned?: boolean; archived?: boolean }): Promise<void> => {
    try {
      const { thread } = await requireRpc().call("bot.sideChat.update", { id, ...patch });
      if (!thread) throw new Error("会话不存在");
      botDataStore.set((prev) => ({ ...prev, sideThreads: prev.sideThreads.map((th) => th.id === id ? thread : th) }));
    } catch (err) {
      reportError("更新会话失败", err);
    }
  }, [reportError, requireRpc]);

  return { tasks: ui.scheduledTasks, runs, pendingIds, saving, loading: loading || saving, refreshSchedules, saveTask, toggleTaskEnabled, runTaskNow, cancelTaskRun, deleteTask, fetchRunsForTask, updateSideChat };
}
