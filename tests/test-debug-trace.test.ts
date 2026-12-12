import { afterEach, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { compareFrames, debugDraft, parseFrames, traceKey } from "../plugins/debug-trace/locations.ts";
import { resolveTrace } from "../plugins/debug-trace/host.ts";

const temp: string[] = [];
afterEach(() => {
  for (const dir of temp.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
});

it("extracts diagnostic locations from common compiler, node and Python formats, not command text", () => {
  const lines = [
    "Error: SECRET", "    at start (src/a.ts:11:7)", "    at src/a.ts:11:7",
    '  File "src/中文 name.py", line 25, in go', "C:\\Code\\test.tsx(15,3): error TS1234: oops",
    "  --> src/engine.rs:4:8", "src/demo.cpp:91:5: error: expected", "at https://test/a.js:2:9",
    "at node:internal/foo.js:7:4", "foo.ts:0:1", "foo.ts:2:0", "run me",
  ];
  const { frames } = parseFrames(lines.join("\n"));
  expect(frames.map(traceKey)).toEqual(["src/a.ts:11:7", "src/中文 name.py:25:0", "C:\\Code\\test.tsx:15:3", "src/engine.rs:4:8", "src/demo.cpp:91:5"]);
  expect(debugDraft("点击后崩溃", frames.slice(0, 1))).not.toMatch(/SECRET|demo.cpp|run me|test.tsx/);
  expect(parseFrames("\x1b[31mfile.js:12:7\x1b[0m\nb\0ad.ts:13:8").frames).toEqual([{ path: "file.js", line: 12, column: 7 }]);
  expect(parseFrames(Array.from({ length: 100 }, (_, i) => "log.js:" + (i + 1)).join("\n"))).toMatchObject({ truncated: true });
});

it("only maps real files below the active project, refusing sibling prefixes, directory links and mixed traversal", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qj-trace-"));
  temp.push(dir);
  const root = join(dir, "app");
  const other = join(dir, "app2");
  mkdirSync(root); mkdirSync(other);
  symlinkSync(other, join(root, "link"), "junction");
  writeFileSync(join(other, "test.ts"), "outside");
  writeFileSync(join(root, "test.ts"), "inside");
  const paths = [join(root, "test.ts"), pathToFileURL(join(root, "test.ts")).href,
    join(other, "test.ts"), "../app2/test.ts", "link/test.ts", "nonexistent", "//net/file.js", "test.ts:data", "test.ts\0"];
  const result = await resolveTrace(root, paths.map(path => ({ path, line: 1 })));
  expect(result.frames).toEqual([{ path: "test.ts", line: 1 }]);
  expect(result.skipped).toBe(paths.length - 2);
  await expect(resolveTrace(root, Array(61).fill({}))).rejects.toThrow();
});

it("a moved location is a new observation, never proof of a passing fix", () => {
  const before = parseFrames("a.js:1\nb.js:2").frames;
  const after = parseFrames("a.js:1\nb.js:3").frames;
  expect(compareFrames(before, after)).toEqual({ repeated: [before[0]], newFrames: [after[1]], missing: [before[1]] });
});
