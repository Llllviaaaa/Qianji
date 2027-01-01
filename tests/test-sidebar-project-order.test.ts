import assert from "node:assert/strict";
import { test } from "vitest";
import {
  buildSidebarProjectGroups,
  compactRelativeTime,
  groupSessionsByTimeBucket,
  sortSidebarSessions,
  visibleProjectSessions,
  withActiveProject,
} from "../src/builtin-plugins/core-sidebar/sidebarHelpers";
import type { ProjectConfig, SessionInfo } from "../src/types";

test("a selected empty project is present before the first chat without changing the project catalog", () => {
  const stored: ProjectConfig[] = [];
  const cwd = "D:/day/明川相册";
  const rows = withActiveProject(stored, cwd);
  const groups = (query: string) => buildSidebarProjectGroups({ projects: rows, sessions: [], pinnedFiles: [], query });
  assert.deepEqual(groups(""), [[cwd, []]]);
  assert.deepEqual(groups("明川"), [[cwd, []]]);
  assert.deepEqual(groups("not-found"), []);
  assert.deepEqual(stored, []);
  assert.equal(withActiveProject(rows, "d:\\day\\明川相册\\"), rows);
  assert.equal(withActiveProject(stored, ""), stored);
  assert.equal(withActiveProject(stored, "D:/profile/qianji/quick-chat"), stored);
  const removed = [{ path: cwd, name: "归档相册", pinned: false, hidden: true }];
  assert.equal(withActiveProject(removed, cwd), removed);
  assert.deepEqual(buildSidebarProjectGroups({ projects: removed, sessions: [], pinnedFiles: [], query: "" }), []);
});

test("sidebar session recency sorting and fixed project order", () => {
  function session(file: string, cwd: string, updatedAt: number): SessionInfo {
    return {
      file,
      sessionId: file,
      cwd,
      messageCount: 1,
      updatedAt,
    };
  }

  const alpha = session("alpha", "D:\\alpha", 300);
  const beta = session("beta", "D:\\beta", 200);
  const olderRestored = session("older", "D:\\alpha", 100);

  const ordered = buildSidebarProjectGroups({
    query: "",
    sessions: [alpha, beta],
    projects: [],
    pinnedFiles: [],
    workspaceOrder: [alpha.cwd, beta.cwd],
  });
  assert.deepEqual(
    ordered.map(([workspace]) => workspace),
    [alpha.cwd, beta.cwd],
    "projects should follow their persisted workspace order",
  );

  const refreshedBeta = session(beta.file, beta.cwd, 900);
  assert.deepEqual(
    sortSidebarSessions([alpha, refreshedBeta, olderRestored], []).map((item) => item.file),
    [refreshedBeta.file, alpha.file, olderRestored.file],
    "sessions must sort strictly descending by conversation updatedAt",
  );
  assert.deepEqual(
    sortSidebarSessions([olderRestored, alpha, refreshedBeta], []).map((item) => item.file),
    [refreshedBeta.file, alpha.file, olderRestored.file],
    "restoring an older session places it by its true updatedAt rather than jumping to the top",
  );

  const afterBetaActivity = buildSidebarProjectGroups({
    query: "",
    sessions: [refreshedBeta, alpha],
    projects: [],
    pinnedFiles: [],
    workspaceOrder: [alpha.cwd, beta.cwd],
  });
  assert.deepEqual(
    afterBetaActivity.map(([workspace]) => workspace),
    [alpha.cwd, beta.cwd],
    "project groups must not move when an existing session becomes active",
  );

  assert.deepEqual(
    sortSidebarSessions([refreshedBeta, alpha, olderRestored], [olderRestored.file.toUpperCase()]).map((item) => item.file),
    [olderRestored.file, refreshedBeta.file, alpha.file],
    "pinned sessions should sort before unpinned ones with case-insensitive path matching",
  );

  const configs: ProjectConfig[] = [
    { path: beta.cwd.toUpperCase(), name: "", pinned: true, hidden: false },
  ];
  const withPinnedProject = buildSidebarProjectGroups({
    query: "",
    sessions: [alpha, beta],
    projects: configs,
    pinnedFiles: [],
    workspaceOrder: [alpha.cwd, beta.cwd],
  });
  assert.deepEqual(
    withPinnedProject.map(([workspace]) => workspace.toLowerCase()),
    [beta.cwd.toLowerCase(), alpha.cwd.toLowerCase()],
    "pinned projects should override workspace order",
  );

  const withEmptyAndHidden = buildSidebarProjectGroups({
    query: "",
    sessions: [alpha, session("hidden-chat", "D:\\hidden", 500)],
    projects: [
      { path: "D:\\empty", name: "Empty Project", pinned: false, hidden: false },
      { path: "D:\\hidden", name: "Hidden", pinned: false, hidden: true },
    ],
    pinnedFiles: [],
    workspaceOrder: ["D:\\empty", alpha.cwd],
  });
  assert.deepEqual(
    withEmptyAndHidden.map(([workspace, chats]) => [workspace, chats.length]),
    [
      ["D:\\empty", 0],
      [alpha.cwd, 1],
    ],
    "hidden projects are filtered out while empty registered projects stay listed in persisted order",
  );
});

