import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import { AgentLoop } from "@qianji/agent-loop";
import { LlmService } from "@qianji/llm";
import { Sessions } from "@qianji/session";
import { SystemPrompt } from "@qianji/system-prompt";
import { ScriptedProvider, textReply, toolReply, useScriptedProvider } from "@qianji/testkit";
import { Tools, textOutput } from "@qianji/tools";
import { Ui } from "@qianji/ui";
import {
  Schedule,
  nextRunAfter,
  validateTask,
  type Config,
  type ScheduledRun,
  type ScheduledTask,
} from "../src/index.ts";

let dir = "";
let ctx: Context | undefined;
afterEach(async () => {
  await ctx?.fiber.dispose();
  ctx = undefined;
  rmSync(dir, { recursive: true, force: true });
});

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();

describe("next run", () => {
  // 2026-10-28 is a Wednesday.
  const wednesday10 = at(2026, 10, 28, 10, 0);
  it.each([
    ["hourly", { hour: 0, minute: 15 }, at(2026, 10, 28, 10, 15)],
    ["hourly", { hour: 0, minute: 0 }, at(2026, 10, 28, 11, 0)],
    ["daily", { hour: 9, minute: 15 }, at(2026, 10, 29, 9, 15)],
    ["daily", { hour: 11, minute: 0 }, at(2026, 10, 28, 11, 0)],
    ["weekly", { hour: 9, minute: 0, weekday: 3 }, at(2026, 11, 4, 9, 0)],
    ["weekly", { hour: 9, minute: 0, weekday: 5 }, at(2026, 10, 30, 9, 0)],
  ] as const)("%s %o", (frequency, time, expected) => {
    expect(nextRunAfter({ frequency, weekday: 1, ...time }, wednesday10)).toBe(expected);
  });

  it("skips weekends for weekdays", () => {
    expect(nextRunAfter({ frequency: "weekdays", hour: 9, minute: 0, weekday: 1 }, at(2026, 10, 30, 10, 0))).toBe(at(2026, 11, 2, 9, 0));
  });

  it("computes interval nextRunAfter with clamping (5..1440, default 30)", () => {
    const base = { frequency: "interval" as const, hour: 0, minute: 0, weekday: 1 };
    expect(nextRunAfter(base, wednesday10)).toBe(wednesday10 + 30 * 60_000);
    expect(nextRunAfter({ ...base, intervalMinutes: 15 }, wednesday10)).toBe(wednesday10 + 15 * 60_000);
    expect(nextRunAfter({ ...base, intervalMinutes: 1 }, wednesday10)).toBe(wednesday10 + 5 * 60_000);
    expect(nextRunAfter({ ...base, intervalMinutes: 9_999 }, wednesday10)).toBe(wednesday10 + 1440 * 60_000);
  });

  it("computes once nextRunAfter and returns undefined when expired or unset", () => {
    const futureTarget = at(2026, 10, 28, 15, 30);
    const base = { frequency: "once" as const, hour: 15, minute: 30, weekday: 1 };
    expect(nextRunAfter({ ...base, runAt: futureTarget }, wednesday10)).toBe(futureTarget);
    expect(nextRunAfter({ ...base, runAt: wednesday10 }, wednesday10)).toBeUndefined();
    expect(nextRunAfter({ ...base, runAt: wednesday10 - 60_000 }, wednesday10)).toBeUndefined();
    expect(nextRunAfter(base, wednesday10)).toBeUndefined();
  });

  it("validates tasks, preserves intervalMinutes/runAt/scope, and keeps unattended runs away from full access", () => {
    const base = { id: "t", name: "Nightly", prompt: "check", cwd: "/w", frequency: "daily" as const, hour: 2, minute: 30 };
    expect(validateTask(base)).toMatchObject({ permissionMode: "ask", enabled: true, weekday: 1 });
    expect(() => validateTask({ ...base, permissionMode: "full-access" as never })).toThrow("permissionMode");
    expect(() => validateTask({ ...base, hour: 24 })).toThrow("hour");
    expect(() => validateTask({ ...base, prompt: " " })).toThrow("prompt is required");

    const intervalValidated = validateTask({
      id: "i1",
      name: "Patrol",
      prompt: "scan",
      cwd: "/bot",
      frequency: "interval",
      intervalMinutes: 2,
      scope: "bot",
    });
    expect(intervalValidated).toMatchObject({
      frequency: "interval",
      intervalMinutes: 5,
      scope: "bot",
    });

    const onceValidated = validateTask({
      id: "o1",
      name: "Reminder",
      prompt: "ping",
      cwd: "/bot",
      frequency: "once",
      runAt: wednesday10 + 60_000,
      scope: "bot",
    });
    expect(validateTask({ ...onceValidated, name: "Reminder 2" }, onceValidated)).toMatchObject({
      frequency: "once",
      runAt: wednesday10 + 60_000,
      scope: "bot",
    });
  });
});

