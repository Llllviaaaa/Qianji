import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readResults, removeResult, resultsKey, saveResult, type SavedResult,
} from "../src/builtin-plugins/core-home/resultStorage";

const project = "D:\\East\\书展";
const other = "D:\\West\\书展";
const entries = new Map<string, string>();
const storage = {
  getItem: (key: string) => entries.get(key) ?? null,
  setItem: (key: string, value: string) => { entries.set(key, value); },
  removeItem: (key: string) => { entries.delete(key); },
};

function result(day: number): SavedResult {
  const phase = day <= 30 ? "视觉规范" : day <= 60 ? "现场导视" : "数字导览";
  return {
    id: "proof-" + day,
    file: "harness:" + phase,
    title: phase + "验收单",
    text: "第 " + day + " 日\n已核对用途、尺寸和交付格式。",
    savedAt: Date.UTC(2026, 0, day, 9),
  };
}

beforeEach(() => {
  entries.clear();
  vi.stubGlobal("localStorage", storage);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("quarterly project results", () => {
  it("keeps 90 daily revisions in newest-first order, even when titles repeat", () => {
    const quarter = Array.from({ length: 90 }, (_, index) => result(index + 1));
    for (const day of quarter) expect(saveResult(project, day)).toBe(true);
    expect(readResults(project)).toEqual(quarter.slice().reverse());
    const original = readResults(project).at(-1);
    expect(original).toEqual(result(1));
  });

  it("isolates same-name projects, normalizes Windows aliases and respects POSIX case", () => {
    saveResult(project, result(1));
    saveResult(other, result(2));
    saveResult("/East/书展", result(3));
    expect(readResults("d:/east/书展/")).toEqual([result(1)]);
    expect(readResults("/east/书展")).toEqual([]);
    expect(readResults("/East/书展 ")).toEqual([]);
    expect(readResults("/East/书展/")).toEqual([result(3)]);
    removeResult("d:/east/书展", result(1).id);
    expect(readResults(other)).toEqual([result(2)]);
    expect(entries.has(resultsKey(project))).toBe(false);
    expect(() => saveResult("  ", result(1))).toThrow(/项目/);
  });

  it("ignores a repeat save with a new id and date but preserves distinct sources and titles", () => {
    const first = result(1);
    const repeat = { ...result(2), text: first.text };
    const source = { ...repeat, file: "harness:印厂复核" };
    const renamed = { ...repeat, id: "revision", title: "交付验收单" };
    saveResult(project, first);
    expect(saveResult(project, repeat)).toBe(false);
    expect(saveResult(project, source)).toBe(true);
    expect(saveResult(project, renamed)).toBe(true);
    expect(readResults(project)).toEqual([renamed, source, first]);
  });

  it("removes only the selected copy after another window has saved a newer one", () => {
    saveResult(project, result(1));
    const selected = readResults(project)[0];
    saveResult(project, result(90));
    expect(removeResult(project, selected.id)).toEqual([result(90)]);
    expect(readResults(project)).toEqual([result(90)]);
    expect(removeResult(project, result(90).id)).toEqual([]);
    expect(entries.has(resultsKey(project))).toBe(false);
  });

  it("will not create two copies that a single removal would delete", () => {
    saveResult(project, result(1));
    expect(() => saveResult(project, { ...result(2), id: result(1).id })).toThrow(/编号重复/);
    expect(readResults(project)).toEqual([result(1)]);
  });

  it.each([
    "{", "null", "{}", "[null]",
    JSON.stringify([result(1), { ...result(2), id: result(1).id }]),
    JSON.stringify([result(1), { ...result(2), file: "tmp:unavailable" }]),
    JSON.stringify([result(1), { ...result(2), savedAt: 9e15 }]),
  ])("preserves damaged collections on read, save and removal (case %#)", raw => {
    entries.set(resultsKey(project), raw);
    expect(() => readResults(project)).toThrow(/读取/);
    expect(() => saveResult(project, result(3))).toThrow(/读取/);
    expect(() => removeResult(project, result(1).id)).toThrow(/读取/);
    expect(entries.get(resultsKey(project))).toBe(raw);
  });

  it("never replaces an unreadable collection or reports a failed write as successful", () => {
    saveResult(project, result(1));
    const denied = () => { throw new Error("storage unavailable"); };
    vi.spyOn(storage, "getItem").mockImplementationOnce(denied);
    expect(() => saveResult(project, result(2))).toThrow(/读取/);
    vi.spyOn(storage, "setItem").mockImplementationOnce(denied);
    expect(() => saveResult(project, result(3))).toThrow(/存储空间或权限/);
    vi.spyOn(storage, "removeItem").mockImplementationOnce(denied);
    expect(() => removeResult(project, result(1).id)).toThrow(/存储空间或权限/);
    expect(readResults(project)).toEqual([result(1)]);
  });

  it.each([
    { title: "印刷密码：演练专用" },
    { text: "交付说明\nBearer " + "x".repeat(32) },
    { text: "草稿\n访问凭证＝演练专用" },
    { text: "交接验证码为１２３４５６" },
  ])("blocks credentials before writing a plaintext copy (case %#)", sensitive => {
    saveResult(project, result(1));
    const write = vi.spyOn(storage, "setItem");
    expect(() => saveResult(project, { ...result(2), ...sensitive })).toThrow(/敏感内容/);
    expect(write).not.toHaveBeenCalled();
    expect(readResults(project)).toEqual([result(1)]);
  });
});
