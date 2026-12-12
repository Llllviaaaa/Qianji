import type { CalendarDayEvent } from "./calendar-connector.ts";

const DAY = 86_400_000;
const weekdays = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

interface Field {
  value: string;
  zone?: string;
}

interface IcsEvent {
  uid?: string;
  title?: string;
  location?: string;
  start?: Field;
  end?: Field;
  duration?: number;
  rule?: string;
  excluded: Field[];
  additional: Field[];
  recurrenceId?: Field;
  cancelled?: boolean;
  transparent?: boolean;
}

function unescapeText(value: string): string {
  return value.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();
}

// Read whole events before expanding any of them: an exception can appear
// before or after the series it overrides, and a cancellation may lack DTSTART.
function readEvents(raw: string): IcsEvent[] {
  const events: IcsEvent[] = [];
  let item: IcsEvent | undefined;
  let nested = 0;
  for (const line of raw.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    const boundary = line.indexOf(":");
    if (boundary < 1) continue;
    const [key, ...params] = line.slice(0, boundary).split(";");
    const value = line.slice(boundary + 1).trim();
    const prop = key?.toUpperCase();
    if (prop === "BEGIN" && value.toUpperCase() === "VEVENT") {
      item = { excluded: [], additional: [] };
      nested = 0;
      continue;
    }
    if (!item) continue;
    if (prop === "BEGIN") { nested++; continue; }
    if (prop === "END") {
      if (nested) { nested--; continue; }
      if (value.toUpperCase() === "VEVENT") events.push(item);
      item = undefined;
      continue;
    }
    if (nested) continue;
    const zone = params.find((p) => /^TZID=/i.test(p))?.slice(5).replace(/^"|"$/g, "");
    switch (prop) {
      case "UID": item.uid = unescapeText(value); break;
      case "SUMMARY": item.title = unescapeText(value); break;
      case "LOCATION": item.location = unescapeText(value); break;
      case "DTSTART": item.start = { value, zone }; break;
      case "DTEND": item.end = { value, zone }; break;
      case "STATUS": item.cancelled = value.toUpperCase() === "CANCELLED"; break;
      case "TRANSP": item.transparent = value.toUpperCase() === "TRANSPARENT"; break;
      case "RRULE": item.rule = value.toUpperCase(); break;
      case "RECURRENCE-ID": item.recurrenceId = { value, zone }; break;
      case "EXDATE": case "RDATE":
        for (const date of value.split(",")) (prop === "EXDATE" ? item.excluded : item.additional).push({ value: date, zone });
        break;
      case "DURATION": {
        const parts = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
        if (!parts) throw new Error(`无法识别日历时长：${value}`);
        const [, w, d, h, m, s] = parts;
        item.duration = (Number(w ?? 0) * 7 + Number(d ?? 0)) * DAY +
          (Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0)) * 1000;
        break;
      }
    }
  }
  return events;
}

// Keep civil date/time arithmetic independent of the machine time zone. A wall
// reading is represented as UTC fields, and converted only for actual instants.
function wallToInstant(zone?: string): (wall: number) => number {
  if (zone === "UTC") return (wall) => wall;
  if (!zone) return (wall) => {
    const dt = new Date(wall);
    return new Date(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate(),
      dt.getUTCHours(), dt.getUTCMinutes(), dt.getUTCSeconds()).getTime();
  };
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    });
  } catch {
    throw new Error(`无法识别日历时区：${zone}`);
  }
  return (wall) => {
    let guess = wall;
    for (let i = 0; i < 4; i++) {
      const parts = Object.fromEntries(formatter.formatToParts(guess).map((p) => [p.type, Number(p.value)]));
      const local = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
      if (local === wall) return guess;
      guess += wall - local;
    }
    throw new Error(`日历时间不在有效时段内：${zone}`);
  };
}

function timestamp(field: Field, fallbackZone?: string) {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/i.exec(field.value);
  if (!match) throw new Error(`无法识别日历时间：${field.value}`);
  const [, yr, mo, dy, hr, min, sec, z] = match;
  const wall = Date.UTC(Number(yr), Number(mo) - 1, Number(dy), Number(hr ?? 0), Number(min ?? 0), Number(sec ?? 0));
  if (new Date(wall).getUTCDate() !== Number(dy) || Number(mo) > 12 || Number(mo) < 1 ||
    Number(hr) > 23 || Number(min) > 59 || Number(sec) > 59) throw new Error(`无效日历时间：${field.value}`);
  const zone = z ? "UTC" : field.zone ?? fallbackZone;
  const instant = wallToInstant(zone);
  return { zone, wall, instant, at: instant(wall), allDay: !hr };
}

