import { describe, expect, it, vi } from "vitest";
import { transformText } from "../packages/host/market/text-workshop/client";
import { notesKey, parseNotes } from "../packages/host/market/quick-notes/client";

vi.mock("@qianji/client", () => ({ openWorkbenchTab: vi.fn(), showToast: vi.fn() }));

describe("optional client plugins", () => {
  it("preserves exact numbers, duplicate fields and string escapes while reformatting JSON", () => {
    const raw = '{"id":990000000000000001,"id":-0,"items":[1.20e+5,{},[],"a  b\\t\\"c, :[]"]}';
    const output = transformText(raw, "format");
    expect(output).toBe([
      "{", '  "id": 990000000000000001,', '  "id": -0,', '  "items": [',
      "    1.20e+5,", "    {},", "    [],", '    "a  b\\t\\"c, :[]"', "  ]", "}",
    ].join("\n"));
    expect(transformText(output, "compact")).toBe(raw);
    expect(() => transformText("[] extra", "compact")).toThrow();
  });

  it("keeps line transforms distinct and sorts numbers naturally", () => {
    expect(transformText("a\r\na\r\n b \r\n", "unique")).toBe("a\n b \n");
    expect(transformText("a\r\n   \r\n b \r\n", "clean")).toBe("a\nb");
    expect(transformText("item10\nitem2\nitem1", "sort")).toBe("item1\nitem2\nitem10");
  });

  it("keeps per-workspace keys separate and rejects damaged note records", () => {
    expect(notesKey("C:/one")).not.toBe(notesKey("C:/two"));
    expect(parseNotes(null)).toEqual([]);
    const notes = [{ id: "a", updated: 100, body: "单页内容\n待办" }];
    expect(parseNotes(JSON.stringify(notes))).toEqual(notes);
    expect(() => parseNotes('[{"id":"a","updated":1}]')).toThrow();
    expect(() => parseNotes("not json")).toThrow();
  });
});
