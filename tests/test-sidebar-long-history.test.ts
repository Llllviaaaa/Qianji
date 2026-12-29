import { expect, test, vi } from "vitest";
import {
  buildSidebarProjectGroups,
  type SidebarSessionItem,
} from "../src/builtin-plugins/core-sidebar/sidebarHelpers";

function chat(id: number, cwd: string, name?: string): SidebarSessionItem {
  const file = `harness:${id}`;
  return { file, sessionId: file, cwd, updatedAt: id, messageCount: 1, name };
}

test("a project-only search reads each project label once and skips historical title parsing", () => {
  const projectLabels = new Map([["d:/north/client", "华北客户"], ["d:/south/client", "华南客户"]]);
  const readLabel = vi.spyOn(projectLabels, "get");
  const sessions = Array.from({ length: 1200 }, (_, id) => ({
    ...chat(id, id % 2 ? "D:\\north\\client" : "D:\\south\\client"),
    get firstMessage(): string { throw new Error("project already matches all terms"); },
  }));
  const groups = buildSidebarProjectGroups({
    sessions, projects: [], projectLabels, pinnedFiles: [], query: "客户 CLIENT",
  });
  expect(readLabel).toHaveBeenCalledTimes(2);
  expect(groups.map(([cwd, chats]) => [cwd, chats.length, chats[0].updatedAt])).toEqual([
    ["D:\\north\\client", 600, 1199], ["D:\\south\\client", 600, 1198],
  ]);
});

test("title terms stay local to a path and a single query, including equivalent Windows paths", () => {
  const a = chat(1, "D:\\north\\client", "核对报价");
  const b = chat(2, "d:/NORTH/client/", "核对报价");
  const c = chat(3, "d:/south/client", "参考 north\\client");
  const d = chat(4, a.cwd, "回访");
  const pathOnly = chat(5, c.cwd, "north\\client"); // The preview shows only the leaf.
  const options = { sessions: [a, b, c, d, pathOnly], projects: [], pinnedFiles: [] };
  expect(buildSidebarProjectGroups({ ...options, query: "north\\client 报价" })).toEqual([[a.cwd, [b, a]]]);
  expect(buildSidebarProjectGroups({ ...options, query: "client/ 报价" })).toEqual([[b.cwd, [b]]]);
  expect(buildSidebarProjectGroups({ ...options, query: "north/client 回访" })).toEqual([[d.cwd, [d]]]);
  expect(buildSidebarProjectGroups({ ...options, query: "north/client south" })).toEqual([[c.cwd, [c]]]);
});
