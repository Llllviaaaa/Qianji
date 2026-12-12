import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseIcsText, syncCalendarEvents } from "../packages/bot/src/connectors/calendar-connector.ts";

const now = new Date(2026, 11, 12, 8).getTime();

function event(...fields: string[]) {
  return ["BEGIN:VEVENT", "UID:meeting", "SUMMARY:Weekly meeting", ...fields, "END:VEVENT"].join("\r\n");
}

const weekly = ["DTSTART:20261205T093000", "DTEND:20261205T103000", "RRULE:FREQ=WEEKLY;BYDAY=SA"];
describe("ICS recurrence and timezone handling", () => {
  it("subtracts a weekly series from today's available slots", () => {
    const day = parseIcsText(event(...weekly), now);
    expect(day.todayEvents).toHaveLength(1);
    expect(day.todayEvents[0]?.timeRangeLabel).toBe("09:30–10:30");
    expect(day.freeBlocks.map(({ startLabel, endLabel }) => [startLabel, endLabel])).toEqual([
      ["09:00", "09:30"], ["10:30", "18:00"],
    ]);
  });
  it.each([";COUNT=1", ";UNTIL=20261211", ";INTERVAL=2"])("respects weekly limits %s", (suffix) => {
    expect(parseIcsText(event(...weekly.slice(0, 2), weekly[2] + suffix), now).todayEvents).toHaveLength(0);
  });
  it("handles exclusions, cancelled events and cancelled instances without DTSTART", () => {
    expect(parseIcsText(event(...weekly, "EXDATE:20261212T093000"), now).todayEvents).toHaveLength(0);
    expect(parseIcsText(event("DTSTART:20261212T110000", "STATUS:CANCELLED"), now).todayEvents).toHaveLength(0);
    const skipped = event("RECURRENCE-ID:20261212T093000", "STATUS:CANCELLED");
    expect(parseIcsText(skipped + "\n" + event(...weekly), now).todayEvents).toHaveLength(0);
  });
  it("uses the event timezone independently of the machine timezone", () => {
    const at = Date.UTC(2026, 11, 12, 1);
    const ics = event("DTSTART;TZID=Asia/Tokyo:20261205T100000", "DURATION:PT30M", "RRULE:FREQ=WEEKLY");
    expect(parseIcsText(ics, at).todayEvents[0]).toMatchObject({ startAt: at, endAt: at + 1_800_000 });
  });
  it("keeps local wall time when weekly events cross the daylight saving boundary", () => {
    const at = Date.UTC(2026, 2, 8, 14);
    const ics = event("DTSTART;TZID=America/New_York:20260301T100000", "RRULE:FREQ=WEEKLY");
    expect(parseIcsText(ics, at).todayEvents[0]?.startAt).toBe(at);
  });
  it("reads local files and folders, rejecting invalid paths instead of showing an empty day", async () => {
    const dir = mkdtempSync(join(tmpdir(), "qianji-calendar-"));
    const file = join(dir, "团队 周会.ics");
    const sync = (localIcsPath: string) => syncCalendarEvents({ enabled: true, localIcsPath, icsUrl: "", leadMinutes: 15 }, now);
    try {
      await expect(sync(file)).rejects.toThrow("不存在");
      await expect(sync(dir)).rejects.toThrow("没有 .ics");
      writeFileSync(file, "not a calendar");
      await expect(sync(file)).rejects.toThrow("没有可识别的 ICS");
      writeFileSync(file, "\uFEFF" + event(...weekly));
      expect((await sync(file)).todayEvents[0]?.timeRangeLabel).toBe("09:30–10:30");
      expect((await sync(dir)).todayEvents[0]?.title).toBe("Weekly meeting");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("surfaces unsupported rules and zones instead of claiming a free day", () => {
    expect(() => parseIcsText(event("DTSTART;TZID=Unknown/Moon:20261212T093000"), now)).toThrow("日历时区");
    expect(() => parseIcsText(event("DTSTART:20261212T093000", "RRULE:FREQ=HOURLY"), now)).toThrow("重复规则");
  });
});
