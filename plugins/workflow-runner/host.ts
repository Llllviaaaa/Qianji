import { randomUUID } from "node:crypto";
import type { Context } from "@deepseek-ai/cordis";
import { ErrorCode, errorMessage } from "@qianji/protocol";
import { RpcError, asObject, reqSession } from "@qianji/rpc";
import { latestCustom, type Session } from "@qianji/session";
import "@qianji/agent";
import "@qianji/tools";
import { delegateArgs, assess } from "./delegate.ts";
import { costOf, nextStage, flowPath, MAX_ATTEMPTS, MAX_TURNS, paths, type Attempt, type Flow, type Listing } from "./shared.ts";
import { LaunchBook } from "./launch.ts";
import { ProjectTemplates } from "./templates.ts";

export const name = "workflow-runner";
export const inject = ["rpc", "sessions", "agents", "tools", "hostInfo"];
const STALE = "流程已改变，请刷新后重试。";

function current(session: Session): Flow | undefined {
  const value = latestCustom<Flow>(session.events, name);
  if (!value) return;
  if (!Array.isArray(value.attempts) || typeof value.revision !== "string") throw new RpcError(ErrorCode.InvalidParams, "工作流记录损坏");
  if (!Object.hasOwn(paths, flowPath(value)) || value.reviewOnly !== (flowPath(value) !== "change")) {
    throw new RpcError(ErrorCode.InvalidParams, "工作流记录中的步骤无效。");
  }
  return structuredClone(value);
}

interface Job {
  flow: Flow;
  attempt: Attempt;
  controller: AbortController;
  release?: () => void;
  problem?: string;
}

function budgetProblem(flow: Flow) {
  if (flow.budget === null) return;
  const spent = costOf(flow);
  if (spent === null) return "无法确定已用费用，请核对后新建流程。";
  if (spent >= flow.budget) return "估算费用已达到预算，已停止后续调用。";
}