function recurrence(rule: string, start: ReturnType<typeof timestamp>, windowStart: number, windowEnd: number) {
  const parts = new Map<string, string>();
  const unsupported = () => new Error(`无法识别日历重复规则：${rule}，请核对原始日历`);
  for (const token of rule.split(";")) {
    const [key, val] = token.split("=");
    if (!key || !val || !["FREQ", "COUNT", "INTERVAL", "UNTIL", "BYDAY", "WKST", "BYMONTHDAY", "BYMONTH"].includes(key)) throw unsupported();
    parts.set(key, val);
  }
  const freq = parts.get("FREQ") ?? "";
  const interval = Number(parts.get("INTERVAL") ?? 1);
  const count = Number(parts.get("COUNT") ?? Number.MAX_SAFE_INTEGER);
  const firstDay = weekdays.indexOf(parts.get("WKST") ?? "MO");
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq) || firstDay < 0 ||
      !Number.isSafeInteger(interval) || interval < 1 || !Number.isSafeInteger(count) || count < 1) throw unsupported();
  const from = new Date(start.wall);
  const days = parts.get("BYDAY")?.split(",").map((day) => weekdays.indexOf(day));
  const monthDays = parts.get("BYMONTHDAY")?.split(",").map(Number);
  const months = parts.get("BYMONTH")?.split(",").map(Number);
  if (days?.includes(-1) || monthDays?.some((d) => !Number.isInteger(d) || d === 0 || Math.abs(d) > 31) ||
    months?.some((m) => !Number.isInteger(m) || m < 1 || m > 12)) throw unsupported();
  const untilField = parts.get("UNTIL");
  const limit = untilField ? timestamp({ value: untilField }, start.zone) : null;
  const until = limit?.allDay ? limit.instant(limit.wall + DAY) - 1 : limit?.at ?? Infinity;
  const matches = (wall: number, deltaDays: number) => {
    const date = new Date(wall);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth();
    const day = date.getUTCDate();
    if (months && !months.includes(month + 1)) return false;
    if (days && !days.includes(date.getUTCDay())) return false;
    if (monthDays) {
      const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
      if (!monthDays.includes(day) && !monthDays.includes(day - last - 1)) return false;
    }
    if (freq === "DAILY") return deltaDays % interval === 0;
    if (freq === "WEEKLY") {
      const offset = (from.getUTCDay() - firstDay + 7) % 7;
      return Math.floor((deltaDays + offset) / 7) % interval === 0 && (days || date.getUTCDay() === from.getUTCDay());
    }
    if (!days && !monthDays && day !== from.getUTCDate()) return false;
    const years = year - from.getUTCFullYear();
    if (freq === "MONTHLY") return (years * 12 + month - from.getUTCMonth()) % interval === 0;
    return years % interval === 0 && (months || month === from.getUTCMonth());
  };

  const dates: number[] = [];
  // Only COUNT needs earlier occurrences. Skip straight to the relevant days
  // for unbounded series and bound work on malformed or ancient input.
  const first = parts.has("COUNT") ? 1 : Math.max(1, Math.floor((windowStart - start.wall) / DAY) - 1);
  const last = Math.ceil((Math.min(until, windowEnd) - start.wall) / DAY) + 1;
  let seen = 1; // DTSTART counts, even when later excluded.
  for (let d = first; d <= last && seen < count; d++) {
    if (d - first > 100_000) throw unsupported();
    const wall = start.wall + d * DAY;
    if (!matches(wall, d)) continue;
    seen++;
    if (wall < windowStart - DAY) continue;
    const at = start.instant(wall);
    if (at <= until && at < windowEnd && at >= windowStart) dates.push(at);
  }
  return dates;
}

export function eventsInWindow(raw: string, from: number, to: number): CalendarDayEvent[] {
  const events = readEvents(raw);
  const cancelled = new Set<string>();
  const overrides = new Map<string, Field[]>();
  for (const item of events) {
    if (!item.uid) continue;
    if (item.recurrenceId) {
      const ids = overrides.get(item.uid) ?? [];
      ids.push(item.recurrenceId);
      overrides.set(item.uid, ids);
    } else if (item.cancelled) cancelled.add(item.uid);
  }

  const result: CalendarDayEvent[] = [];
  for (const item of events) {
    if (item.cancelled || item.transparent || (item.uid && cancelled.has(item.uid))) continue;
    if (!item.start) throw new Error(`日历事件缺少开始时间：${item.title ?? item.uid ?? "未命名"}`);
    const start = timestamp(item.start);
    const end = item.end ? timestamp(item.end, start.zone) : null;
    const duration = end ? end.at - start.at : item.duration ?? (start.allDay ? DAY : 3_600_000);
    const civilDuration = end ? end.wall - start.wall : duration;
    if (!Number.isFinite(duration) || duration < 0) throw new Error("日历事件的结束时间早于开始时间");
    const excluded = [...item.excluded, ...(!item.recurrenceId && item.uid ? overrides.get(item.uid) ?? [] : [])];
    const skip = new Set(excluded.map((e) => timestamp(e, start.zone).at));
    const starts = new Set([start.at, ...item.additional.map((e) => timestamp(e, start.zone).at)]);
    if (item.rule) {
      for (const at of recurrence(item.rule, start, from - duration - DAY, to)) starts.add(at);
    }
    for (const startAt of starts) {
      if (startAt >= to || skip.has(startAt)) continue;
      const endAt = start.allDay
        ? start.instant(start.wall + Math.round((startAt - start.at) / DAY) * DAY + civilDuration)
        : startAt + Math.max(duration, 60_000);
      if (endAt <= from) continue;
      const title = item.title || "未命名日历事件";
      const id = item.uid || `${title}-${startAt}`;
      result.push({ id, title, startAt, endAt, ...(item.location ? { location: item.location } : {}) });
    }
  }
  return result.sort((a, b) => a.startAt - b.startAt);
}
