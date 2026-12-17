import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { archiveSidebarGroup, buildSidebarProjectGroups, type SidebarSessionItem } from "../src/builtin-plugins/core-sidebar/sidebarHelpers";
import { SidebarMatch, SidebarQuery } from "../src/builtin-plugins/core-sidebar/sidebarSearch";

function session(file: string, cwd: string, updatedAt: number, name = "自动保存"): SidebarSessionItem {
  return { file, sessionId: file, cwd, messageCount: 1, updatedAt, name };
}

test("body hits share normalized projects and pin order, without reviving removed or hidden chats", () => {
  const newer = session("harness:a", "d:/shared", 20, "插件调试");
  const older = session("Harness:B", "D:\\Shared\\", 10);
  const hidden = session("harness:hidden", "d:/private", 100);
  const options = {
    projects: [
      { path: "D:\\SHARED", name: "工程", hidden: false, pinned: false },
      { path: "D:/private/", name: "隐藏", hidden: true, pinned: false },
    ],
    query: "插件",
    pinnedFiles: ["harness:b"],
    bodyMatches: new Map([["harness:a", "插件调试"], ["harness:b", "插件"], ["harness:hidden", "插件"]]),
  };
  expect(buildSidebarProjectGroups({ ...options, sessions: [newer, hidden, older] }))
    .toEqual([["D:\\SHARED", [older, newer]]]);
  expect(buildSidebarProjectGroups({ ...options, sessions: [hidden, newer] }))
    .toEqual([["D:\\SHARED", [newer]]]);
});

test("the idle sidebar does not parse the first message of each historical chat", () => {
  const chat = {
    ...session("harness:a", "d:/shared", 12),
    name: "",
    get firstMessage(): string { throw new Error("unexpected historical title parse"); },
  };
  const result = buildSidebarProjectGroups({ query: " ", projects: [], pinnedFiles: [], sessions: [chat] });
  expect(result[0]?.[1][0]).toBe(chat);
});

test("query highlighting is literal, escaped and keeps the match in view for long excerpts", () => {
  const html = renderToStaticMarkup(
    <SidebarQuery.Provider value="[a].*">
      <SidebarMatch text="一段可能让匹配词消失在侧栏之外的较长前缀 [A].* <img>" excerpt />
    </SidebarQuery.Provider>,
  );
  expect(html).toContain("<mark>[A].*</mark> &lt;img&gt;");
  expect(html).toMatch(/^….{8}<mark>/);
});

test("bulk archive bounds concurrent writes and reports partial failure without skipping later sessions", async () => {
  let pending = 0;
  let peak = 0;
  const saved: string[] = [];
  const chats = Array.from({ length: 35 }, (_, i) => session(`harness:${i}`, "d:/shared", i));
  const failures = await archiveSidebarGroup(chats, async (chat) => {
    peak = Math.max(++pending, peak);
    await Promise.resolve();
    pending -= 1;
    if (chat.file === "harness:3") throw new Error("busy");
    saved.push(chat.file);
  });
  expect(peak).toBeLessThanOrEqual(8);
  expect(failures).toEqual([new Error("busy")]);
  expect(saved).toHaveLength(34);
  expect(saved.at(-1)).toBe("harness:34");
});