export function apply(ctx: Context) {
  const launches = new LaunchBook(ctx.hostInfo.dataDir);
  const jobs = new Map<string, Job>();
  const errors = new Map<string, string>();
  let stopped = false;
  ctx.effect(() => () => {
    stopped = true;
    for (const job of jobs.values()) job.controller.abort();
  }, "workflow-runner: stop child tasks");
  ctx.on("session/deleted", (id) => {
    launches.forget(id);
    jobs.get(id)?.controller.abort();
    errors.delete(id);
  });

  function forChild(session: Session) {
    const parent = session.header.parent;
    if (!parent) return;
    const job = jobs.get(parent.sessionId);
    if (job && job.attempt.callId === parent.callId) return job;
  }

  ctx.on("session/created", (session) => {
    const job = forChild(session);
    if (!job) return;
    job.attempt.child = session.id;
    const tools = ["read", "ls", "grep", "find", "code_symbol"].filter((tool) => ctx.tools.get(tool)?.readOnly === true);
    if (job.attempt.stage === "change") tools.push("edit", "write");
    job.release = ctx.tools.restrict(session.id, tools, { readOnly: job.attempt.stage !== "change" });
  });

  ctx.on("tools/pre-execute", (call, env) => {
    if (call.name === "edit" || call.name === "write") {
      const session = ctx.sessions.peek(env.sessionId);
      if (session && forChild(session)) env.skipWorkspaceDiagnostics = true;
    }
    return undefined;
  }, true);

  ctx.on("agent/turn-start", (session) => {
    const job = forChild(session);
    if (!job) return;
    const model = session.state().model;
    job.problem = budgetProblem(job.flow);
    if (job.attempt.turns >= MAX_TURNS) job.problem = "本步已达 12 轮上限";
    if (job.flow.budget !== null && (!model || !ctx.get("pricing")?.resolvePricing(model.provider, model.model))) {
      job.problem = "未找到当前子任务模型的价格，无法按预算运行。";
    }
    if (job.problem) throw new Error(job.problem);
  }, true);

  ctx.on("session/event", (session, event) => {
    const job = forChild(session);
    if (!job) return;
    const item = job.attempt;
    if (event.type === "tool-result" && !event.data.isError) {
      if (item.tools.length < 100) item.tools.push(event.data.name);
    }
    if (event.type !== "assistant") return;
    item.turns++;
    const { model, usage } = event.data;
    const pricing = ctx.get("pricing");
    if (item.cost !== null && pricing?.resolvePricing(model.provider, model.model)) {
      item.cost += pricing.estimateCallCost(model.provider, model.model, usage);
    } else {
      item.cost = null;
    }
  });

  function listing(session: Session): Listing {
    const live = jobs.get(session.id);
    const flow = live?.flow ?? current(session);
    const last = flow?.attempts.at(-1);
    if (!live && last?.status === "running") {
      last.status = "interrupted";
      last.note = "上次执行已中断，结果未知。重试前请核对文件和费用。";
      last.cost = null;
    }
    const failure = errors.get(session.id);
    if (failure) return { flow, problem: failure };
    if (!ctx.tools.get("delegate_task")) {
      return { flow, problem: "请先在设置中启用「子智能体」。", missingFeature: "subagents" };
    }
    const problem = !ctx.get("permissions") ? "请先恢复工具权限策略。" :
      !session.state().model ? "请在原会话中选择模型。" : undefined;
    return { flow, problem };
  }

  function persist(session: Session, flow: Flow) {
    session.append("custom", { ns: name, data: structuredClone(flow) });
    return session.flush();
  }

  async function drive(session: Session, job: Job) {
    const { flow, attempt, controller } = job;
    const release = ctx.sessions.hold(session.id);
    try {
      // Claim before delegating. A crash after this point leaves an explicit, non-replaying interruption.
      await persist(session, flow);
      if (controller.signal.aborted || stopped || current(session)?.revision !== flow.revision) throw new RpcError(ErrorCode.InvalidParams, STALE);
      const output = await ctx.tools.execute({
        id: attempt.callId, name: "delegate_task", args: delegateArgs(flow, attempt.stage),
      }, { sessionId: session.id, cwd: session.header.cwd, signal: controller.signal });
      assess(output, attempt);
    } catch (error) {
      attempt.status = "failed";
      attempt.note = errorMessage(error).slice(0, 2000);
    } finally {
      job.release?.();
      try {
        if (controller.signal.aborted) {
          attempt.status = "cancelled";
          attempt.note = "已停止，请检查已经完成的操作。";
        } else if (job.problem) {
          attempt.status = "failed";
          attempt.note = job.problem;
        }
        if (!stopped && current(session)?.revision === flow.revision && await ctx.sessions.get(session.id) === session) {
          flow.revision = randomUUID();
          await persist(session, flow);
        }
      } finally {
        release();
        jobs.delete(session.id);
      }
    }
  }

  function route(action: "get" | "preview" | "run" | "cancel" | "templates" | "saveTemplate" | "deleteTemplate") {
    return async (raw: unknown) => {
      const params = asObject(raw);
      const session = await reqSession(params, ctx.sessions);
      if (stopped || session.header.parent || session.header.side || session.summary().archived) {
        throw new RpcError(ErrorCode.InvalidParams, "请在可用的主会话中启动工作流。");
      }
      if (action === "templates" || action === "saveTemplate" || action === "deleteTemplate") {
        const templates = new ProjectTemplates(ctx.hostInfo.dataDir, session.header.cwd);
        if (action === "templates") return templates.rows;
        if (action === "saveTemplate") return templates.save(params);
        return templates.remove(params.source);
      }
      const previous = listing(session);
      if (action === "get") return previous;
      if ((previous.flow?.revision ?? null) !== params.revision) throw new RpcError(ErrorCode.InvalidParams, STALE);
      const active = jobs.get(session.id);
      if (action === "cancel") {
        if (!active) throw new RpcError(ErrorCode.InvalidParams, STALE);
        active.controller.abort();
        return { stopped: true };
      }
      if (active || ctx.agents.status(session.id).running) throw new RpcError(ErrorCode.InvalidParams, "会话正在运行，请稍后再试。");
      if (previous.problem) throw new RpcError(ErrorCode.InvalidParams, previous.problem);
      if (action === "preview") return launches.preview(session, previous.flow?.revision ?? null, params);
      const initial = params.previewKey !== undefined || params.template !== undefined || !previous.flow;
      const flow = initial ? launches.confirm(session, params) : previous.flow;
      if (!flow) throw new RpcError(ErrorCode.InvalidParams, "请先选择模板。");
      const stage = nextStage(flow);
      if (!stage || stage !== params.stage) throw new RpcError(ErrorCode.InvalidParams, STALE);
      if (stage === "change" && params.confirmChange !== true) throw new RpcError(ErrorCode.InvalidParams, "请先确认修改当前工作区。");
      if (flow.attempts.length >= MAX_ATTEMPTS) throw new RpcError(ErrorCode.InvalidParams, "重试次数已用完，请检查记录后新建流程。");
      const problem = budgetProblem(flow);
      if (problem) throw new RpcError(ErrorCode.InvalidParams, problem);
      const attempt: Attempt = {
        stage, callId: randomUUID(), status: "running", turns: 0, cost: 0, tools: [], note: "",
      };
      flow.revision = randomUUID();
      flow.attempts.push(attempt);
      const job = { flow, attempt, controller: new AbortController() };
      jobs.set(session.id, job);
      void drive(session, job).catch((error) => errors.set(session.id, errorMessage(error)));
      return { started: true };
    };
  }
  const handlers = {
    "workflow.get": route("get"),
    "workflow.preview": route("preview"),
    "workflow.run": route("run"),
    "workflow.cancel": route("cancel"),
    "workflow.templates": route("templates"),
    "workflow.saveTemplate": route("saveTemplate"),
    "workflow.deleteTemplate": route("deleteTemplate"),
  };
  for (const [method, handler] of Object.entries(handlers)) {
    ctx.effect(() => ctx.rpc.method(method, handler), method);
  }
}
export default { name, inject, apply };
