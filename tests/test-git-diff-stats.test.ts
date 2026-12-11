import assert from "node:assert/strict";
import { aggregateDiffStats } from "@qianji/protocol";
import { perFileDiffStats } from "../src/lib/gitDiffStats.ts";
import { test } from "vitest";

test("git diff stats", async () => {
  const sample = `# Staged changes
diff --git a/foo.ts b/foo.ts
--- a/foo.ts
+++ b/foo.ts
@@ -1,3 +1,4 @@
 keep
-old
+new
+extra
diff --git a/bar.md b/bar.md
--- a/bar.md
+++ b/bar.md
@@ -1,2 +1,1 @@
-line
 keep
`;

  const agg = aggregateDiffStats(sample);
  assert.equal(agg.add, 2);
  assert.equal(agg.del, 2);

  const files = perFileDiffStats(sample);
  assert.equal(files.get("foo.ts")?.add, 2);
  assert.equal(files.get("foo.ts")?.del, 1);
  assert.equal(files.get("bar.md")?.add, 0);
  assert.equal(files.get("bar.md")?.del, 1);
});

test("per-file stats keep deleted files separate and decode non-ASCII names", () => {
  const files = perFileDiffStats([
    "diff --git a/kept.ts b/kept.ts",
    "--- a/kept.ts",
    "+++ b/kept.ts",
    "@@ -1 +1 @@",
    "-a",
    "+b",
    "diff --git a/gone.ts b/gone.ts",
    "deleted file mode 100644",
    "--- a/gone.ts",
    "+++ /dev/null",
    "@@ -1,2 +0,0 @@",
    "-x",
    "-y",
    'diff --git "a/\\346\\226\\207.md" "b/\\346\\226\\207.md"',
    '--- "a/\\346\\226\\207.md"',
    '+++ "b/\\346\\226\\207.md"',
    "@@ -0,0 +1 @@",
    "+z",
  ].join("\n"));

  assert.deepEqual(Object.fromEntries(files), {
    "kept.ts": { add: 1, del: 1 },
    "gone.ts": { add: 0, del: 2 },
    "文.md": { add: 1, del: 0 },
  });
});