async function setup(replies: Array<ReturnType<typeof textReply>>, config: Partial<Config> = {}, now = () => at(2026, 10, 28, 10, 0)) {
  dir = dir || mkdtempSync(join(tmpdir(), "pid-schedule-"));
  ctx = new Context();
  await ctx.plugin(LlmService, { maxAttempts: 1 });
  await ctx.plugin(Sessions);
  await ctx.plugin(Ui);
  await ctx.plugin(Tools);
  await ctx.plugin(SystemPrompt);
  await ctx.plugin(AgentLoop);
  const provider = new ScriptedProvider(replies);
  useScriptedProvider(ctx, provider);
  // A UI is attached (the desktop is open), yet scheduled runs must not ask it.
  const asked: string[] = [];
  ctx.ui.attach({ request: ({ request }) => void asked.push(request.kind), cancel: () => {}, notify: () => {} });
  ctx.tools.register({
    name: "ask",
    description: "",
    parameters: { type: "object" },
    execute: async (_args, env) => textOutput((await ctx?.ui.confirm(env.sessionId, "Allow?", "x", env.signal)) ? "yes" : "no answer"),
  });
  await ctx.plugin(Schedule, {
    tasksFile: join(dir, "schedules.json"),
    runsFile: join(dir, "schedule-runs.jsonl"),
    defaultModel: { provider: "scripted", model: "m" },
    tickMs: 60_000,
    now,
    ...config,
  });
  return { ctx, provider, asked };
}

const task = () => ({ id: "t1", name: "Report", prompt: "write the report", cwd: dir, frequency: "daily" as const, hour: 9, minute: 0 });

