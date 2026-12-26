/**
 * Scheduled tasks run by the host (ADR 0011). Each run is an ordinary
 * session in the task's directory: the prompt goes to the agent loop with the
 * task's permission mode, nobody can be asked to confirm anything (the
 * session is unattended, so a call that needs confirmation is denied), and
 * the run stops at its timeout.
 *
 * Tasks live in `<dataDir>/schedules.json`, run history in
 * `<dataDir>/schedule-runs.jsonl`. These are the host's own: the desktop's
 * Rust scheduler keeps its own tasks for the Pi engine until P5, so the two
 * never fire the same task.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { Context, Service } from "@deepseek-ai/cordis";
import type { RunOutcome } from "@qianji/agent";
import { writeFileAtomic, writeJsonAtomic } from "@qianji/kernel";
import {
  errorMessage,
  ErrorCode,
  type ScheduleListResult,
  type ScheduleRunsResult,
  type ScheduleTaskNotification,
  type ScheduledRunInfo,
  type ScheduledTaskInfo,
} from "@qianji/protocol";
import { RpcError, type RpcMethodTable } from "@qianji/rpc";
import { finalAssistantText, type Session } from "@qianji/session";
import "@qianji/ui";
import {
  clampIntervalMinutes,
  nextRunAfter,
  timeoutMinutes,
  truncateOutput,
  validateTask,
  type RunStatus,
  type ScheduledRun,
  type ScheduledTask,
} from "./core.ts";

export * from "./core.ts";

declare module "@deepseek-ai/cordis" {
  interface Context {
    schedule: Schedule;
  }

  interface Events {
    /** A task changed (saved, started, finished) or was deleted (`task` undefined). */
    "schedule/task"(id: string, task: ScheduledTask | undefined): void;
    "schedule/run"(run: ScheduledRun): void;
  }
}

export interface Config {
  /** `<dataDir>/schedules.json`. */
  tasksFile: string;
  /** `<dataDir>/schedule-runs.jsonl`. */
  runsFile: string;
  /** Model for tasks that name none; a function is asked at each run, so the host's default can change. */
  defaultModel?: { provider: string; model: string } | (() => { provider: string; model: string } | undefined);
  /** How often to look for due tasks. Default 30 s. */
  tickMs?: number;
  /** Runs at once. Default 2, as in the Rust scheduler. */
  maxConcurrent?: number;
  /** Clock, for tests. */
  now?: () => number;
}

const RUN_HISTORY_LIMIT = 500;

function readTasks(file: string): ScheduledTask[] {
  if (!existsSync(file)) return [];
  const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
  return Array.isArray(parsed) ? (parsed as ScheduledTask[]) : [];
}

export class Schedule extends Service {
  static inject = ["sessions", "agents", "ui"];
  static provide = "schedule";

