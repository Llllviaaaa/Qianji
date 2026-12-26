import {
  appendFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context } from "@deepseek-ai/cordis";
import { Sessions } from "@qianji/session";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBotHarnessHost } from "../packages/bot/src/harness/bot-tools-host";
import { BotStateStore } from "../packages/bot/src/store";
import { buildBotSnapshotResult } from "../packages/bot/src/store-actions";

const generated = "由千机在专属虚拟服务器内持续维护的常驻追踪空间";

describe("local Bot spaces", () => {
  let dataDir: string;
  let ctx: Context;
  let store: BotStateStore;
  const document = (id: string) => join(store.botWorkspaceDir, "spaces", id + ".md");
  const snapshot = async () => buildBotSnapshotResult({
    st: await store.ensureLoaded(), botWorkspaceDir: store.botWorkspaceDir, soulContent: "", memoryUpdatedAt: "",
  });

  beforeEach(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "qianji-spaces-"));
    ctx = new Context();
    await ctx.plugin(Sessions);
    store = new BotStateStore(ctx.sessions, { dataDir });
    await store.ensureLoaded();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await ctx.fiber.dispose();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("stores real local Markdown, preserves supplied descriptions and derives age from the timestamp", async () => {
    const space = await store.createSpace("我想创建一个空间，关于 项目记录");
    expect(space).toMatchObject({ title: "项目记录", metricBadge: "本地文档", updatedLabel: "刚刚" });
    expect(space.description).toContain("未设置自动同步");
    expect(readFileSync(document(space.id), "utf8")).toContain(space.description);
    expect(space.handoff?.summary).toBe(space.description);
    const custom = await store.createSpace("项目资料", "只记录本月进展");
    expect(custom.description).toBe("只记录本月进展");
    expect(readFileSync(document(custom.id), "utf8")).toBe("# 项目资料\n\n只记录本月进展\n");
    vi.spyOn(Date, "now").mockReturnValue(space.updatedAt + 65 * 60_000);
    expect((await snapshot()).spaces.find(s => s.id === space.id)?.updatedLabel).toBe("1小时前");
    expect(space.updatedLabel).toBe("刚刚");
    space.updatedAt = 0;
    expect((await snapshot()).spaces.find(s => s.id === space.id)?.updatedLabel).toBe("时间未知");
  });

  it("migrates only generated labels and keeps custom text, previous notes and disk edits across reloads", async () => {
    const first = await store.createSpace("旧版", generated);
    const custom = await store.createSpace("自定义", "虚拟服务器排查资料");
    const other = await store.createSpace("另一个空间", "用户原文");
    first.metricBadge = custom.metricBadge = "实时同步";
    first.description += " · 旧版笔记";
    other.metricBadge = "三项进展";
    const file = document(first.id);
    appendFileSync(file, "外部编辑器中的文字\n");
    const original = readFileSync(file, "utf8");
    store.persist();
    store = new BotStateStore(ctx.sessions, { dataDir });
    const migrated = (await snapshot()).spaces;
    const old = migrated.find(s => s.id === first.id);
    expect(old?.metricBadge).toBe("本地文档");
    expect(old?.description).toContain("旧版笔记");
    expect(old?.description).not.toContain(generated);
    expect(old?.handoff?.summary).toBe(old?.description);
    expect(migrated.find(s => s.id === custom.id)).toMatchObject({
      description: custom.description, metricBadge: "本地文档", handoff: { summary: custom.description },
    });
    expect(migrated.find(s => s.id === other.id)).toEqual(other);
    store = new BotStateStore(ctx.sessions, { dataDir });
    expect((await snapshot()).spaces).toEqual(migrated);
    expect(readFileSync(file, "utf8")).toBe(original);
  });

  it("appends the entire note to the correct document, preserves previous edits and updates the preview", async () => {
    const space = await store.createSpace("日报", "进度");
    const sibling = await store.createSpace("日报汇总", "另外一份");
    const file = document(space.id);
    appendFileSync(file, "外部编辑记录\n");
    const original = readFileSync(file, "utf8");
    const notify = vi.fn();
    const host = createBotHarnessHost(store, notify);
    const note = "今天完成了".repeat(42) + "\n完整结尾";
    await host.manageSpace({ action: "append", title: space.title, note });
    expect(notify).toHaveBeenCalledWith("space-updated");
    expect(readFileSync(file, "utf8")).toBe(original + "\n" + note + "\n");
    expect(readFileSync(document(sibling.id), "utf8")).not.toContain(note);
    store = new BotStateStore(ctx.sessions, { dataDir });
    const saved = (await snapshot()).spaces.find(s => s.id === space.id);
    expect(saved?.description).toContain("进度 · 今天完成了");
    expect(saved?.description).toContain("…");
    expect(saved?.handoff?.summary).toBe(saved?.description);
  });

  it("distinguishes saved Markdown from a failed index and never reports the append as a full success", async () => {
    const space = await store.createSpace("进度");
    const notify = vi.fn();
    const host = createBotHarnessHost(store, notify);
    const failure = new Error("private internal path");
    vi.spyOn(store, "persist").mockImplementationOnce(() => { throw failure; });
    await expect(host.manageSpace({ action: "append", title: space.title, note: "已按时完成" })).rejects.toMatchObject({
      name: "RpcError", data: "space-index-append", cause: failure,
      message: expect.stringMatching(/正文已写入.*索引保存失败.*先核对.*不要重复追加/),
    });
    expect(notify).not.toHaveBeenCalled();
    expect(readFileSync(document(space.id), "utf8").match(/已按时完成/g)).toHaveLength(1);
    // Retrying just the metadata write persists the preview without replaying the append.
    store.persist();
    store = new BotStateStore(ctx.sessions, { dataDir });
    expect((await snapshot()).spaces[0]?.description).toContain("已按时完成");
    expect(readFileSync(document(space.id), "utf8").match(/已按时完成/g)).toHaveLength(1);
  });

  it("reports partial creation and deletion for direct and tool requests", async () => {
    const notify = vi.fn();
    const host = createBotHarnessHost(store, notify);
    vi.spyOn(store, "persist").mockImplementation(() => { throw new Error("disk full"); });
    const createError = { data: "space-index-create", message: expect.stringMatching(/已创建.*索引保存失败.*不要重复创建/) };
    await expect(store.createSpace("空间甲")).rejects.toMatchObject(createError);
    await expect(host.manageSpace({ action: "create", title: "空间乙" })).rejects.toMatchObject(createError);
    expect(notify).not.toHaveBeenCalled();
    const entries = (await store.ensureLoaded()).spaces;
    expect(entries).toHaveLength(2);
    for (const entry of entries) expect(readFileSync(document(entry.id), "utf8")).toContain(entry.title);
    const id = entries[0]?.id ?? "";
    await expect(store.deleteSpace(id)).rejects.toMatchObject({
      data: "space-index-delete", message: expect.stringMatching(/已删除.*索引保存失败.*不要重复删除/),
    });
    expect(() => readFileSync(document(id))).toThrow(/ENOENT/);
  });

  it("reports empty, ambiguous and missing targets without reporting a successful update", async () => {
    const space = await store.createSpace("周报");
    const notify = vi.fn();
    const host = createBotHarnessHost(store, notify);
    const append = (title: string, note = "今日进展") => host.manageSpace({ action: "append", title, note });
    await expect(append("周报", "  ")).rejects.toThrow("笔记");
    await expect(append("周")).rejects.toThrow("完整标题");
    unlinkSync(document(space.id));
    await expect(append("周报")).rejects.toThrow("移走或删除");
    await store.createSpace("周报");
    await expect(append("周报")).rejects.toThrow("同名");
    expect(notify).not.toHaveBeenCalled();
    expect(space.description).not.toContain("今日进展");
  });

  it("refuses invalid ids, unregistered files and linked documents before changing the file or metadata", async () => {
    const host = createBotHarnessHost(store, vi.fn());
    const space = await store.createSpace("项目");
    const file = document(space.id);
    const related = join(store.botWorkspaceDir, "important.md");
    writeFileSync(related, "其他内容");
    space.id = "../important";
    const append = () => host.manageSpace({ action: "append", title: space.title, note: "不应写入" });
    await expect(append()).rejects.toThrow("标识");
    await expect(store.deleteSpace(space.id)).rejects.toThrow("标识");
    const unknown = "space-1234abcd";
    writeFileSync(document(unknown), "未登记");
    await expect(store.deleteSpace(unknown)).rejects.toThrow("未找到");
    expect(readFileSync(document(unknown), "utf8")).toBe("未登记");
    space.id = "space-00000001";
    unlinkSync(file);
    linkSync(related, document(space.id));
    await expect(append()).rejects.toThrow("链接");
    await expect(store.deleteSpace(space.id)).rejects.toThrow("链接");
    expect(readFileSync(related, "utf8")).toBe("其他内容");
    expect((await store.ensureLoaded()).spaces).toContain(space);
  });

  it("rejects a redirected spaces directory", async () => {
    const target = join(dataDir, "elsewhere");
    mkdirSync(target);
    symlinkSync(target, join(store.botWorkspaceDir, "spaces"), "junction");
    await expect(store.createSpace("客户资料")).rejects.toThrow("目录");
    expect((await store.ensureLoaded()).spaces).toHaveLength(0);
  });
});
