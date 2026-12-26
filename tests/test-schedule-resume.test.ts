import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context } from "@deepseek-ai/cordis";
import { AgentLoop, MAX_LENGTH_CONTINUATIONS } from "@qianji/agent-loop";
import { LlmService, type StreamChunk } from "@qianji/llm";
import { Schedule, type Config, type ScheduledRun } from "@qianji/schedule";
import { Sessions } from "@qianji/session";
import { SystemPrompt } from "@qianji/system-prompt";
import { ScriptedProvider, textReply, useScriptedProvider } from "@qianji/testkit";
import { Tools } from "@qianji/tools";
import { Ui } from "@qianji/ui";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const minute = 60_000;
const start = new Date(2026, 9, 28, 8).getTime();
let dir: string;
let now: number;
let ctx: Context;
const model = { provider: "scripted", model: "m" };
const once = () => ({ id: "t", name: "Check", prompt: "Check", cwd: dir, frequency: "once" as const, runAt: start + minute });
const runsFile = () => join(dir, "schedule-runs.jsonl");
const tasksFile = () => join(dir, "schedules.json");

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "qj-schedule-resume-"));
  now = start;
  ctx = new Context();
});

afterEach(async () => {
  await ctx.fiber.dispose();
  rmSync(dir, { recursive: true, force: true });
});

async function setup(config: Partial<Config> = {}, replies = [textReply("first"), textReply("second")]) {
  await ctx.plugin(LlmService, { maxAttempts: 1 });
  await ctx.plugin(Sessions);
  await ctx.plugin(Ui);
  await ctx.plugin(Tools);
  await ctx.plugin(SystemPrompt);
  await ctx.plugin(AgentLoop);
  const provider = new ScriptedProvider(replies);
  useScriptedProvider(ctx, provider);
  await ctx.plugin(Schedule, {
    tasksFile: tasksFile(), runsFile: runsFile(), defaultModel: model, tickMs: 60_000,
    now: () => now, ...config,
  });
  return ctx.schedule;
}

function afterCrash(history: string) {
  const task = {
    ...once(), enabled: true, permissionMode: "ask", hour: 8, minute: 1, weekday: 3,
    lastRunAt: start + minute, lastStatus: "running", lastMessage: "",
  };
  writeFileSync(tasksFile(), JSON.stringify([task]));
  writeFileSync(runsFile(), history);
  now = start + 5 * minute;
}

const running: ScheduledRun = {
  id: "run-1", taskId: "t", taskName: "Check", trigger: "scheduled",
  startedAt: start + minute, status: "running", output: "",
};