test("visibleProjectSessions, time buckets, and compact relative timestamps", () => {
  const chats: SessionInfo[] = Array.from({ length: 7 }, (_, index) => ({
    file: `s-${index}`,
    sessionId: `s-${index}`,
    cwd: "D:\\proj",
    messageCount: 1,
    updatedAt: 1_000 - index * 10,
  }));

  const collapsed = visibleProjectSessions(chats, false, (item) => item.file === "s-6", 5);
  assert.deepEqual(
    collapsed.visible.map((item) => item.file),
    ["s-0", "s-1", "s-2", "s-3", "s-4", "s-6"],
    "active/running/approval sessions beyond the cap stay visible when collapsed",
  );
  assert.equal(collapsed.hiddenCount, 1);
  assert.equal(collapsed.expandLabel, "展开其余 1 个会话");
  const drafts = new Set(["s-0", "s-5", "s-6"]);
  const withDrafts = visibleProjectSessions(chats, false, (item) => item.file === "s-6", 5, (item) => drafts.has(item.file));
  assert.equal(withDrafts.expandLabel, "展开其余 1 个会话 · 1 份草稿");

  const expanded = visibleProjectSessions(chats, true, (item) => item.file === "s-6", 5);
  assert.equal(expanded.visible.length, 7);
  assert.equal(expanded.hiddenCount, 0);
  assert.equal(expanded.expandLabel, "");

  const now = new Date(2026, 10, 17, 15, 30, 0).getTime();
  const sPinned: SessionInfo = { file: "p", sessionId: "p", cwd: "D:\\p", messageCount: 1, updatedAt: new Date(2026, 0, 5).getTime() };
  const sToday: SessionInfo = { file: "t", sessionId: "t", cwd: "D:\\p", messageCount: 1, updatedAt: now - 5 * 60_000 };
  const sYesterday: SessionInfo = { file: "y", sessionId: "y", cwd: "D:\\p", messageCount: 1, updatedAt: new Date(2026, 10, 16, 18, 0).getTime() };
  const sWeek: SessionInfo = { file: "w", sessionId: "w", cwd: "D:\\p", messageCount: 1, updatedAt: new Date(2026, 10, 13, 12, 0).getTime() };
  const sMonth: SessionInfo = { file: "m", sessionId: "m", cwd: "D:\\p", messageCount: 1, updatedAt: new Date(2026, 9, 25, 12, 0).getTime() };
  const sOlder: SessionInfo = { file: "o", sessionId: "o", cwd: "D:\\p", messageCount: 1, updatedAt: new Date(2025, 11, 10, 12, 0).getTime() };

  const buckets = groupSessionsByTimeBucket(
    [sOlder, sMonth, sWeek, sYesterday, sToday, sPinned],
    [sPinned.file],
    now,
  );
  assert.deepEqual(
    buckets.map((bucket) => [bucket.label, bucket.sessions.map((item) => item.file)]),
    [
      ["置顶", ["p"]],
      ["今天", ["t"]],
      ["昨天", ["y"]],
      ["过去 7 天", ["w"]],
      ["过去 30 天", ["m"]],
      ["更早", ["o"]],
    ],
  );

  assert.equal(compactRelativeTime({ ...sToday, updatedAt: now - 20_000 }, now), "刚刚");
  assert.equal(compactRelativeTime(sToday, now), "5m");
  assert.equal(compactRelativeTime({ ...sToday, updatedAt: now - 3 * 3_600_000 }, now), "3h");
  assert.equal(compactRelativeTime(sWeek, now), "4d");
  assert.equal(compactRelativeTime(sPinned, now), "01/05");
  assert.equal(compactRelativeTime(sOlder, now), "25/12");
});