describe("schedule service", () => {
  it("runs a month of daily reports once each, keeping a weekly copy dormant until enabled", async () => {
    let now = at(2026, 11, 1, 8);
    const { ctx: c, provider, asked } = await setup(Array.from({ length: 33 }, () => textReply("ok")), {}, () => now);
    c.schedule.save(task());
    const weekly = c.schedule.save({
      ...task(), id: "weekly", name: "Weekly report", prompt: "write the weekly report",
      frequency: "weekly", weekday: 5, enabled: false, permissionMode: "read-only",
    });
    for (let day = 1; day <= 30; day++) {
      if (day === 8) c.schedule.save({ ...weekly, enabled: true });
      now = at(2026, 11, day, 9);
      c.schedule.tick();
      c.schedule.tick();
      await expect.poll(() => c.schedule.isRunning("t1") || c.schedule.isRunning("weekly"), { interval: 5 }).toBe(false);
      expect(c.schedule.runs("t1")).toHaveLength(day);
      if (day <= 7) expect(c.schedule.runs("weekly")).toHaveLength(0);
    }
    expect(c.schedule.runs("weekly").map(run => new Date(run.startedAt).getDate()).sort((a, b) => a - b))
      .toEqual([13, 20, 27]);
    expect(c.schedule.runs().every(run => run.trigger === "scheduled" && run.status === "success")).toBe(true);
    expect(provider.requests).toHaveLength(33);
    expect(asked).toEqual([]);
  });

  it("keeps a quarter of daily and Friday reports distinct across pauses and host restarts", async () => {
    dir = mkdtempSync(join(tmpdir(), "pid-schedule-quarter-"));
    let now = at(2026, 1, 1, 8);
    const start = () => setup(Array.from({ length: 97 }, () => textReply("ok")), {}, () => now);
    let host = await start();
    const hosts = [host];
    const daily = host.ctx.schedule.save({ ...task(), enabled: false });
    expect(daily.nextRunAt).toBeUndefined();
    host.ctx.schedule.save({ ...task(), id: "weekly", name: "Weekly report", frequency: "weekly", weekday: 5 });
    const dailyTimes: number[] = [];
    const weeklyTimes: number[] = [];
    for (let day = 1; day <= 90; day++) {
      const schedule = host.ctx.schedule;
      now = at(2026, 1, day, 8);
      if (day === 1 || day === 39 || day === 45) {
        const saved = schedule.save({ ...task(), enabled: day !== 39 });
        expect(saved.nextRunAt).toBe(day === 39 ? undefined : at(2026, 1, day, 9));
      }
      schedule.tick();
      expect(schedule.isRunning("t1") || schedule.isRunning("weekly")).toBe(false);
      now = at(2026, 1, day, 9);
      if (day < 39 || day >= 45) dailyTimes.push(now);
      if (new Date(now).getDay() === 5) weeklyTimes.push(now);
      schedule.tick();
      schedule.tick();
      await expect.poll(() => schedule.isRunning("t1") || schedule.isRunning("weekly"), { interval: 5 }).toBe(false);
      // Restart on two Fridays, first while paused and then with both reports active.
      if (day === 44 || day === 65) {
        const tasks = schedule.list();
        const history = schedule.runs(undefined, 100);
        await host.ctx.fiber.dispose();
        host = await start();
        hosts.push(host);
        expect(host.ctx.schedule.list()).toEqual(tasks);
        expect(host.ctx.schedule.runs(undefined, 100)).toEqual(history);
      }
      host.ctx.schedule.tick();
      expect(host.ctx.schedule.isRunning("t1") || host.ctx.schedule.isRunning("weekly")).toBe(false);
    }
    const { schedule } = host.ctx;
    expect(schedule.runs("t1", 100).map(run => run.startedAt)).toEqual(dailyTimes.reverse());
    expect(schedule.runs("weekly").map(run => run.startedAt)).toEqual(weeklyTimes.reverse());
    const history = schedule.runs(undefined, 100);
    expect(history).toHaveLength(97);
    expect(history.every(run => run.trigger === "scheduled" && run.status === "success")).toBe(true);
    expect(schedule.runs()).toEqual(history.slice(0, 50));
    expect(hosts.flatMap(item => item.provider.requests)).toHaveLength(97);
    expect(hosts.flatMap(item => item.asked)).toEqual([]);
  }, 20_000);

  it("runs a task as an unattended session and records the run", async () => {
    dir = mkdtempSync(join(tmpdir(), "pid-schedule-"));
    const { ctx: c, asked } = await setup([toolReply([{ id: "c1", name: "ask", args: {} }]), textReply("Report done.")]);
    const saved = c.schedule.save(task());
    expect(saved.nextRunAt).toBe(at(2026, 10, 29, 9, 0));

    const run = await c.schedule.run("t1", "manual");
    expect(run).toMatchObject({ taskId: "t1", status: "success", output: "Report done.", trigger: "manual" });
    expect(asked).toEqual([]);
    const session = await c.sessions.get(run.sessionId ?? "");
    expect(session?.events.find((event) => event.type === "tool-result")?.data).toMatchObject({ content: [{ type: "text", text: "no answer" }] });
    expect(session?.summary().title).toBe("Report（定时）");
    expect(c.schedule.list()[0]).toMatchObject({ lastStatus: "success", lastMessage: "Report done." });
    expect(c.schedule.runs("t1").map((item) => item.status)).toEqual(["success"]);
    expect(JSON.parse(readFileSync(join(dir, "schedules.json"), "utf8"))[0].id).toBe("t1");
  });

  it("rejects enabled once tasks without a valid future time and leaves an existing task intact", async () => {
    const now = at(2026, 10, 28, 8);
    const { ctx: c } = await setup([], {}, () => now);
    const draft = { ...task(), frequency: "once" as const };
    for (const runAt of [undefined, Number.NaN, now, now - 60_000, Number.MAX_VALUE]) {
      expect(() => c.schedule.save({ ...draft, runAt })).toThrow("未来");
    }
    expect(c.schedule.list()).toHaveLength(0);
    const saved = c.schedule.save({ ...draft, runAt: now + 60_000 });
    expect(() => c.schedule.save({ ...saved, runAt: now - 1 })).toThrow("未来");
    expect(c.schedule.list()[0]?.nextRunAt).toBe(now + 60_000);
  });

  it("fires due tasks on tick and moves their next run", async () => {
    dir = mkdtempSync(join(tmpdir(), "pid-schedule-"));
    let now = at(2026, 10, 28, 8, 0);
    const { ctx: c } = await setup([textReply("ok")], {}, () => now);
    c.schedule.save(task());
    now = at(2026, 10, 28, 9, 0);
    c.schedule.tick();
    expect(c.schedule.isRunning("t1")).toBe(true);
    await expect.poll(() => c.schedule.list()[0]?.lastStatus).toBe("success");
    expect(c.schedule.list()[0]?.nextRunAt).toBe(at(2026, 10, 29, 9, 0));
  });

  it("fires interval tasks with bot scope and auto-disables once tasks after scheduled firing", async () => {
    dir = mkdtempSync(join(tmpdir(), "pid-schedule-"));
    let now = at(2026, 10, 28, 10, 0);
    const { ctx: c } = await setup([textReply("interval ok"), textReply("once ok")], {}, () => now);

    const emittedTasks: Array<ScheduledTask | undefined> = [];
    const emittedRuns: ScheduledRun[] = [];
    c.on("schedule/task", (_id, t) => emittedTasks.push(t));
    c.on("schedule/run", (r) => emittedRuns.push(r));

    const savedInterval = c.schedule.save({
      id: "int-1",
      name: "Bot Interval",
      prompt: "check mail",
      cwd: dir,
      frequency: "interval",
      intervalMinutes: 15,
      scope: "bot",
      hour: 0,
      minute: 0,
      weekday: 1,
    });
    expect(savedInterval.nextRunAt).toBe(now + 15 * 60_000);

    const onceTarget = now + 20 * 60_000;
    const savedOnce = c.schedule.save({
      id: "once-1",
      name: "One-shot Review",
      prompt: "summarize meeting",
      cwd: dir,
      frequency: "once",
      runAt: onceTarget,
      scope: "bot",
      hour: 10,
      minute: 20,
      weekday: 3,
    });
    expect(savedOnce.nextRunAt).toBe(onceTarget);

    // Advance 15m -> interval fires
    now += 15 * 60_000;
    c.schedule.tick();
    await expect.poll(() => c.schedule.list().find((t) => t.id === "int-1")?.lastStatus).toBe("success");
    expect(c.schedule.list().find((t) => t.id === "int-1")?.nextRunAt).toBe(now + 15 * 60_000);
    expect(emittedRuns.some((r) => r.taskId === "int-1" && r.scope === "bot" && Boolean(r.sessionId))).toBe(true);

    // Advance +5m -> once fires and auto-disables
    now = onceTarget;
    c.schedule.tick();
    await expect.poll(() => c.schedule.list().find((t) => t.id === "once-1")?.lastStatus).toBe("success");
    const afterOnce = c.schedule.list().find((t) => t.id === "once-1");
    expect(afterOnce?.enabled).toBe(false);
    expect(afterOnce?.nextRunAt).toBeUndefined();
    const persistedOnce = (JSON.parse(readFileSync(join(dir, "schedules.json"), "utf8")) as ScheduledTask[]).find(
      (t) => t.id === "once-1",
    );
    expect(persistedOnce?.enabled).toBe(false);
    expect(persistedOnce?.nextRunAt).toBeUndefined();
    expect(emittedTasks.at(-1)).toMatchObject({ id: "once-1", enabled: false });

    // Further tick never re-fires the completed once task
    now += 60 * 60_000;
    c.schedule.tick();
    expect(c.schedule.isRunning("once-1")).toBe(false);
  });

  it("reports errors, cancellation and refuses overlapping runs", async () => {
    dir = mkdtempSync(join(tmpdir(), "pid-schedule-"));
    const { ctx: c } = await setup([[{ type: "finish", reason: "error", error: { kind: "auth", message: "bad key", retryable: false } }]]);
    c.schedule.save(task());
    expect(await c.schedule.run("t1", "manual")).toMatchObject({ status: "error", output: "bad key" });

    c.schedule.save({ ...task(), id: "t2", cwd: join(dir, "missing") });
    expect(await c.schedule.run("t2", "manual")).toMatchObject({ status: "error", output: expect.stringContaining("does not exist") });
    await expect(c.schedule.run("nope", "manual")).rejects.toThrow("not found");
  });

  it("marks runs interrupted by a restart", async () => {
    dir = mkdtempSync(join(tmpdir(), "pid-schedule-"));
    writeFileSync(join(dir, "schedules.json"), JSON.stringify([{ ...task(), permissionMode: "ask", weekday: 1, enabled: true, lastStatus: "running", lastMessage: "" }]));
    writeFileSync(join(dir, "schedule-runs.jsonl"), `${JSON.stringify({ id: "r1", taskId: "t1", taskName: "Report", trigger: "scheduled", status: "running", startedAt: 1, output: "" })}\n`);
    const { ctx: c } = await setup([]);
    expect(c.schedule.list()[0]).toMatchObject({ lastStatus: "interrupted", nextRunAt: at(2026, 10, 29, 9, 0) });
    expect(c.schedule.runs()[0]).toMatchObject({ id: "r1", status: "interrupted" });
  });
});
