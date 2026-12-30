import { randomUUID } from "node:crypto";
import type { Context } from "@deepseek-ai/cordis";
import { ErrorCode, errorMessage, isRecord, reviewFilePath } from "@qianji/protocol";
import { RpcError, asObject, reqSession } from "@qianji/rpc";
import { latestCustom, type Session } from "@qianji/session";
import "@qianji/agent";
import { textOutput, type ToolOutput } from "@qianji/tools";
import { busy, scopes, type Review, type Scope, type State } from "./shared.ts";
import { collectIssues, evaluateIssues, inspectPatch, toolText, type Snapshot } from "./evidence.ts";
import { reviewTasks } from "./tasks.ts";

export const name = "deep-review";
export const inject = ["rpc", "sessions", "agents", "tools"];
const DIFF = "code_review_diff";
const expired = "改动或审查记录已变化，请重新预览。";
const invalid = (message: string) => new RpcError(ErrorCode.InvalidParams, message);

interface Run {
  scope: Scope;
  report: Review;
  frozen: ToolOutput;
  abort: AbortController;
  call?: string;
  stale?: boolean;
  children: Map<string, Review["children"][number]>;
  releases: (() => void)[];
}

function inputScope(params: Record<string, unknown>): Scope {
  const { mode, filePath } = params;
  if (typeof mode !== "string" || !Object.hasOwn(scopes, mode)) throw invalid("请选择有效的审查范围。");
  const scope: Scope = { mode: mode as Scope["mode"] };
  if (filePath !== undefined && filePath !== "") {
    if (typeof filePath !== "string" || !filePath.trim()) throw invalid("请填写仓库相对路径或留空。");
    try { scope.filePath = reviewFilePath(filePath); } catch (error) { throw invalid(errorMessage(error)); }
  }
  return scope;
}

