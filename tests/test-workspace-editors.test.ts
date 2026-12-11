import assert from "node:assert/strict";
import { test } from "vitest";
import {
  preferredEditorFor,
  relativeWorkspacePath,
  resolveWorkspacePath,
} from "../src/lib/workspaceEditors.ts";

const EDITORS = [
  { id: "vscode", name: "Visual Studio Code", supportsLine: true },
  { id: "rider", name: "Rider", supportsLine: true },
  { id: "visualstudio", name: "Visual Studio", supportsLine: false },
];

test("opens in the Settings default, else the first installed editor", () => {
  assert.equal(preferredEditorFor(EDITORS, "visualstudio")?.id, "visualstudio");
  assert.equal(preferredEditorFor(EDITORS, "system")?.id, "vscode");
  // An editor that is no longer installed is skipped.
  assert.equal(preferredEditorFor(EDITORS, "cursor")?.id, "vscode");
  assert.equal(preferredEditorFor([], "system"), null);
});

test("resolves workspace-relative paths", () => {
  assert.equal(resolveWorkspacePath("D:\\repo\\", "src/app.ts"), "D:\\repo\\src\\app.ts");
  assert.equal(resolveWorkspacePath("D:\\repo", "./src/app.ts"), "D:\\repo\\src\\app.ts");
  assert.equal(resolveWorkspacePath("D:\\repo", "C:\\other\\file.rs"), "C:\\other\\file.rs");
  assert.equal(resolveWorkspacePath("D:\\repo", "D:/other/report.pdf"), "D:\\other\\report.pdf");
  assert.equal(resolveWorkspacePath("/home/me/repo", "src\\app.ts"), "/home/me/repo/src/app.ts");
  assert.equal(relativeWorkspacePath("D:\\repo", "D:\\Repo\\src\\app.ts"), "src/app.ts");
  assert.equal(relativeWorkspacePath("D:\\repo", "src/app.ts"), "src/app.ts");
  assert.equal(relativeWorkspacePath("D:\\repo", "E:\\elsewhere\\a.ts"), "E:/elsewhere/a.ts");
});
