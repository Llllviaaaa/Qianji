import { describe, expect, it } from "vitest";
import { readMemorySlice, upsertMemorySection } from "../src/index-search.ts";

describe("selecting a memory section", () => {
  const monthly = [
    "# 旧客户端", "## 同步约定", "等待五分钟",
    "```md", "## 同步约定", "```",
    "# 新客户端", "### 同步约定", "等待一分钟",
  ].join("\r\n");

  it("does not silently replace the first of multiple matching headings", () => {
    expect(() => upsertMemorySection(monthly, "## 同步约定", "立即同步")).toThrow(/2-6.*8-9/);
    expect(() => upsertMemorySection("# Sync\nA\n## SYNC\nB", "sync", "C")).toThrow(/1-2.*3-4/);
  });

  it("shows matching ranges and lets the caller inspect just the intended lines", () => {
    const result = readMemorySlice(monthly, { section: "同步约定" });
    expect(result).toMatch(/2-6.*8-9.*offset.*limit/);
    expect(result).not.toContain("等待五分钟");
    expect(readMemorySlice(monthly, { offset: 8, limit: 2 })).toContain("8: ### 同步约定\n9: 等待一分钟");
  });

  it("prefers a unique exact title and ignores headings inside code fences", () => {
    const doc = "## 同步约定样例\n~~~md\n## 同步约定\n~~~\n\n## 同步约定\n\n旧规则\n";
    expect(readMemorySlice(doc, { section: "同步约定" })).toContain("旧规则");
    expect(readMemorySlice(doc, { section: "样例" })).toContain("~~~md");
    expect(upsertMemorySection(doc, "同步约定", "新规则")).toBe(doc.replace("旧规则", "新规则"));
  });
});