describe("schedule recovery", () => {
  it.each([
    ["refusal", "无法完成此请求", "拒绝"],
    ["length", "以下是检查结果的前半部分", "截断"],
  ] as const)("reports unfinished %s output even when the agent loop settles normally", async (reason, text, explanation) => {
    const reply: StreamChunk[] = [{ type: "text-delta", index: 0, text }, { type: "finish", reason }];
    const schedule = await setup({}, Array.from({ length: MAX_LENGTH_CONTINUATIONS + 1 }, () => reply));
    schedule.save(once());
    now += minute;
    const run = await schedule.run("t", "scheduled");
    expect(run.status).toBe("error");
    expect(run.output).toContain("未完成");
    expect(run.output).toContain(explanation);
    expect(run.output).toContain(text);
    expect(schedule.runs("t")).toEqual([run]);
    expect(schedule.list()[0]).toMatchObject({ lastStatus: "error", lastMessage: run.output, enabled: false });
  });

  it("accepts the final complete reply after a successful length continuation", async () => {
    const schedule = await setup({}, [
      [{ type: "text-delta", index: 0, text: "待续" }, { type: "finish", reason: "length" }],
      textReply("已核对全部文件"),
    ]);
    schedule.save(once());
    expect(await schedule.run("t", "manual")).toMatchObject({ status: "success", output: "已核对全部文件" });
  });

  it("coalesces missed intervals on wake and never overlaps a running task", async () => {
    const schedule = await setup();
    schedule.save({ ...once(), frequency: "interval", intervalMinutes: 5 });
    now += 47 * minute;
    schedule.tick();
    schedule.tick();
    await expect(schedule.run("t", "manual")).rejects.toThrow("already running");
    await expect.poll(() => schedule.list()[0]?.lastStatus).toBe("success");
    schedule.tick();
    expect(schedule.list()[0]?.nextRunAt).toBe(now + 5 * minute);
    expect(schedule.runs("t")).toHaveLength(1);
  });

  it("preserves a future appointment saved while the earlier one is finishing", async () => {
    const schedule = await setup();
    schedule.save(once());
    now += minute;
    schedule.tick();
    expect(schedule.isRunning("t")).toBe(true);
    const next = now + 10 * minute;
    schedule.save({ ...once(), runAt: next });
    await expect.poll(() => schedule.isRunning("t")).toBe(false);
    expect(schedule.list()[0]).toMatchObject({ enabled: true, nextRunAt: next });
    now = next;
    schedule.tick();
    await expect.poll(() => schedule.list()[0]?.enabled).toBe(false);
    expect(schedule.runs("t").map(run => run.output)).toEqual(["second", "first"]);
  });

  it("keeps an early manual run separate but consumes a due one-shot run on wake", async () => {
    const schedule = await setup();
    schedule.save(once());
    await schedule.run("t", "manual");
    expect(schedule.list()[0]).toMatchObject({ enabled: true, nextRunAt: start + minute });
    now += 5 * minute;
    await schedule.run("t", "manual");
    schedule.tick();
    expect(schedule.isRunning("t")).toBe(false);
    expect(schedule.list()[0]?.enabled).toBe(false);
    expect(schedule.runs("t").map(run => run.trigger)).toEqual(["manual", "manual"]);
  });

  it("runs an untouched overdue one-shot only once across restart and successive ticks", async () => {
    now += 5 * minute;
    writeFileSync(tasksFile(), JSON.stringify([{ ...once(), enabled: true, nextRunAt: start + minute }]));
    const schedule = await setup();
    schedule.tick();
    await expect.poll(() => schedule.list()[0]?.lastStatus).toBe("success");
    schedule.tick();
    expect(schedule.list()[0]?.enabled).toBe(false);
    expect(schedule.runs("t")).toMatchObject([{ trigger: "scheduled", startedAt: now }]);
  });

  it("records startup failures and releases the slot so another task can run", async () => {
    const schedule = await setup({ maxConcurrent: 1, defaultModel: () => { throw new Error("model unavailable"); } });
    schedule.save(once());
    now += minute;
    schedule.tick();
    await expect.poll(() => schedule.list()[0]?.lastStatus).toBe("error");
    expect(schedule.isRunning("t")).toBe(false);
    expect(schedule.runs("t")).toMatchObject([{ status: "error", output: "model unavailable" }]);
    schedule.tick();
    expect(schedule.runs("t")).toHaveLength(1);
    schedule.save({ ...once(), model, id: "other", runAt: now + minute });
    expect((await schedule.run("other", "manual")).status).toBe("success");
  });

  it("does not leave a phantom running task if the run log cannot be written", async () => {
    const schedule = await setup();
    schedule.save(once());
    mkdirSync(runsFile());
    await expect(schedule.run("t", "manual")).rejects.toThrow();
    expect(schedule.isRunning("t")).toBe(false);
    expect(schedule.list()[0]?.lastStatus).toBe("error");
    expect(schedule.list()[0]?.nextRunAt).toBe(start + minute);
  });

  it("keeps recovery records readable after a torn last line and never replays an interrupted one-shot", async () => {
    afterCrash(JSON.stringify(running) + '\n{"id":"run-1","status":');
    const schedule = await setup();
    schedule.tick();
    expect(schedule.list()[0]).toMatchObject({ enabled: false, lastStatus: "interrupted" });
    expect(schedule.runs()).toMatchObject([{ id: "run-1", status: "interrupted", finishedAt: now }]);
  });

  it("recovers the committed result when only the task snapshot still says running", async () => {
    const done = { ...running, status: "success", output: "already finished", finishedAt: start + 2 * minute };
    afterCrash(JSON.stringify(running) + "\n" + JSON.stringify(done) + "\n");
    const schedule = await setup();
    schedule.tick();
    expect(schedule.list()[0]).toMatchObject({ enabled: false, lastStatus: "success", lastMessage: done.output });
    expect(schedule.runs()).toEqual([done]);
  });

  it("never borrows an earlier success from the same task for an interrupted run", async () => {
    const old = { ...running, status: "success", startedAt: start - minute, finishedAt: start, output: "old success" };
    afterCrash(JSON.stringify(old) + "\n");
    const schedule = await setup();
    expect(schedule.list()[0]).toMatchObject({ enabled: false, lastStatus: "interrupted" });
  });
});
