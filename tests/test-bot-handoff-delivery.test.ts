import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context } from "@deepseek-ai/cordis";
import { Sessions } from "@qianji/session";
import * as sessionJsonl from "@qianji/session-jsonl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotStateStore } from "../packages/bot/src/store";

const submission = {
  handoffId: "space-review",
  requestId: "delivery-one",
  title: "检查文档",
  summary: "已核对两份文档",
};

describe("Bot handoff delivery", () => {
  let dataDir: string;
  let ctx: Context;

  async function start() {
    ctx = new Context();
    await ctx.plugin(Sessions);
    await ctx.plugin(sessionJsonl, { dir: join(dataDir, "sessions") });
    const store = new BotStateStore(ctx.sessions, { dataDir });
    const state = await store.ensureLoaded();
    const session = await ctx.sessions.get(state.mainSessionId);
    if (!session) throw new Error("Expected a main session");
    return {
      store,
      session,
      activities: () => state.activityGroups.flatMap(group => group.items),
      replies: () => session.events.filter(event => event.type === "assistant"),
    };
  }

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "qianji-handoff-"));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await ctx.fiber.dispose();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("returns the same activity for concurrent submissions and a retry after a lost acknowledgement", async () => {
    const { store, session, activities, replies } = await start();
    const params = { ...submission, mainSessionId: session.id };
    const [first, second] = await Promise.all([store.completeHandoff(params), store.completeHandoff(params)]);
    expect(second).toEqual(first);
    expect(await store.completeHandoff(params)).toEqual(first);
    expect(activities()).toEqual([first]);
    expect(replies()).toHaveLength(1);
    expect(replies()[0]?.data.content).toEqual([{ type: "text", text: expect.stringContaining(params.summary) }]);

    // Reopen both the Bot state and the JSONL session without any in-memory cache.
    await ctx.fiber.dispose();
    const restored = await start();
    expect(restored.session.id).toBe(session.id);
    expect((await restored.store.completeHandoff(params)).id).toBe(first.id);
    expect(restored.replies()).toHaveLength(1);
    expect(restored.activities().map(item => item.id)).toEqual([first.id]);
  });

  it("repairs an interrupted activity write without appending the reply again", async () => {
    const { store, session, replies, activities } = await start();
    vi.spyOn(session, "flush").mockRejectedValueOnce(new Error("disk flush failed"));
    await expect(store.completeHandoff(submission)).rejects.toThrow("disk flush failed");
    expect(replies()).toHaveLength(1);
    expect(activities()).toHaveLength(0);

    await ctx.fiber.dispose();
    const restored = await start();
    expect(restored.replies()).toHaveLength(1);
    expect(restored.activities()).toHaveLength(0);
    const repaired = await restored.store.completeHandoff(submission);
    expect(restored.activities()).toEqual([repaired]);
    expect(restored.replies()).toHaveLength(1);
  });

  it("allows new submissions for the same space but rejects changes to an already delivered request", async () => {
    const { store, activities, replies } = await start();
    const original = await store.completeHandoff(submission);
    await expect(store.completeHandoff({ ...submission, summary: "新的检查结果" })).rejects.toThrow();
    const next = await store.completeHandoff({ ...submission, requestId: "delivery-two" });
    expect(next.id).not.toBe(original.id);
    expect(activities()).toHaveLength(2);
    expect(replies()).toHaveLength(2);
  });

  it("still accepts legacy calls without a request id as separate deliveries", async () => {
    const { store, activities, replies } = await start();
    const params = { handoffId: submission.handoffId, summary: submission.summary };
    await store.completeHandoff(params);
    await store.completeHandoff(params);
    expect(activities()).toHaveLength(2);
    expect(replies()).toHaveLength(2);
  });

  it("does not redirect a pending return to the replacement main session after a reset", async () => {
    const { store, session } = await start();
    const fresh = await store.resetAllBotData();
    expect(fresh.mainSessionId).not.toBe(session.id);
    await expect(store.completeHandoff({ ...submission, mainSessionId: session.id })).rejects.toThrow("主会话已变更");
    const replacement = await ctx.sessions.get(fresh.mainSessionId);
    expect(replacement?.state().messages).toHaveLength(0);
    expect((await store.ensureLoaded()).activityGroups).toHaveLength(0);
  });

  it("does not report delivery if the session disappears between loading and appending", async () => {
    const { store, session, activities, replies } = await start();
    vi.spyOn(ctx.sessions, "get").mockResolvedValueOnce(session).mockResolvedValueOnce(undefined);
    await expect(store.completeHandoff(submission)).rejects.toThrow("主会话");
    expect(activities()).toHaveLength(0);
    expect(replies()).toHaveLength(0);
  });

  it("returns to a named chat only while it belongs to the originating Bot", async () => {
    const { store, session, replies, activities } = await start();
    const side = await store.createSideChat("原会话");
    const params = { ...submission, mainSessionId: session.id, returnSessionId: side.sessionId };
    const receipt = await store.completeHandoff(params);
    expect(receipt.sessionId).toBe(side.sessionId);
    expect(await store.completeHandoff(params)).toEqual(receipt);
    const target = await ctx.sessions.get(side.sessionId);
    expect(target?.events.filter(e => e.type === "assistant")).toHaveLength(1);
    const unrelated = ctx.sessions.create({ cwd: dataDir });
    await expect(store.completeHandoff({ ...params, returnSessionId: unrelated.id })).rejects.toThrow("原会话");
    expect(unrelated.events.some(e => e.type === "assistant")).toBe(false);
    await store.deleteSideChat(side.id);
    await expect(store.completeHandoff(params)).rejects.toThrow("原会话");
    expect(replies()).toHaveLength(0);
    expect(activities()).toEqual([receipt]);
  });

  it("shows the reviewed result without earlier tools, later messages or inferred patrol steps", async () => {
    const { store, session, activities } = await start();
    session.append("tool-call", { callId: "old", name: "read", args: { path: "other" } });
    await store.createSpace("巡检记录");
    const first = await store.completeHandoff({ ...submission, title: "巡检记录" });
    await store.completeHandoff({ ...submission, requestId: "next", summary: "另一份摘要" });
    const trace = await store.getActivityTrace({ activityId: first.id });
    expect(trace.summary).toBe(submission.summary);
    expect(trace.steps.map(step => step.kind)).toEqual(["start", "done"]);
    expect(activities().some(item => item.kind === "space")).toBe(true);
    expect(first.turnStartSeq).toBe(first.turnEndSeq);
  });

  it("refuses changed content with an already delivered request id", async () => {
    const { store, activities, replies } = await start();
    await store.completeHandoff(submission);
    await expect(store.completeHandoff({ ...submission, summary: "不同内容" })).rejects.toThrow("已保存");
    expect(activities()).toHaveLength(1);
    expect(replies()).toHaveLength(1);
  });

  it("rejects an empty summary without recording a successful return", async () => {
    const { store, activities, replies } = await start();
    await expect(store.completeHandoff({ ...submission, summary: "  \n" })).rejects.toThrow();
    expect(activities()).toHaveLength(0);
    expect(replies()).toHaveLength(0);
  });
});
