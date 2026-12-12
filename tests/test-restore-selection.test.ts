import { describe, expect, it } from "vitest";
import { hunkKey, restorePatch, restorePreview } from "../src/lib/restoreSelection";

const path = "docs/新 文档.md";
const header = `diff --git a/${path} b/${path}\nindex 2212..ffac 100644\n--- a/${path}\t\n+++ b/${path}\t\n`;
const own = "@@ -1,2 +1,2 @@\n-original\r\n+personal\r\n line\r\n";
const tool = "@@ -30 +30 @@\n-first\n+last\n\\ No newline at end of file\n";

describe("selective Git undo", () => {
  it("preserves exact line endings and excludes unrelated files and unchecked hunks", () => {
    const diff = header + own + tool + header.replaceAll(path, "README.md") + own;
    const preview = restorePreview(diff, [path]);
    expect(preview).toEqual([{ path, header, hunks: [own, tool] }]);
    expect(restorePatch(preview, new Set())).toBe("");
    expect(restorePatch(preview, new Set([hunkKey(path, 1)]))).toBe(header + tool);
  });

  it("skips lossy, binary, renamed or malformed patches and duplicate sections", () => {
    for (const diff of [
      header + "Binary files differ\n",
      header + tool.replace("last", "lo\uFFFD"),
      header.replace("+++ b/", "+++ b/other/") + tool,
      header.replace("100644", "120000") + tool,
      header + tool + header + own,
    ]) expect(restorePreview(diff, [path])).toEqual([]);
  });
});
