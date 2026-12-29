/**
 * Covers the notification policy the store used to inline in its event reducer.
 * Run: npx vitest run test-event-notifications.test.ts
 */
import assert from "node:assert/strict";
import {
  completionNotification,
  isSilentUiRequest,
  projectLabelFromCwd,
  SILENT_UI_REQUEST_METHODS,
  uiRequestNotification,
} from "../src/lib/eventNotifications";
import type { ExtensionUIRequest } from "../src/types";
import { TranscriptTranslator } from "../src/lib/transcript";
import { test } from "vitest";

test("event notifications", async () => {
  // Silent methods render inline and must never raise a notification.
  for (const method of SILENT_UI_REQUEST_METHODS) {
    assert.equal(isSilentUiRequest(method), true, `${method} should stay silent`);
  }
  assert.equal(isSilentUiRequest("confirm"), false, "confirm must raise a notification");
  assert.equal(isSilentUiRequest("input"), false, "input must raise a notification");

  // A background runtime with no matching session still names its workspace.
  assert.equal(projectLabelFromCwd("D:\\repo\\PIDesktop"), "PIDesktop", "Windows paths");
  assert.equal(projectLabelFromCwd("/home/me/pi-desktop/"), "pi-desktop", "POSIX paths with a trailing slash");
  assert.equal(projectLabelFromCwd(""), "后台任务", "an unknown workspace falls back to a generic label");

  const background = completionNotification("runtime-a", {
    cwd: "D:\\repo\\PIDesktop",
    sessionFile: "session.jsonl",
  }, true, "done");
  assert.equal(background.draft.kind, "completion");
  assert.equal(background.draft.body, "PIDesktop", "background completions name the project");
  assert.equal(background.osTitle, "后台任务已完成");
  assert.equal(background.requiresApproval, false, "completions must not demand interaction");
  assert.match(background.draft.id, /^runtime-a:completion:\d+$/, "ids stay unique per completion");

  const foreground = completionNotification("runtime-a", {
    cwd: "D:\\repo\\PIDesktop",
    sessionFile: "session.jsonl",
    sessionName: "Fix the approval gate",
  }, false, "done");
  assert.equal(foreground.draft.body, "Fix the approval gate", "the active session is named by its title");
  assert.equal(foreground.osTitle, "任务已完成");

  const unnamed = completionNotification("runtime-a", { cwd: "C:\\x", sessionFile: null }, false, "done");
  assert.equal(unnamed.draft.body, "打开对话查看详情。");

  const confirm = uiRequestNotification("runtime-b", {
    type: "extension_ui_request",
    id: "req-1",
    method: "confirm",
    title: "Allow command?",
    message: "npm test",
  } as ExtensionUIRequest, { cwd: "D:\\repo\\PIDesktop", sessionFile: null }, true);
  assert.ok(confirm, "a confirm request raises a notification");
  assert.equal(confirm.draft.kind, "approval");
  assert.equal(confirm.requiresApproval, true, "approvals stay on screen until acted on");
  assert.equal(confirm.osTitle, "后台任务等待审批");
  assert.doesNotMatch(confirm.osBody, /Allow command|npm test/);
  assert.equal(confirm.draft.body, "打开任务以确认本地操作。", "background approvals tell the user where to go");

  const foregroundConfirm = uiRequestNotification("runtime-b", {
    type: "extension_ui_request",
    id: "req-1",
    method: "confirm",
    title: "Allow command?",
    message: "npm test",
  } as ExtensionUIRequest, { cwd: "D:\\repo\\PIDesktop", sessionFile: null }, false);
  assert.ok(foregroundConfirm);
  assert.equal(foregroundConfirm.draft.body, "有一项本地操作正在等待你的决定。");
  assert.equal(foregroundConfirm.osTitle, "任务需要审批");

  const silent = uiRequestNotification("runtime-b", {
    type: "extension_ui_request",
    id: "req-2",
    method: "setStatus",
    extensionId: "pidesktop-browser",
    text: "loading",
  } as unknown as ExtensionUIRequest, { cwd: "C:\\x", sessionFile: null }, true);
  assert.equal(silent, null, "status updates must not reach the notification centre");

  const question = uiRequestNotification("runtime-c", {
    type: "extension_ui_request",
    id: "req-3",
    method: "input",
    title: "",
    placeholder: "Which branch?",
  } as ExtensionUIRequest, { cwd: "C:\\x", sessionFile: null }, true);
  assert.ok(question);
  assert.equal(question.draft.kind, "question");
  assert.equal(question.osTitle, "任务需要输入");
  assert.doesNotMatch(question.osBody, /Which branch/);
  assert.equal(question.draft.title, "需要输入", "an untitled input falls back to a generic prompt, not the placeholder");
});

test("a completed turn, a cancelled turn and a failed one stay distinguishable after translation", () => {
  const translator = new TranscriptTranslator();
  const context = {
    cwd: "D:/repo/内部成本",
    sessionFile: "D:/sessions/b",
    sessions: [
      { file: "D:/sessions/a", sessionId: "a", cwd: "D:/repo/内部成本", name: "整理交付风险", messageCount: 1 },
      { file: "d:\\sessions\\b", sessionId: "b", cwd: "D:/repo/内部成本", firstMessage: "核算成本 token=synthetic-value", messageCount: 1 },
    ],
  };
  for (const [result, title] of [
    ["done", "任务已完成"],
    ["error", "任务失败"],
    ["aborted", "任务已停止"],
    ["max-turns", "任务未完成，已达轮次上限"],
  ] as const) {
    const [event] = translator.delta({ type: "agent-end", outcome: result });
    assert.equal(event.type, "turn-end");
    const { draft, osBody, osTitle } = completionNotification("r", context, true, event.outcome);
    assert.equal(draft.title, title);
    assert.equal(draft.outcome, result);
    assert.equal(draft.body, "核算成本 token=[REDACTED] · 内部成本");
    assert.equal(osTitle, "后台" + title);
    assert.equal(osBody, "打开千机查看详情。");
  }
});

test("an interrupted or unrecognized result never announces success or shows a raw error", () => {
  for (const result of [undefined, "HTTP 401 token=synthetic-value"]) {
    const { draft, osBody, osTitle } = completionNotification("r", { cwd: "private", sessionFile: null }, false, result);
    assert.equal(draft.outcome, "unknown");
    assert.equal(draft.title, "任务状态待确认");
    assert.equal(osTitle, draft.title);
    assert.doesNotMatch(draft.body + osBody, /private|401|synthetic-value|已完成/);
  }
});
