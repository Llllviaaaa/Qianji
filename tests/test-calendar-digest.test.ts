/**
 * ICS subscriptions follow the same day-digest rules as account calendars
 * (`summarizeCalendarDay`): 09:00-18:00, free blocks from 30 minutes, and a
 * conflict marked on both meetings.
 */
import { describe, expect, it } from "vitest";
import { parseIcsText } from "../packages/host/src/bot/connectors/calendar-connector.ts";

function event(uid: string, start: string, end: string): string {
  return ["BEGIN:VEVENT", `UID:${uid}`, `SUMMARY:${uid}`, `DTSTART:20260310T${start}00`, `DTEND:20260310T${end}00`, "END:VEVENT"].join("\r\n");
}

describe("ICS day digest", () => {
  const ics = [event("review", "0940", "1100"), event("standup", "0930", "1000"), event("sync", "1730", "1900")].join("\r\n");
  const digest = parseIcsText(ics, new Date(2026, 2, 10, 8, 0).getTime(), 100);

  it("marks a conflict on both meetings", () => {
    expect(digest.todayEvents.map((ev) => [ev.id, ev.conflictWith])).toEqual([
      ["standup", "review"],
      ["review", "standup"],
      ["sync", undefined],
    ]);
    expect(digest.conflicts).toEqual([{ first: "standup", second: "review", overlapLabel: "09:40–10:00" }]);
  });

  it("lists free blocks of at least 30 minutes inside 09:00-18:00", () => {
    expect(digest.freeBlocks).toEqual([
      { startLabel: "09:00", endLabel: "09:30", minutes: 30 },
      { startLabel: "11:00", endLabel: "17:30", minutes: 390 },
    ]);
  });

  it("reports meetings starting within the lead time", () => {
    expect(digest.upcomingSoon.map((ev) => ev.id)).toEqual(["standup", "review"]);
  });
});
