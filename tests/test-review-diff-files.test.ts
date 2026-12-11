import { displayPath, parseUnifiedDiff } from "@qianji/protocol";
import { describe, expect, it } from "vitest";

// What the code review panel gets from `git diff` output.
const filesOf = (lines: string[]) => parseUnifiedDiff(lines.join("\n")).files;

describe("code review file list", () => {
  it("decodes the quoted paths git prints for non-ASCII names", () => {
    const [file] = filesOf([
      'diff --git "a/\\346\\226\\207.md" "b/\\346\\226\\207.md"',
      '--- "a/\\346\\226\\207.md"',
      '+++ "b/\\346\\226\\207.md"',
      "@@ -1 +1 @@",
      "-a",
      "+b",
    ]);
    expect([displayPath(file?.oldPath ?? ""), displayPath(file?.newPath ?? "")]).toEqual(["文.md", "文.md"]);
    expect(file?.hunks[0]?.lines.map((line) => line.kind)).toEqual(["del", "add"]);
  });

  it("reads a bare empty line as context, as git prints it with diff.suppressBlankEmpty", () => {
    const [file] = filesOf(["diff --git a/a.md b/a.md", "--- a/a.md", "+++ b/a.md", "@@ -1,3 +1,3 @@", "", "-b", "+B", "", ""]);
    expect(file?.hunks[0]?.lines).toMatchObject([
      { kind: "ctx", oldNum: 1, newNum: 1, text: "" },
      { kind: "del", oldNum: 2, newNum: null, text: "b" },
      { kind: "add", oldNum: null, newNum: 2, text: "B" },
      { kind: "ctx", oldNum: 3, newNum: 3, text: "" },
    ]);
  });

  it("names both sides of a rename and of a deletion", () => {
    const files = filesOf([
      "diff --git a/old.ts b/new.ts",
      "similarity index 100%",
      "rename from old.ts",
      "rename to new.ts",
      "diff --git a/gone.ts b/gone.ts",
      "--- a/gone.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-x",
    ]);
    expect(files.map((file) => [displayPath(file.oldPath), displayPath(file.newPath)])).toEqual([
      ["old.ts", "new.ts"],
      ["gone.ts", "/dev/null"],
    ]);
  });
});
