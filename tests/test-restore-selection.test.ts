import { describe, expect, it } from "vitest";
import { hunkKey, restorePatch, restorePreview, undoHunkView } from "../src/lib/restoreSelection";

const path = "docs/新 文档.md";
const header = `diff --git a/${path} b/${path}\nindex 2212..ffac 100644\n--- a/${path}\t\n+++ b/${path}\t\n`;
const own = "@@ -1,2 +1,2 @@\n-original\r\n+personal\r\n line\r\n";
const tool = "@@ -30 +30 @@\n-first\n+last\n\\ No newline at end of file\n";

describe("undo impact in the confirmation dialog", () => {
  it("describes the reverse operation and excludes context from counts", () => {
    expect(undoHunkView(own)).toEqual({
      start: 1, remove: 1, restore: 1,
      parts: [
        { kind: "restore", lines: ["original"], noNewline: false },
        { kind: "remove", lines: ["personal"], noNewline: false },
        { kind: "context", lines: ["line"], noNewline: false },
      ],
    });
    expect(undoHunkView(tool).parts.at(-1)).toEqual({ kind: "remove", lines: ["last"], noNewline: true });
  });

  it("identifies line-ending-only replacements in both directions without changing Git bytes", () => {
    const hunk = "@@ -1,3 +1,3 @@\n-note\r\n+note\n context\n-\n+\r\n";
    const files = restorePreview(header + hunk, [path]);
    const { parts } = undoHunkView(files[0].hunks[0]);
    expect(parts.map(part => part.lineEnding)).toEqual(["CRLF", "LF", undefined, "LF", "CRLF"]);
    expect(parts.map(part => part.lines)).toEqual([["note"], ["note"], ["context"], [""], [""]]);
    expect(restorePatch(files, new Set([hunkKey(path, 0)]))).toBe(header + hunk);
  });

  it("keeps ordinary edits and missing final newlines free of format labels", () => {
    const hunk = "@@ -1,3 +1,3 @@\n-old\r\n+new\n context\n-end\r\n+end\n\\ No newline at end of file\n";
    const { parts } = undoHunkView(hunk);
    expect(parts.some(part => part.lineEnding)).toBe(false);
    expect(parts.at(-1)?.noNewline).toBe(true);
  });

  it("handles an entire deleted file, blank lines and literal signs without altering the patch", () => {
    const deletion = "@@ -1,3 +0,0 @@\n-内容\n-\n--- 标题\n";
    expect(undoHunkView(deletion)).toEqual({
      start: 0, remove: 0, restore: 3,
      parts: [{ kind: "restore", lines: ["内容", "", "-- 标题"], noNewline: false }],
    });
    const add = "@@ -4,0 +5,2 @@ note\n+\n+++ a\n";
    const selected = new Set([hunkKey(path, 0)]);
    const files = restorePreview(header + add, [path]);
    expect(undoHunkView(files[0].hunks[0])).toMatchObject({ start: 5, restore: 0, remove: 2 });
    expect(restorePatch(files, selected)).toBe(header + add);
  });
});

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
