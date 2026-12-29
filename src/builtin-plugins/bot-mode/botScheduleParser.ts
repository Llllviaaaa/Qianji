import type { Frequency } from "@qianji/protocol";

export type BotScheduleFrequency = Frequency;

export interface NaturalScheduleParseResult {
  readonly matched: boolean;
  readonly frequency: BotScheduleFrequency;
  readonly intervalMinutes?: number;
  readonly hour: number;
  readonly minute: number;
  readonly weekday: number;
  readonly runAt?: number;
  readonly summaryZh: string;
  readonly nameSuggestion: string;
  readonly cleanPrompt: string;
}

export const WEEKDAY_NAMES_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;
const CN_DIGITS: Readonly<Record<string, number>> = {
  零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

export const pad2 = (n: number): string => String(Math.max(0, Math.floor(n))).padStart(2, "0");

function parseCnOrDigits(token: string): number | null {
  const t = token.trim();
  if (/^\d+$/.test(t)) return Number(t);
  if (t === "半") return 30;
  if (/^零[一二三四五六七八九]$/.test(t)) return CN_DIGITS[t.slice(1)] ?? null;
  if (t === "十") return 10;
  if (t.startsWith("十") && t.length === 2) return CN_DIGITS[t[1] ?? ""] !== undefined ? 10 + (CN_DIGITS[t[1] ?? ""] ?? 0) : null;
  if (t.endsWith("十") && t.length === 2) return CN_DIGITS[t[0] ?? ""] !== undefined ? (CN_DIGITS[t[0] ?? ""] ?? 0) * 10 : null;
  if (t.length === 3 && t[1] === "十") {
    const tens = CN_DIGITS[t[0] ?? ""];
    const ones = CN_DIGITS[t[2] ?? ""];
    return tens !== undefined && ones !== undefined ? tens * 10 + ones : null;
  }
  return CN_DIGITS[t] ?? null;
}

function suggestions(stripped: string) {
  const cleanPrompt = stripped.replace(/^[\s,，。:：、·\-—]+/, "").trim();
  const cleaned = cleanPrompt.replace(/^(?:请|麻烦)?(?:帮我|替我|提醒我|自动|定时)\s*/, "").trim();
  const nameSuggestion = (cleaned || cleanPrompt).replace(/[。.!！?？]+$/, "").trim().slice(0, 20);
  return { nameSuggestion, cleanPrompt };
}

function timeOfDay(text: string, evening: boolean) {
  const en = /\b(\d+)(?::(\d+))?\s*(am|pm)\b/i.exec(text);
  const match = /(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜间)?\s*(\d+|[零一二两三四五六七八九十]+)\s*(点|时|:|：)(?:\s*(半|\d+|[零一二三四五六七八九十]+)\s*分?)?/.exec(text);
  if (en && (!match || en.index <= match.index || text.slice(match.index, en.index).trim() === "")) {
    const h = Number(en[1]);
    const minute = Number(en[2] ?? 0);
    if (h < 1 || h > 12 || minute > 59) return null;
    return { hour: h % 12 + (en[3]?.toLowerCase() === "pm" ? 12 : 0), minute, span: en[0], index: en.index };
  }
  if (!match) return null;
  const period = match[1] ?? (evening ? "晚上" : "");
  let hour = parseCnOrDigits(match[2] ?? "");
  const minute = parseCnOrDigits(match[4] ?? "0");
  if (hour === null || minute === null || hour > 23 || minute > 59) return null;
  if (/[:：]/.test(match[3] ?? "") && match[4] === undefined) return null;
  if (/^(下午|傍晚|晚上|夜间)$/.test(period) && hour >= 1 && hour < 12) hour += 12;
  if (period === "中午" && hour >= 1 && hour <= 3) hour += 12;
  if (period === "凌晨" && hour === 12) hour = 0;
  return { hour, minute, span: match[0], index: match.index };
}

function oneTime(target: Date, prompt: string, label?: string): NaturalScheduleParseResult {
  const hour = target.getHours();
  const minute = target.getMinutes();
  const day = label ?? `${target.getFullYear()}/${target.getMonth() + 1}/${target.getDate()}`;
  return {
    matched: true, frequency: "once", hour, minute, weekday: target.getDay(), runAt: target.getTime(),
    summaryZh: `单次 · ${day} ${pad2(hour)}:${pad2(minute)}`, ...suggestions(prompt),
  };
}

function scheduleTerms(text: string) {
  const relative = /(半|\d+|[一二两三四五六七八九十]+)\s*(?:个)?(半)?\s*(小时|分钟)(半)?(?:以|之)?后/.exec(text);
  const interval = /每(?:隔)?\s*(半|\d+|[一二两三四五六七八九十]+)\s*(?:个)?(分钟|小时)|\bevery\s+(\d+)\s*(?:m|min|mins|minutes)\b/i.exec(text);
  const hourly = /每(?:隔)?\s*(?:1|一)?\s*(?:个)?小时(?:\s*(\d+)\s*分)?|\b(?:hourly|every\s+hour)\b/i.exec(text);
  const day = /(今天|今晚|今夜|明天|明早|明晚|后天|\btoday\b|\btomorrow\b)/i.exec(text);
  const weekdays = /每?(?:个)?工作日|每?(?:周|星期)一\s*(?:到|至|[-~～])\s*(?:周|星期)?五|\b(?:every\s+weekday|weekdays)\b/i.exec(text);
  const weekly = /每?(?:周|星期|礼拜)([一二三四五六日天])|\bevery\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i.exec(text);
  const daily = /每天|每日|每晚|每早|\bdaily\b|\bevery\s+day\b/i.exec(text);
  // Keep the full weekday range ahead of a weekly match starting at the same position.
  const first = [relative, hourly, interval, day, weekdays, weekly, daily]
    .filter((term): term is RegExpExecArray => term !== null)
    .sort((a, b) => a.index - b.index)[0];
  return { first, relative, interval, hourly, day, weekdays, weekly };
}

function describesEvent(text: string) {
  const detail = text.trimStart();
  const time = timeOfDay(detail, false);
  const rest = time?.index === 0 ? detail.slice(time.span.length) : detail;
  return rest.trimStart().startsWith("的");
}

// A second coordinated schedule cannot be represented by a single task.
function hasAnotherSchedule(tail: string) {
  const join = /^\s*(?:和|及|到|至|开始|[-~～、，,])\s*/.exec(tail);
  if (!join) return false;
  const next = tail.slice(join[0].length);
  const { first, relative, interval, hourly } = scheduleTerms(next);
  const startsWithDate = first?.index === 0;
  if (startsWithDate && (first === relative || first === interval || first === hourly)) return true;
  const rest = startsWithDate ? next.slice(first[0].length) : next;
  const time = timeOfDay(rest, false);
  return time?.index === 0 && !rest.slice(time.span.length).trimStart().startsWith("的");
}

export function parseNaturalScheduleInput(raw: string, nowMs: number = Date.now()): NaturalScheduleParseResult {
  const text = raw.trim();
  const unmatched: NaturalScheduleParseResult = {
    matched: false, frequency: "daily", hour: 9, minute: 0, weekday: 1,
    summaryZh: "未能识别时间，请补充时间或使用高级配置", ...suggestions(text),
  };
  if (!text) return unmatched;

  // Dates and times inside the task description must not replace its schedule.
  const { first, relative, interval, hourly, day, weekdays, weekly } = scheduleTerms(text);
  if (!first) return unmatched;
  // In “把明天9点的会议半小时后提醒我”, the date describes the meeting.
  const dayDescribesTask = first === day && relative &&
    describesEvent(text.slice(first.index + first[0].length, relative.index));
  const start = dayDescribesTask && relative ? relative : first;
  if ((start === relative || start === interval || start === hourly) &&
      hasAnotherSchedule(text.slice(start.index + start[0].length))) return unmatched;
  if (start === relative) {
    const [, token, half, unit, suffix] = relative;
    const amount = parseCnOrDigits(token ?? "");
    if (!amount || (unit === "分钟" && (half || suffix || token === "半"))) return unmatched;
    const minutes = token === "半" ? 30 : unit === "小时" ? amount * 60 + (half || suffix ? 30 : 0) : amount;
    const target = new Date(nowMs + minutes * 60_000);
    if (!Number.isFinite(target.getTime())) return unmatched;
    return oneTime(target, text.replace(relative[0], ""));
  }

  if (start === interval) {
    const n = parseCnOrDigits(interval[1] ?? interval[3] ?? "");
    if (n === null || (interval[1] === "半" && interval[2] !== "小时")) return unmatched;
    const intervalMinutes = interval[2] === "小时" && interval[1] !== "半" ? n * 60 : n;
    if (intervalMinutes < 5 || intervalMinutes > 1440) return unmatched;
    return { matched: true, frequency: "interval", intervalMinutes, hour: 9, minute: 0, weekday: 1,
      summaryZh: `每 ${intervalMinutes} 分钟`, ...suggestions(text.replace(interval[0], "")) };
  }
  if (start === hourly) {
    const minute = Number(hourly[1] ?? 0);
    if (minute > 59) return unmatched;
    return { matched: true, frequency: "hourly", hour: 0, minute, weekday: 1,
      summaryZh: minute === 0 ? "每小时整点" : `每小时 :${pad2(minute)}`, ...suggestions(text.replace(hourly[0], "")) };
  }

  const cadence = start;
  const token = cadence[0].toLowerCase();
  const rest = text.replace(cadence[0], "");
  const time = timeOfDay(rest, /晚|夜/.test(token));
  // Never infer a repeated reminder or a default hour for an incomplete request.
  if (!time) return unmatched;
  const { hour, minute, span, index } = time;
  const beforeTime = rest.slice(0, index);
  const afterTime = rest.slice(index + span.length);
  if (scheduleTerms(beforeTime).first || hasAnotherSchedule(afterTime)) return unmatched;
  if (/(?:下|这|本)(?:周|星期|礼拜)/.test(text.slice(0, cadence.index + cadence[0].length))) return unmatched;
  if (index >= cadence.index && afterTime.trimStart().startsWith("的") && beforeTime.slice(cadence.index).trim()) return unmatched;
  const hm = `${pad2(hour)}:${pad2(minute)}`;
  const prompt = beforeTime.replace(/\bat\s*$/i, "") + afterTime;
  if (cadence === day) {
    const offset = token === "后天" ? 2 : /^(明天|明早|明晚|tomorrow)$/.test(token) ? 1 : 0;
    const now = new Date(nowMs);
    const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hour, minute);
    if (target.getHours() !== hour || target.getMinutes() !== minute) return unmatched;
    return oneTime(target, prompt, ["今天", "明天", "后天"][offset]);
  }
  const base = { matched: true, weekday: 1, hour, minute, ...suggestions(prompt) };
  if (cadence === weekdays) return { ...base, frequency: "weekdays", summaryZh: `工作日 ${hm}` };
  if (cadence === weekly) {
    if (/^\s*(?:到|至|[-~～、]|和|及)(?:周|星期|礼拜)?[一二三四五六日天]/.test(rest.slice(cadence.index))) return unmatched;
    const weekday = weekly[1] ? "日一二三四五六天".indexOf(weekly[1]) % 7 :
      ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].indexOf(weekly[2]?.toLowerCase() ?? "");
    return { ...base, frequency: "weekly", weekday, summaryZh: `每${WEEKDAY_NAMES_ZH[weekday]} ${hm}` };
  }
  return { ...base, frequency: "daily", summaryZh: `每天 ${hm}` };
}
