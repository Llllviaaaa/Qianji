import { describe, expect, it } from "vitest";
import { reviewDiffFiles } from "../src/builtin-plugins/code-review/diffUtils";

describe("code review file list", () => {
  it("decodes the quoted paths git prints for non-ASCII names", () => {
    const [file] = reviewDiffFiles(
      [
        'diff --git "a/\\346\\226\\207.md" "b/\\346\\226\\207.md"',
        '--- "a/\\346\\226\\207.md"',
        '+++ "b/\\346\\226\\207.md"',
        "@@ -1 +1 @@",
        "-a",
        "+b",
      ].join("\n"),
    );
    expect(file).toMatchObject({ path: "文.md", oldPath: "文.md", added: 1, deleted: 1, totalRows: 2 });
  });

  it("reads a bare empty line as context, as git prints it with diff.suppressBlankEmpty", () => {
    const [file] = reviewDiffFiles(
      ["diff --git a/a.md b/a.md", "--- a/a.md", "+++ b/a.md", "@@ -1,3 +1,3 @@", "", "-b", "+B", "", ""].join("\n"),
    );
    expect(file?.hunks[0]?.rows).toEqual([
      { kind: "context", oldLine: 1, newLine: 1, text: "" },
      { kind: "del", oldLine: 2, text: "b" },
      { kind: "add", newLine: 2, text: "B" },
      { kind: "context", oldLine: 3, newLine: 3, text: "" },
    ]);
  });

  it("names both sides of a rename and the surviving side of a deletion", () => {
    const files = reviewDiffFiles(
      [
        "diff --git a/old.ts b/new.ts",
        "similarity index 100%",
        "rename from old.ts",
        "rename to new.ts",
        "diff --git a/gone.ts b/gone.ts",
        "--- a/gone.ts",
        "+++ /dev/null",
        "@@ -1 +0,0 @@",
        "-x",
      ].join("\n"),
    );
    expect(files.map((file) => [file.oldPath, file.path])).toEqual([
      ["old.ts", "new.ts"],
      ["gone.ts", "gone.ts"],
    ]);
  });
});