  private tasks: ScheduledTask[] = [];
  private readonly running = new Map<string, { cancelled: boolean; sessionId?: string }>();
  private readonly now: () => number;

  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, "schedule");
    this.now = config.now ?? Date.now;
    this.load();
    const timer = setInterval(() => this.tick(), config.tickMs ?? 30_000);
    ctx.effect(() => () => clearInterval(timer), "schedule: timer");
    ctx.effect(() => () => {
      for (const [id, run] of this.running) {
        run.cancelled = true;
        if (run.sessionId !== undefined) void ctx.agents.abort(run.sessionId);
        this.running.delete(id);
      }
    }, "schedule: stop runs");
    this.registerRpcMethods(ctx);
  }

  private registerRpcMethods(ctx: Context): void {
    ctx.inject(["rpc"], (rpcCtx) => {
      rpcCtx.on("schedule/task", (id, task) => {
        const notification: ScheduleTaskNotification = task === undefined ? { id, deleted: true } : { id, task };
        rpcCtx.rpc.broadcast("schedule/task", notification);
      });
      rpcCtx.on("schedule/run", (run) => rpcCtx.rpc.broadcast("schedule/run", run));

      const requireId = (params: unknown): string => {
        const value = (params as { id?: unknown } | undefined)?.id;
        if (typeof value !== "string" || value === "") throw new RpcError(ErrorCode.InvalidParams, "id must be a string");
        return value;
      };
      const invalid = <T>(fn: () => T): T => {
        try {
          return fn();
        } catch (error) {
          throw new RpcError(ErrorCode.InvalidParams, errorMessage(error));
        }
      };

      const methods: RpcMethodTable<[params: unknown]> = {
        "schedule.list": (): ScheduleListResult => ({
          tasks: this.list().map((task) => ({ ...task, running: this.isRunning(task.id) })),
        }),
        "schedule.save": (params): { task: ScheduledTaskInfo } => {
          const task = (params as { task?: unknown } | undefined)?.task;
          if (typeof task !== "object" || task === null) throw new RpcError(ErrorCode.InvalidParams, "schedule.save needs { task }");
          const saved = invalid(() => this.save(task as Partial<ScheduledTask>));
          return { task: { ...saved, running: this.isRunning(saved.id) } };
        },
        "schedule.delete": (params) => {
          if (!this.delete(requireId(params))) throw new RpcError(ErrorCode.InvalidParams, "No such scheduled task");
          return {};
        },
        "schedule.run": async (params): Promise<{ run: ScheduledRunInfo }> => {
          const taskId = requireId(params);
          try {
            return { run: await this.run(taskId, "manual") };
          } catch (error) {
            throw new RpcError(ErrorCode.InvalidParams, errorMessage(error));
          }
        },
        "schedule.cancel": (params) => {
          if (!this.cancel(requireId(params))) throw new RpcError(ErrorCode.InvalidParams, "That task is not running");
          return {};
        },
        "schedule.runs": (params): ScheduleRunsResult => {
          const { taskId, limit } = (params ?? {}) as { taskId?: unknown; limit?: unknown };
          return {
            runs: this.runs(
              typeof taskId === "string" ? taskId : undefined,
              Number.isInteger(limit) ? Math.min(500, Math.max(1, limit as number)) : 50,
            ),
          };
        },
      };

      for (const [method, handler] of Object.entries(methods)) {
        rpcCtx.effect(() => rpcCtx.rpc.method(method, handler), `schedule: ${method}`);
      }
    });
  }

  list(): ScheduledTask[] {
    return this.tasks.map((task) => ({ ...task }));
  }

  /** Create or replace a task; returns it with its next run. */
  save(input: Partial<ScheduledTask>): ScheduledTask {
    const id = typeof input.id === "string" && input.id !== "" ? input.id : randomUUID();
    const previous = this.tasks.find((task) => task.id === id);
    const task = validateTask({ ...input, id }, previous);
    if (task.enabled) {
      const next = nextRunAfter(task, this.now());
      if (next === undefined || !Number.isFinite(new Date(next).getTime())) {
        throw new Error("请选择未来的单次执行日期和时间");
      }
      task.nextRunAt = next;
    } else {
      delete task.nextRunAt;
    }
    this.tasks = previous === undefined ? [...this.tasks, task] : this.tasks.map((item) => (item.id === id ? task : item));
    this.persist();
    this.ctx.emit("schedule/task", id, { ...task });
    return { ...task };
  }

  delete(id: string): boolean {
    const before = this.tasks.length;
    this.tasks = this.tasks.filter((task) => task.id !== id);
    if (this.tasks.length === before) return false;
    this.persist();
    this.cancel(id);
    this.ctx.emit("schedule/task", id, undefined);
    return true;
  }

  /** The latest runs, newest first, optionally of one task. */
  runs(taskId?: string, limit = 50): ScheduledRun[] {
    if (!existsSync(this.config.runsFile)) return [];
    return this.parseRuns(readFileSync(this.config.runsFile, "utf8"), taskId, limit);
  }

  private parseRuns(history: string, taskId: string | undefined, limit: number): ScheduledRun[] {
    const latest = new Map<string, ScheduledRun>();
    for (const line of history.split("\n")) {
      if (line.trim() === "") continue;
      try {
        const run = JSON.parse(line) as ScheduledRun;
        latest.set(run.id, run);
      } catch {
        // A torn last line after a crash.
      }
    }
    return [...latest.values()]
      .filter((run) => taskId === undefined || run.taskId === taskId)
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, limit);
  }

  isRunning(id: string): boolean {
    return this.running.has(id);
  }

  cancel(id: string): boolean {
    const run = this.running.get(id);
    if (run === undefined) return false;
    run.cancelled = true;
    if (run.sessionId !== undefined) void this.ctx.agents.abort(run.sessionId);
    return true;
  }

  /** Start every due task, within the concurrency limit. Called by the timer. */
  tick(): void {
    const available = (this.config.maxConcurrent ?? 2) - this.running.size;
    if (available <= 0) return;
    const now = this.now();
    const due = this.tasks.filter((task) => task.enabled && !this.running.has(task.id) && task.nextRunAt !== undefined && task.nextRunAt <= now);
    for (const task of due.slice(0, available)) void this.run(task.id, "scheduled").catch((error: unknown) => {
      this.ctx.logger("schedule").error("task %s failed to run: %s", task.id, error);
    });
  }

  /** Run a task now and resolve with the finished run. */
  async run(id: string, trigger: ScheduledRun["trigger"]): Promise<ScheduledRun> {
    if (this.running.has(id)) throw new Error("scheduled task is already running");
    if (this.running.size >= (this.config.maxConcurrent ?? 2)) throw new Error("scheduled runner is at its concurrency limit");
    const task = this.tasks.find((item) => item.id === id);
    if (task === undefined) throw new Error("scheduled task not found");
    const handle: { cancelled: boolean; sessionId?: string } = { cancelled: false };
    const startedAt = this.now();
    const run: ScheduledRun = {
      id: randomUUID(),
      taskId: id,
      taskName: task.name,
      cwd: task.cwd,
      ...(task.scope ? { scope: task.scope } : {}),
      ...(task.botId ? { botId: task.botId } : {}),
      trigger,
      status: "running",
      startedAt,
      output: "",
    };
    this.running.set(id, handle);
    try {
      // Claim the slot before any setup that can fail. A failed one-shot must
      // not be retried automatically on every subsequent tick.
      this.markStarted(id, trigger, startedAt);
      const fallback = this.config.defaultModel;
      const resolvedModel = task.model ?? (typeof fallback === "function" ? fallback() : fallback);
      const preCreatedSession = resolvedModel !== undefined && existsSync(task.cwd)
        ? this.ctx.sessions.create({ cwd: task.cwd })
        : undefined;
      if (preCreatedSession !== undefined) {
        handle.sessionId = preCreatedSession.id;
        run.sessionId = preCreatedSession.id;
      }
      this.recordRun(run);
      const { status, output, sessionId } = await this.execute(task, handle, resolvedModel, preCreatedSession);
      run.status = status;
      run.output = truncateOutput(output, 100_000);
      if (sessionId !== undefined) run.sessionId = sessionId;
    } catch (error) {
      run.status = "error";
      run.output = errorMessage(error);
    } finally {
      this.running.delete(id);
    }
    run.finishedAt = this.now();
    run.durationMs = run.finishedAt - startedAt;
    try {
      this.recordRun(run);
    } catch (error) {
      run.status = "error";
      run.output = `无法保存运行记录，请核对执行结果。 ${errorMessage(error)}`;
      throw error;
    } finally {
      this.updateTask(id, (entry) => {
        if (entry.lastRunAt !== startedAt) return;
        entry.lastStatus = run.status;
        entry.lastMessage = truncateOutput(run.output, 2_000);
        // A replacement appointment may have been saved during the run.
        if (entry.frequency === "once" && entry.nextRunAt === undefined) {
          entry.enabled = false;
        }
      });
    }
    return { ...run };
  }

  private markStarted(id: string, trigger: ScheduledRun["trigger"], startedAt: number): void {
    this.updateTask(id, (entry) => {
      entry.lastRunAt = startedAt;
      if (entry.frequency === "once") {
        // A manual run after wake can reach an overdue task before the next
        // tick. Consume that occurrence, just as load() does on restart.
        if (trigger === "scheduled" || (entry.runAt !== undefined && entry.runAt <= startedAt)) {
          delete entry.nextRunAt;
        } else if (entry.enabled && entry.nextRunAt === undefined) {
          const next = nextRunAfter(entry, startedAt);
          if (next !== undefined) entry.nextRunAt = next;
        }
      } else if (trigger === "scheduled") {
        const afterMs = entry.frequency === "interval" ? startedAt : startedAt + 1_000;
        const next = entry.enabled ? nextRunAfter(entry, afterMs) : undefined;
        if (next !== undefined) entry.nextRunAt = next;
        else delete entry.nextRunAt;
      } else if (entry.enabled && entry.nextRunAt === undefined) {
        const next = nextRunAfter(entry, startedAt);
        if (next !== undefined) entry.nextRunAt = next;
      }
      entry.lastStatus = "running";
      entry.lastMessage = "";
    });
  }

  private async execute(
    task: ScheduledTask,
    handle: { cancelled: boolean; sessionId?: string },
    model: { provider: string; model: string } | undefined,
    existingSession?: Session,
  ): Promise<{ status: RunStatus; output: string; sessionId?: string }> {
    if (model === undefined) return { status: "error", output: "No model: set the task's model or defaultModel in providers.json" };
    if (!existsSync(task.cwd)) return { status: "error", output: `The task's directory does not exist: ${task.cwd}` };
    const session = existingSession ?? this.ctx.sessions.create({ cwd: task.cwd });
    handle.sessionId = session.id;
    session.append("model", model);
    session.append("label", { title: `${task.name}（定时）` });
    this.ctx.get("permissions")?.set(session, { permission: task.permissionMode, agentMode: "agent" });
    const unattended = this.ctx.ui.markUnattended(session.id);

    let outcome: RunOutcome | undefined;
    const off = this.ctx.on("agent/settled", async (settled, result) => {
      if (settled === session) outcome = result;
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      void this.ctx.agents.abort(session.id);
    }, timeoutMinutes(task) * 60_000);
    try {
      if (handle.cancelled) return { status: "cancelled", output: "Qianji cancelled this scheduled task.", sessionId: session.id };
      this.ctx.agents.prompt(session, [{ type: "text", text: task.prompt }]);
      await this.ctx.agents.idle(session.id);
    } finally {
      clearTimeout(timer);
      off();
      unattended();
    }
    const reply = session.events.findLast((event) => event.type === "assistant");
    const text = finalAssistantText(session.events);
    const error = reply?.type === "assistant" ? reply.data.error?.message : undefined;
    if (handle.cancelled) return { status: "cancelled", output: "Qianji cancelled this scheduled task.", sessionId: session.id };
    if (timedOut) return { status: "timed-out", output: `Scheduled task exceeded its ${timeoutMinutes(task)} minute timeout.`, sessionId: session.id };
    // "done" only means the loop stopped. A refusal or a final truncated
    // reply can still contain visible prose after all continuations.
    if (outcome === "done") {
      const stop = reply?.type === "assistant" ? reply.data.stop : undefined;
      if (stop === "stop") return { status: "success", output: text, sessionId: session.id };
      const reason = stop === "refusal" ? "模型拒绝回答" : stop === "length" ? "模型回复被截断" : "模型未正常结束";
      const output = [`任务未完成，${reason}。`, error, text].filter(Boolean).join("\n");
      return { status: "error", output, sessionId: session.id };
    }
    return { status: "error", output: error ?? (text || `The run ended: ${outcome ?? "unknown"}`), sessionId: session.id };
  }

  private load(): void {
    try {
      this.tasks = readTasks(this.config.tasksFile);
    } catch (error) {
      this.ctx.logger("schedule").warn("could not read %s: %s", this.config.tasksFile, error);
      this.tasks = [];
    }
    const now = this.now();
    const history = existsSync(this.config.runsFile) ? readFileSync(this.config.runsFile, "utf8") : "";
    // Preserve a complete final line and isolate any torn fragment before
    // appending recovery records, or the next JSON object will be lost too.
    if (history && !history.endsWith("\n")) appendFileSync(this.config.runsFile, "\n");
    const recent = this.parseRuns(history, undefined, RUN_HISTORY_LIMIT);
    for (const task of this.tasks) {
      if (task.frequency === "interval") {
        task.intervalMinutes = clampIntervalMinutes(task.intervalMinutes);
      }
      if (task.lastStatus === "running") {
        // The terminal run record is committed before the task snapshot.
        const matches = recent.filter(run => run.taskId === task.id && run.startedAt === task.lastRunAt);
        const saved = matches.length === 1 ? matches[0] : undefined;
        if (saved && saved.status !== "running" && saved.finishedAt !== undefined && typeof saved.output === "string") {
          task.lastStatus = saved.status;
          task.lastMessage = truncateOutput(saved.output, 2_000);
        } else {
          task.lastStatus = "interrupted";
          task.lastMessage = "Qianji exited before this run completed.";
        }
      }
      if (!task.enabled) {
        delete task.nextRunAt;
      } else if (task.frequency === "once") {
        if (task.runAt === undefined || !Number.isFinite(new Date(task.runAt).getTime()) || (task.lastRunAt !== undefined && task.lastRunAt >= task.runAt)) {
          task.enabled = false;
          delete task.nextRunAt;
        } else if (task.nextRunAt === undefined) {
          const next = nextRunAfter(task, now);
          if (next !== undefined) task.nextRunAt = next;
          else {
            task.enabled = false;
            delete task.nextRunAt;
          }
        }
      } else if (task.nextRunAt === undefined) {
        const next = nextRunAfter(task, now);
        if (next !== undefined) task.nextRunAt = next;
      }
    }
    // Runs that were running when the host stopped.
    for (const run of recent) {
      if (run.status === "running") this.recordRun({ ...run, status: "interrupted", finishedAt: now, output: "Qianji exited before this run completed." });
    }
    // The history is append-only (a run is written when it starts and when it
    // ends); keep it to the latest runs once it has grown well past that.
    if (history.split("\n").length > RUN_HISTORY_LIMIT * 4) {
      const kept = this.runs(undefined, RUN_HISTORY_LIMIT).reverse();
      writeFileAtomic(this.config.runsFile, kept.map((run) => `${JSON.stringify(run)}\n`).join(""));
    }
    if (this.tasks.length > 0) this.persist();
  }

  private persist(): void {
    writeJsonAtomic(this.config.tasksFile, this.tasks);
  }

  private updateTask(id: string, change: (task: ScheduledTask) => void): void {
    const task = this.tasks.find((item) => item.id === id);
    if (task === undefined) return;
    change(task);
    this.persist();
    this.ctx.emit("schedule/task", id, { ...task });
  }

  private recordRun(run: ScheduledRun): void {
    mkdirSync(dirname(this.config.runsFile), { recursive: true });
    appendFileSync(this.config.runsFile, `${JSON.stringify(run)}\n`);
    this.ctx.emit("schedule/run", { ...run });
  }
}
