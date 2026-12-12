import type { Frequency } from "@qianji/protocol";
import type { ScheduledTask } from "../types";

export type ScheduleTaskTimingLike = Omit<ScheduledTask, "frequency"> & {
  frequency: Frequency;
  intervalMinutes?: number | null;
  runAt?: number | null;
};

export function scheduleSummary(task: ScheduleTaskTimingLike): string {
  const pad2 = (n: number) => String(n).padStart(2, "0");
  const time = `${pad2(task.hour)}:${pad2(task.minute)}`;
  if (task.frequency === "interval") {
    const mins = Math.max(5, Math.min(1440, Math.round(task.intervalMinutes ?? 30)));
    return `每 ${mins} 分钟`;
  }
  if (task.frequency === "once") {
    if (typeof task.runAt === "number" && Number.isFinite(task.runAt)) {
      const d = new Date(task.runAt);
      return `单次 · ${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    }
    return "单次 · 请设置日期和时间";
  }
  if (task.frequency === "hourly") return `每小时的 ${pad2(task.minute)} 分`;
  if (task.frequency === "daily") return `每天 ${time}`;
  if (task.frequency === "weekdays") return `工作日 ${time}`;
  return `每周${["日", "一", "二", "三", "四", "五", "六"][task.weekday]} ${time}`;
}

export function formatScheduleTime(timestamp?: number | null): string {
  if (!timestamp) return "尚未安排";
  return new Date(timestamp).toLocaleString([], {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
