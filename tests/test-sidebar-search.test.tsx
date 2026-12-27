import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import {
  archiveSidebarGroup, buildSidebarProjectGroups, repoName, sidebarProjectLabels, sidebarProjectScope,
  type SidebarSessionItem,
} from "../src/builtin-plugins/core-sidebar/sidebarHelpers";
import { SidebarMatch, SidebarQuery, SidebarResultExcerpt } from "../src/builtin-plugins/core-sidebar/sidebarSearch";

function session(file: string, cwd: string, updatedAt: number, name = "自动保存"): SidebarSessionItem {
  return { file, sessionId: file, cwd, messageCount: 1, updatedAt, name };
}

test("project and title terms match together, in either order, across Chinese and ordinary spaces", () => {
  const a = session("harness:a", "D:/华东/Client App", 12, "验收前，核对账单");
  const b = session("harness:b", "D:/华南/Client App", 20, a.name);
  const options = {
    sessions: [a, b],
    projects: [{ path: a.cwd, name: "华东 项目", hidden: false, pinned: false }],
    pinnedFiles: [],
  };
  for (const query of ["华东 项目　账单", "账单 华东", "Client App 华东 验收", "账单　核对  华东"]) {
    expect(buildSidebarProjectGroups({ ...options, query })).toEqual([[a.cwd, [a]]]);
  }
  expect(buildSidebarProjectGroups({ ...options, query: "华东 华南" })).toEqual([]);
});

test("duplicate project names use enough path context and do not expose URL credentials", () => {
  const labels = sidebarProjectLabels([
    "D:/华东/交付/Client App", "d:\\华东\\交付\\client app\\", "D:/华南/交付/Client App", "D:/独立",
    "https://someone:secret@example.org/one/site?token=private", "https://example.org/two/site",
  ], repoName);
  expect([...labels.values()]).toEqual(["华东/交付/Client App", "华南/交付/Client App", "独立", "one/site", "two/site"]);
  expect([...sidebarProjectLabels(["D:/甲", "D:/乙"], () => "交付").values()]).toEqual(["甲 · 交付", "乙 · 交付"]);
  expect(sidebarProjectScope("华南/交付/Client App　结款清单", labels)).toEqual({
    text: "结款清单", keys: new Set(["d:/华南/交付/client app"]),
  });
  expect(sidebarProjectScope("client app 结款清单", labels)?.keys.size).toBe(2);
  expect(sidebarProjectScope("独立", labels)).toBeUndefined();
  expect(sidebarProjectScope("独立性 问题", labels)).toBeUndefined();
});

test("project body search still accepts a disambiguated path after archiving the only matching chat", () => {
  const south = "D:/projects/华南/交付 工程";
  const active = sidebarProjectLabels([south, "D:/projects/华东/交付 工程"], repoName);
  const archived = sidebarProjectLabels([south], repoName);
  const expected = { text: "开票日期", keys: new Set([south.toLowerCase()]) };
  for (const labels of [active, archived]) {
    expect(sidebarProjectScope("华南/交付 工程　开票日期", labels)).toEqual(expected);
    expect(sidebarProjectScope("华南\\交付 工程 开票日期", labels)).toEqual(expected);
    expect(sidebarProjectScope("南/交付 工程 开票日期", labels)).toBeUndefined();
  }
  expect(sidebarProjectScope("华东/交付 工程 开票日期", archived)).toBeUndefined();
});

test("pasting a visible Windows project label finds only the right project, including empty projects", () => {
  const north = "D:\\华北\\交付 工程";
  const south = "D:\\华南\\交付 工程";
  const paths = [north, south];
  const projects = paths.map(path => ({ path, name: "测试项目", hidden: false, pinned: false }));
  const projectLabels = sidebarProjectLabels(paths, () => "测试项目");
  const chat = session("harness:one", north, 1);
  const settings = { projects, projectLabels, pinnedFiles: [], sessions: [chat] };
  for (const query of ["华北/交付 工程 · 测试项目", "华北\\交付 工程", "华北/交付 工程"]) {
    expect(buildSidebarProjectGroups({ ...settings, query })).toEqual([[north, [chat]]]);
  }
  expect(buildSidebarProjectGroups({ ...settings, query: "华南/交付 工程 · 测试项目" })).toEqual([[south, []]]);
});

test("a project prefix with spaces takes priority over a shorter prefix", () => {
  const labels = sidebarProjectLabels(["D:/alpha", "D:/beta"], (p) => p.endsWith("alpha") ? "发布" : "发布 清单");
  expect(sidebarProjectScope(" 发布  清单　版本 计划 ", labels)).toEqual({
    text: "版本 计划", keys: new Set(["d:/beta"]),
  });
  const result = renderToStaticMarkup(
    <SidebarQuery.Provider value="发布 提测">
      <SidebarResultExcerpt project="发布 清单" snippet="下午提测" onOpen={() => undefined} />
    </SidebarQuery.Provider>,
  );
  expect(result).toContain("<mark>发布</mark> 清单 · 下午<mark>提测</mark>");
});

test("separate search terms are highlighted even when the first term belongs to the project", () => {
  const html = renderToStaticMarkup(
    <SidebarQuery.Provider value="项目　账单 [A].*">
      <SidebarMatch text="这是一段可以让第一个关键词从侧栏消失的前缀：账单中的 [a].* <img>" excerpt />
    </SidebarQuery.Provider>,
  );
  expect(html).toMatch(/^….{8}<mark>账单<\/mark>中的 <mark>\[a\]\.\*<\/mark> &lt;img&gt;$/);
});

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
