import { describe, expect, it } from "vitest";
import { checkSize, locationLabel, makeItem, prepareBatch, removeItem, saveRetest } from "../plugins/preview-notes/reviewBook.ts";
import { reportHtml } from "../plugins/preview-notes/report.ts";

const one = makeItem({
  note: "移动端文字换行", updatedAt: 150, url: "https://example.org/a?token=secret#private",
  viewport: "mobile", height: 844, width: 390, region: { x: 10, y: 22, width: 100, height: 83 },
  png: "YWJj",
}, "one");
const two = makeItem({ ...one, note: "<script>alert(1)</script>", url: "https://example.org/b", png: "ZGVm" }, "two");

describe("preview-notes selected region evidence", () => {
  it("orders the attachments just like the feedback, with distinct names even for a single capture", () => {
    const { prompt, attachments } = prepareBatch([one, two]);
    expect(attachments.map(item => item.data)).toEqual(["YWJj", "ZGVm"]);
    expect(new Set(attachments.map(item => item.path)).size).toBe(2);
    expect(prompt.indexOf(one.note)).toBeLessThan(prompt.indexOf(two.note));
    expect(prompt).toContain("example.org/a");
    expect(prompt).not.toMatch(/secret|private/);
    expect(locationLabel(one.url)).toBe("https://example.org/a");
  });

  it("never sends retest images and limits both outputs to selected records", () => {
    const updated = saveRetest(two, 250, "Z2hp");
    const examples = [{ ...one, selected: false }, updated];
    const payload = prepareBatch(examples);
    expect(payload.attachments).toHaveLength(1);
    expect(JSON.stringify(payload)).not.toMatch(/Z2hp|YWJj|移动端文字换行/);
    const html = reportHtml(examples, 300);
    expect(html).not.toMatch(/YWJj|移动端文字换行|<script>|<a |src="https/);
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("待核对");
    expect(html).toContain("ZGVm");
    expect(html).toContain("Z2hp");
    expect(html).toContain("人工确认通过 0 项");
    expect(reportHtml([one], 300)).not.toMatch(/secret|private/);
  });

  it("invalidates an old result on replacement and cannot silently treat two matching crops as verified", () => {
    const updated = saveRetest(one, 250, one.png);
    const confirmed = { ...updated, retest: { updatedAt: 250, png: two.png, result: "已通过" as const } };
    expect(reportHtml([confirmed], 260)).toContain("人工确认通过 1 项");
    expect(saveRetest(confirmed, 251, one.png).retest?.result).toBe("待核对");
    for (const stamp of [100, 250, NaN]) expect(() => saveRetest(confirmed, stamp, two.png)).toThrow();
    expect(() => saveRetest({ ...one, requestedAt: 255 }, 252, two.png)).toThrow();
  });

  it("preserves the other crops when clearing an individual result", () => {
    expect(removeItem({ items: [one, two], focus: one.id }, one.id)).toEqual({ items: [two] });
    expect(removeItem({ items: [one, two], focus: two.id }, one.id)).toEqual({ items: [two], focus: two.id });
  });

  it("rejects unsafe paths, missing selections, oversized batches and invalid data before export or send", () => {
    for (const item of [
      { ...one, url: "https://person:password@example.org/path" },
      { ...one, png: "ZGVm\" onerror=alert(1)" },
      { ...one, selected: false },
    ]) {
      expect(() => prepareBatch([item])).toThrow();
      expect(() => reportHtml([item], 300)).toThrow();
    }
    expect(() => prepareBatch(Array(7).fill(one))).toThrow("6 张");
    expect(() => checkSize(Array(13).fill(one))).toThrow("清单已满");
    expect(() => prepareBatch(Array(3).fill({ ...one, png: "Y".repeat(3 * 1024 * 1024) }))).toThrow("6 MiB");
  });
});