export function apply(ctx: Context) {
  const jobs = new Map<string, Run>();
  const errors = new Map<string, string>();
  const lifetime = new AbortController();
  ctx.effect(() => () => {
    lifetime.abort();
    for (const job of jobs.values()) job.abort.abort();
  }, "deep-review: stop all");
  ctx.on("session/deleted", id => {
    jobs.get(id)?.abort.abort();
    errors.delete(id);
  });

  const last = (session: Session) => latestCustom<Review>(session.events, name);
  const owned = (session: Session) => {
    const parent = session.header.parent;
    if (!parent) return;
    const job = jobs.get(parent.sessionId);
    if (job?.call && job.call === parent.callId) return job;
  };
  ctx.on("session/created", session => {
    const job = owned(session);
    if (!job) return;
    const child = { id: session.id, label: "读取差异", reads: 0, turns: 0 };
    job.children.set(session.id, child);
    job.report.children.push(child);
    job.releases.push(ctx.tools.restrict(session.id, [DIFF], { readOnly: true }));
  });
  ctx.on("agent/turn-start", session => {
    const job = owned(session);
    const child = job?.children.get(session.id);
    if (child && (child.turns >= 5 || job?.abort.signal.aborted)) throw new Error("审查已取消或达到五轮上限。");
  }, true);
  ctx.on("session/event", (session, event) => {
    const child = owned(session)?.children.get(session.id);
    if (child && event.type === "assistant") child.turns++;
  });
  // The policy and pre-execute hooks still run. Never let a post-confirmation
  // change enter the model context before the final version check.
  ctx.on("tools/execute", async (call, env, next) => {
    const session = ctx.sessions.peek(env.sessionId);
    const job = session && owned(session);
    if (!job) return next();
    const { mode, filePath, ...extra } = call.args;
    if (env.signal.aborted || job.abort.signal.aborted || call.name !== DIFF ||
        mode !== job.scope.mode || filePath !== job.scope.filePath || Object.keys(extra).length) {
      return textOutput("本次审查只允许按指定的精确参数读取差异。", true);
    }
    return structuredClone(job.frozen);
  }, true);
  ctx.on("tools/result", (call, env, output) => {
    if (call.name !== DIFF || output.isError) return;
    const session = ctx.sessions.peek(env.sessionId);
    const job = session && owned(session);
    const child = job?.children.get(env.sessionId);
    if (!job || !child) return;
    try {
      if (inspectPatch(output, job.scope).preview.key === job.report.preview.key) child.reads++;
      else job.stale = true;
    } catch { job.stale = true; }
  });

  function state(session: Session): State {
    const live = jobs.get(session.id);
    const report = live?.report ?? structuredClone(last(session));
    if (!live && report && busy(report)) report.status = "interrupted";
    const failure = errors.get(session.id);
    if (failure) return { last: report, problem: failure };
    if (!ctx.tools.get(DIFF)?.readOnly) {
      return { last: report, problem: "请先在设置中启用「代码审查」。", missingFeature: "code-review" };
    }
    if (!ctx.tools.get("delegate_task")) {
      return { last: report, problem: "请先在设置中启用「子智能体」。", missingFeature: "subagents" };
    }
    const problem = !ctx.get("permissions") ? "请先恢复工具权限策略。" :
      !session.state().model ? "请在会话中选择模型。" : undefined;
    return { last: report, problem };
  }
  async function snapshot(session: Session, scope: Scope, signal: AbortSignal) {
    if (!ctx.tools.get(DIFF)?.readOnly) throw invalid("请先在设置中启用「代码审查」。");
    const output = await ctx.tools.execute({ id: randomUUID(), name: DIFF, args: { ...scope } },
      { sessionId: session.id, cwd: session.header.cwd, signal });
    try { return { ...inspectPatch(output, scope), output }; } catch (error) { throw invalid(errorMessage(error)); }
  }

  async function delegate(session: Session, job: Run, diff: Snapshot) {
    const { report, scope, abort } = job;
    const args = reviewTasks(scope, report);
    job.call = randomUUID();
    if (abort.signal.aborted || lifetime.signal.aborted) return;
    const result = await ctx.tools.execute({ id: job.call, name: "delegate_task", args },
      { sessionId: session.id, cwd: session.header.cwd, signal: abort.signal });
    const data = result.details;
    if (!isRecord(data) || !Array.isArray(data.results)) {
      throw new Error(toolText(result).slice(0, 350) || "未取得子会话结果。");
    }
    const used = new Set<string>();
    for (const [i, { label }] of args.tasks.entries()) {
      const row: unknown = data.results[i];
      const id = isRecord(row) && typeof row.sessionId === "string" ? row.sessionId : "";
      const child = job.children.get(id);
      if (child) child.label = label;
      if (!isRecord(row) || !row.ok || !isRecord(row.structured) || !Array.isArray(row.structured.items) ||
          !child?.reads || used.has(id) || row.label !== label) {
        report.warnings.push(label + "没有返回有效结果，或未读取同一份差异。");
        continue;
      }
      used.add(id);
      if (report.status === "verifying") evaluateIssues(report, row.structured.items);
      else collectIssues(report, diff.changes, label, row.structured.items);
    }
    job.children.clear();
    job.call = undefined;
  }

  function save(session: Session, item: Review) {
    session.append("custom", { ns: name, data: structuredClone(item) });
    return session.flush();
  }
  async function drive(session: Session, job: Run, diff: Snapshot) {
    const release = ctx.sessions.hold(session.id);
    const { report, abort, scope } = job;
    try {
      await save(session, report);
      await delegate(session, job, diff);
      if (!job.stale && !abort.signal.aborted && report.issues.length) {
        report.status = "verifying";
        await delegate(session, job, diff);
      }
      if (!abort.signal.aborted && !job.stale) {
        job.stale = (await snapshot(session, scope, abort.signal)).preview.key !== report.preview.key;
      }
      report.status = report.warnings.length || diff.preview.skipped ? "partial" : "done";
      if (!report.children.some(child => child.reads)) report.status = "failed";
    } catch (error) {
      report.warnings.push(errorMessage(error).slice(0, 500));
      report.status = "failed";
    } finally {
      try {
        for (const dispose of job.releases) dispose();
        if (job.stale) report.status = "stale";
        if (abort.signal.aborted) report.status = "cancelled";
        if (report.status !== "done" && report.status !== "partial") {
          for (const issue of report.issues) issue.verdict = "unknown";
        }
        if (!lifetime.signal.aborted && last(session)?.id === report.id && await ctx.sessions.get(session.id) === session) {
          await save(session, report);
        }
      } finally {
        jobs.delete(session.id);
        release();
      }
    }
  }
  function route(action: "get" | "preview" | "start" | "cancel") {
    return async (raw: unknown) => {
      const params = asObject(raw);
      const session = await reqSession(params, ctx.sessions);
      if (lifetime.signal.aborted || session.header.parent || session.header.side || session.summary().archived) {
        throw invalid("请在可用的主会话中审查。");
      }
      const current = state(session);
      if (action === "get") return current;
      if (action === "cancel") {
        const job = jobs.get(session.id);
        if (!job || params.id !== job.report.id) throw invalid(expired);
        job.abort.abort();
        return { stopped: true };
      }
      if (current.problem) throw invalid(current.problem);
      const scope = inputScope(params);
      const diff = await snapshot(session, scope, lifetime.signal);
      if (action === "preview") return diff.preview;
      if (await ctx.sessions.get(session.id) !== session || params.key !== diff.preview.key ||
          (last(session)?.id ?? null) !== params.previous || lifetime.signal.aborted) throw invalid(expired);
      if (jobs.has(session.id) || ctx.agents.status(session.id).running) throw invalid("会话正在运行，请稍后再试。");
      if (!diff.preview.lines) throw invalid("没有可核对的文本变动行。");
      const report: Review = {
        id: randomUUID(), preview: diff.preview, at: Date.now(), status: "reviewing", issues: [], warnings: [], children: [],
      };
      const frozen = { content: diff.output.content.slice(0, 1), details: diff.output.details };
      const job: Run = { report, scope, frozen, abort: new AbortController(), children: new Map(), releases: [] };
      jobs.set(session.id, job);
      void drive(session, job, diff).catch(error => errors.set(session.id, errorMessage(error)));
      return { id: report.id };
    };
  }
  ctx.effect(() => ctx.rpc.method("deepReview.get", route("get")), "deep-review: get");
  ctx.effect(() => ctx.rpc.method("deepReview.preview", route("preview")), "deep-review: preview");
  ctx.effect(() => ctx.rpc.method("deepReview.start", route("start")), "deep-review: start");
  ctx.effect(() => ctx.rpc.method("deepReview.cancel", route("cancel")), "deep-review: cancel");
}
export default { name, inject, apply };
