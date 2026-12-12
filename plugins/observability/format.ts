// Shared by the host half (command output, export) and the client half of this plugin.
import type { ObservabilityOverviewResult } from "./types";

/** A grouped incident carries its latest timestamp and the burst's total occurrences. */
export function summarizeIncidents(
  overview: Pick<ObservabilityOverviewResult, "lastAckedAt" | "recentIncidents">,
  now = new Date(),
) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const ack = Date.parse(overview.lastAckedAt ?? "");
  const unreadIds = new Set<string>();
  let today = 0;
  let todayUnread = 0;
  let occurrences = 0;
  for (const item of overview.recentIncidents) {
    const time = Date.parse(item.timestamp);
    const isToday = time >= start && time < end;
    if (isToday) today++;
    if (!Number.isFinite(ack) || !Number.isFinite(time) || time > ack) {
      unreadIds.add(item.id);
      if (isToday) todayUnread++;
    }
    occurrences += item.occurrences ?? 1;
  }
  return { unreadIds, today, todayUnread, historyUnread: unreadIds.size - todayUnread, occurrences };
}

export function formatUptime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0s";
  const sec = Math.floor(ms / 1_000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ${sec % 60}s`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m`;
}

export function formatBytesMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
