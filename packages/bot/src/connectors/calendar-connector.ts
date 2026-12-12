/**
 * Real ICS Calendar / Meeting connector.
 *
 * Parses RFC 5545 `.ics` feeds (remote `https://` / `webcal://` subscriptions or local files),
 * detects same-day schedule conflicts, identifies upcoming meetings within `leadMinutes`,
 * and calculates open focus blocks.
 */
import { operationSignal } from "../bot-features.ts";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { BotCalendarConnectorConfig, BotCalendarEventSummary } from "@qianji/protocol";
import { formatClock } from "@qianji/protocol";
import { eventsInWindow } from "./ics-events.ts";

export interface CalendarSyncResult {
  todayEvents: BotCalendarEventSummary[];
  conflicts: Array<{ first: string; second: string; overlapLabel: string }>;
  upcomingSoon: BotCalendarEventSummary[];
  freeBlocks: Array<{ startLabel: string; endLabel: string; minutes: number }>;
}

export interface CalendarDayEvent {
  readonly id: string;
  readonly title: string;
  readonly startAt: number;
  readonly endAt: number;
  readonly location?: string;
}

/**
 * Today's digest, for every calendar source: pairwise conflicts, meetings
 * starting within `leadMinutes`, and >= 30 minute free blocks between 09:00 and
 * 18:00. `events` must already be limited to today and sorted by start.
 */
export function summarizeCalendarDay(
  events: readonly CalendarDayEvent[],
  nowMs: number,
  leadMinutes: number,
): CalendarSyncResult {
  const now = new Date(nowMs);
  const conflicts: CalendarSyncResult["conflicts"] = [];
  const conflictMap = new Map<string, string>();
  for (let i = 0; i < events.length; i += 1) {
    for (let j = i + 1; j < events.length; j += 1) {
      const a = events[i];
      const b = events[j];
      if (!a || !b) continue;
      if (b.startAt < a.endAt && a.startAt < b.endAt) {
        const overlapStart = Math.max(a.startAt, b.startAt);
        const overlapEnd = Math.min(a.endAt, b.endAt);
        conflicts.push({
          first: a.title,
          second: b.title,
          overlapLabel: `${formatClock(overlapStart)}–${formatClock(overlapEnd)}`,
        });
        conflictMap.set(a.id, b.title);
        conflictMap.set(b.id, a.title);
      }
    }
  }

  const todayEvents: BotCalendarEventSummary[] = events.map((ev) => ({
    id: ev.id,
    title: ev.title,
    startAt: ev.startAt,
    endAt: ev.endAt,
    timeRangeLabel: `${formatClock(ev.startAt)}–${formatClock(ev.endAt)}`,
    ...(ev.location ? { location: ev.location } : {}),
    ...(conflictMap.has(ev.id) ? { conflictWith: conflictMap.get(ev.id) } : {}),
  }));

  const leadMs = Math.max(1, leadMinutes) * 60_000;
  const upcomingSoon = todayEvents.filter((ev) => ev.startAt >= nowMs && ev.startAt - nowMs <= leadMs);

  const workStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 0, 0, 0).getTime();
  const workEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 0, 0, 0).getTime();
  let cursor = Math.max(workStart, nowMs);
  const freeBlocks: CalendarSyncResult["freeBlocks"] = [];
  for (const ev of todayEvents) {
    if (ev.endAt <= cursor) continue;
    if (ev.startAt > cursor) {
      const endSlot = Math.min(ev.startAt, workEnd);
      const mins = Math.floor((endSlot - cursor) / 60_000);
      if (mins >= 30) {
        freeBlocks.push({ startLabel: formatClock(cursor), endLabel: formatClock(endSlot), minutes: mins });
      }
    }
    cursor = Math.max(cursor, ev.endAt);
  }
  if (cursor < workEnd) {
    const mins = Math.floor((workEnd - cursor) / 60_000);
    if (mins >= 30) {
      freeBlocks.push({ startLabel: formatClock(cursor), endLabel: formatClock(workEnd), minutes: mins });
    }
  }
  return { todayEvents, upcomingSoon, conflicts, freeBlocks };
}

export function parseIcsText(rawIcs: string, nowMs = Date.now(), leadMinutes = 15): CalendarSyncResult {
  const d = new Date(nowMs);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  return summarizeCalendarDay(eventsInWindow(rawIcs, start, end), nowMs, leadMinutes);
}

function readLocalIcsSources(pathOrDir: string): string[] {
  const clean = pathOrDir.trim();
  if (!clean) return [];
  if (!existsSync(clean)) throw new Error("本地日历路径不存在，请检查文件或文件夹路径");
  const st = statSync(clean);
  const readCalendar = (file: string) => {
    const content = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
    if (!/^BEGIN:(?:VCALENDAR|VEVENT)\s*$/im.test(content)) throw new Error("文件中没有可识别的 ICS 日历数据");
    return content;
  };
  if (st.isFile()) return [readCalendar(clean)];
  if (!st.isDirectory()) throw new Error("请选择日历文件或文件夹");
  const files = readdirSync(clean, { withFileTypes: true }).filter((e) => e.isFile() && /\.ics$/i.test(e.name));
  if (!files.length) throw new Error("文件夹内没有 .ics 日历文件");
  return files.map((e) => readCalendar(join(clean, e.name)));
}

export async function syncCalendarEvents(
  config: BotCalendarConnectorConfig,
  nowMs = Date.now(),
  signal?: AbortSignal,
): Promise<CalendarSyncResult> {
  const payloads: string[] = [...readLocalIcsSources(config.localIcsPath)];
  const rawUrl = config.icsUrl.trim().replace(/^webcal:\/\//i, "https://");
  if (rawUrl !== "") {
    const res = await fetch(rawUrl, { signal: operationSignal(10_000, signal) });
    if (!res.ok) {
      throw new Error(`日历订阅拉取失败：HTTP ${res.status}`);
    }
    payloads.push(await res.text());
  }
  if (payloads.length === 0) {
    throw new Error("请填写日历 .ics 订阅链接或本地 .ics 文件路径");
  }

  return parseIcsText(payloads.join("\n"), nowMs, config.leadMinutes || 15);
}