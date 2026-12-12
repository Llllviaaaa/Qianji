import type { Context } from "@deepseek-ai/cordis";
import "@qianji/agent";
import "@qianji/commands";
import "@qianji/llm";
import { isRecord } from "@qianji/protocol";
import "@qianji/rpc";
import { currentBranch } from "@qianji/session";
import { createGoalEngine } from "./engine.ts";
import {
  DEFAULT_BLOCKED_AFTER_ROUNDS,
  DEFAULT_MAX_GOAL_ROUNDS,
  GOAL_DRIFT_EVENT_THRESHOLD,
  GOAL_NAMESPACE,
  buildBlockedGoalRecord,
  buildGoalRoundXml,
  buildPausedGoalRecord,
  checkCas,
  extractSlashGoalObjective,
  findPendingGoalDriftReminder,
  formatGoalDriftReminder,
  formatGoalStatusMarkdown,
  normalizeBlockedThreshold,
  normalizeMaxGoalRounds,
  reconstructSessionGoal,
  sessionKeyOf,
  type GoalAction,
  type GoalBlockReason,
  type GoalPhase,
  type GoalRecord,
  type GoalSnapshot,
  type GoalStatus,
  type GoalTrackerConfig,
  type GoalView,
} from "./model.ts";
import { registerGoalTools } from "./tools.ts";

export const name = "goal-tracker";
export const inject = ["tools", "commands", "rpc", "agents", "sessions"];

export {
  DEFAULT_BLOCKED_AFTER_ROUNDS,
  DEFAULT_MAX_GOAL_ROUNDS,
  GOAL_DRIFT_EVENT_THRESHOLD,
  GOAL_NAMESPACE,
  buildGoalRoundXml,
  formatGoalDriftReminder,
  normalizeBlockedThreshold,
  normalizeMaxGoalRounds,
  reconstructSessionGoal,
};

export type {
  GoalAction,
  GoalBlockReason,
  GoalPhase,
  GoalRecord,
  GoalSnapshot,
  GoalStatus,
  GoalTrackerConfig,
  GoalView,
};

export function apply(ctx: Context, rawConfig: GoalTrackerConfig = {}): void {
  const engine = createGoalEngine(ctx, rawConfig);
  registerGoalTools(ctx, engine);

  ctx.effect(
    () =>
      ctx.commands.register({
        name: "goal",
        argsHint: "[objective | edit <text> | pause | resume | clear]",
        description: "设定、编辑、暂停、恢复或清除当前会话的长程任务目标（纯控制面不入聊天流）",
        source: "plugin",
        async execute(rawArgs, env) {
          const trimmed = rawArgs.trim();
          const lower = trimmed.toLowerCase();

          if (trimmed === "" || lower === "status") {
            const existing = await engine.readGoal(env.sessionId);
            if (existing === null) {
              return {
                output:
                  "当前会话暂无长程目标。用法：`/goal <目标描述>` 启动目标，`/goal edit <新描述>` 修改，`/goal pause` 暂停，`/goal resume` 恢复，`/goal clear` 清除。",
              };
            }
            return { output: formatGoalStatusMarkdown(engine.toView(existing.sessionId, existing)) };
          }

          if (lower === "pause") {
            const res = await engine.pauseSessionGoal(env.sessionId);
            if (res.goal === null) return { output: "当前会话暂无进行中的目标。" };
            if (res.error !== undefined) return { output: res.error, isError: true };
            return {
              output: `已暂停长程目标（第 ${res.goal.roundsStarted}/${res.goal.maxGoalRounds} 轮）：**${res.goal.objective}**`,
            };
          }

          if (lower === "resume") {
            const res = await engine.resumeSessionGoal(env.sessionId);
            if (res.goal === null) return { output: "当前会话暂无可恢复的目标。" };
            if (res.error !== undefined) return { output: res.error, isError: true };
            return {
              output: `已恢复长程目标并继续推进（第 ${res.goal.roundsStarted}/${res.goal.maxGoalRounds} 轮）：**${res.goal.objective}**`,
            };
          }

          const editMatch = /^edit(?:\s+([\s\S]*))?$/i.exec(trimmed);
          if (editMatch !== null) {
            const nextText = (editMatch[1] ?? "").trim();
            if (nextText === "") {
              return { output: "用法：`/goal edit <新的目标描述>`", isError: true };
            }
            const res = await engine.editSessionGoal(env.sessionId, nextText);
            if (res.goal === null) {
              return { output: "当前会话暂无可编辑的目标，请先使用 `/goal <目标描述>`。", isError: true };
            }
            if (res.error !== undefined) return { output: res.error, isError: true };
            return { output: `已更新目标描述：**${res.goal.objective}**` };
          }

          if (lower === "clear" || lower === "reset") {
            await engine.clearGoal(env.sessionId);
            return { output: "已清除当前会话的长程目标追踪。" };
          }

          if (lower === "done" || lower === "complete") {
            const res = await engine.completeSessionGoal(env.sessionId);
            if (res.goal === null) return { output: "当前会话没有正在追踪的目标。" };
            if (res.error !== undefined) return { output: res.error, isError: true };
            return { output: `已将目标标记为已完成：**${res.goal.objective}**` };
          }

          const session = await engine.resolveSession(env.sessionId);
          const isRunning = session !== undefined && ctx.agents.status(session.id).running;
          const draft = engine.buildNewRecord(session?.id ?? sessionKeyOf(env.sessionId), trimmed, {
            roundsStarted: isRunning ? 0 : 1,
          });
          const created = await engine.writeGoal(env.sessionId, draft, { explicitSession: session, arm: true });
          if (session === undefined && (env.sessionId === undefined || env.sessionId.trim() === "")) {
            engine.setPendingUnattachedGoal(created);
          }
          if (isRunning) {
            return {
              output: `已设定长程目标（当前轮次完成后自动开启第 1/${created.maxGoalRounds} 轮）：**${created.objective}**`,
            };
          }
          return { prompt: buildGoalRoundXml(created) };
        },
      }),
    "goal-tracker: /goal command",
  );

  ctx.effect(
    () =>
      ctx.rpc.method("goalTracker.get", async (rawParams): Promise<GoalSnapshot> => {
        const p = isRecord(rawParams) ? rawParams : {};
        const sid = typeof p.sessionId === "string" ? p.sessionId : undefined;
        const record = await engine.readGoal(sid);
        return { goal: record === null ? null : engine.toView(record.sessionId, record) };
      }),
    "goal-tracker: goalTracker.get",
  );

  ctx.effect(
    () =>
      ctx.rpc.method("goalTracker.pause", async (rawParams): Promise<GoalSnapshot> => {
        const p = isRecord(rawParams) ? rawParams : {};
        const sid = typeof p.sessionId === "string" ? p.sessionId : undefined;
        const res = await engine.pauseSessionGoal(sid, { goalId: p.goalId, revision: p.revision });
        if (res.error !== undefined) throw new Error(res.error);
        return { goal: res.goal === null ? null : engine.toView(res.goal.sessionId, res.goal) };
      }),
    "goal-tracker: goalTracker.pause",
  );

  ctx.effect(
    () =>
      ctx.rpc.method("goalTracker.resume", async (rawParams): Promise<GoalSnapshot> => {
        const p = isRecord(rawParams) ? rawParams : {};
        const sid = typeof p.sessionId === "string" ? p.sessionId : undefined;
        const res = await engine.resumeSessionGoal(sid, { goalId: p.goalId, revision: p.revision });
        if (res.error !== undefined) throw new Error(res.error);
        return { goal: res.goal === null ? null : engine.toView(res.goal.sessionId, res.goal) };
      }),
    "goal-tracker: goalTracker.resume",
  );

  ctx.effect(
    () =>
      ctx.rpc.method("goalTracker.edit", async (rawParams): Promise<GoalSnapshot> => {
        const p = isRecord(rawParams) ? rawParams : {};
        const sid = typeof p.sessionId === "string" ? p.sessionId : undefined;
        const objective = typeof p.objective === "string" ? p.objective : "";
        const res = await engine.editSessionGoal(sid, objective, { goalId: p.goalId, revision: p.revision });
        if (res.error !== undefined) throw new Error(res.error);
        return { goal: res.goal === null ? null : engine.toView(res.goal.sessionId, res.goal) };
      }),
    "goal-tracker: goalTracker.edit",
  );

  ctx.effect(
    () =>
      ctx.rpc.method("goalTracker.complete", async (rawParams): Promise<GoalSnapshot> => {
        const p = isRecord(rawParams) ? rawParams : {};
        const sid = typeof p.sessionId === "string" ? p.sessionId : undefined;
        const res = await engine.completeSessionGoal(sid, { goalId: p.goalId, revision: p.revision });
        if (res.error !== undefined) throw new Error(res.error);
        return { goal: res.goal === null ? null : engine.toView(res.goal.sessionId, res.goal) };
      }),
    "goal-tracker: goalTracker.complete",
  );

  ctx.effect(
    () =>
      ctx.rpc.method("goalTracker.clear", async (rawParams): Promise<{ cleared: boolean }> => {
        const p = isRecord(rawParams) ? rawParams : {};
        const sid = typeof p.sessionId === "string" ? p.sessionId : undefined;
        if (p.goalId !== undefined || p.revision !== undefined) {
          const existing = await engine.readGoal(sid);
          if (existing === null) return { cleared: false };
          const conflict = checkCas(existing, p.goalId, p.revision);
          if (conflict !== undefined) throw new Error(conflict);
        }
        return { cleared: await engine.clearGoal(sid) };
      }),
    "goal-tracker: goalTracker.clear",
  );

  ctx.effect(
    () =>
      ctx.on("session/event", (session, event) => {
        if (event.type !== "rewind") return;
        engine.disarmSession(session.id);
        engine.broadcastChange(session.id, reconstructSessionGoal(session, engine.getDefaultMaxRounds()));
      }),
    "goal-tracker: rewind disarm",
  );

  ctx.on("agent/read-only-block", (session) => {
    const goal = reconstructSessionGoal(session, engine.getDefaultMaxRounds());
    return goal?.phase === "active" && engine.isArmed(session.id, goal)
      ? "该会话的目标仍在自动推进。请先暂停目标，再只读接续。" : undefined;
  });
  ctx.effect(
    () =>
      ctx.on("agent/before-start", (session) => {
        if (!Array.isArray(session.events) || typeof session.append !== "function") return;
        const branch = currentBranch(session.events);
        let lastUserIdx = -1;
        let lastGoalIdx = -1;
        for (let i = branch.length - 1; i >= 0; i -= 1) {
          const ev = branch[i];
          if (lastUserIdx < 0 && ev?.type === "user") lastUserIdx = i;
          if (lastGoalIdx < 0 && ev?.type === "custom" && ev.data.ns === GOAL_NAMESPACE) lastGoalIdx = i;
          if (lastUserIdx >= 0 && lastGoalIdx >= 0) break;
        }

        const latestUser = lastUserIdx >= 0 ? branch[lastUserIdx] : undefined;
        const slashObjective =
          latestUser?.type === "user" ? extractSlashGoalObjective(latestUser) : undefined;

        if (engine.tryAttachPendingGoal(session, slashObjective)) {
          return;
        }

        if (slashObjective === undefined) return;
        const existing = reconstructSessionGoal(session, engine.getDefaultMaxRounds());
        if (lastGoalIdx > lastUserIdx) {
          if (existing !== null && existing.phase === "active") {
            engine.armSession(session.id, existing.id);
          }
          return;
        }

        const hasTurnBetweenGoalAndUser =
          lastGoalIdx >= 0
          && branch
            .slice(lastGoalIdx + 1, lastUserIdx)
            .some((ev) => ev.type === "user" || ev.type === "assistant");
        if (
          existing !== null
          && existing.phase === "active"
          && existing.objective === slashObjective
          && !hasTurnBetweenGoalAndUser
        ) {
          engine.armSession(session.id, existing.id);
          return;
        }

        engine.promoteSlashGoal(session, slashObjective);
      }),
    "goal-tracker: agent/before-start",
  );

  ctx.effect(
    () =>
      ctx.on("llm/request", (request, next) => {
        if (request.sessionId !== undefined && request.sessionId.trim() !== "") {
          const session = ctx.sessions.peek(request.sessionId);
          if (session !== undefined) {
            const reminder = findPendingGoalDriftReminder(session, engine.getDefaultMaxRounds());
            if (reminder !== undefined) {
              for (let i = request.messages.length - 1; i >= 0; i -= 1) {
                const msg = request.messages[i];
                if (msg !== undefined && (msg.role === "user" || msg.role === "tool-result")) {
                  request.messages[i] = {
                    ...msg,
                    content: [...msg.content, { type: "text", text: `\n\n${reminder}` }],
                  };
                  break;
                }
              }
            }
          }
        }
        return next();
      }),
    "goal-tracker: llm/request drift reminder",
  );

  ctx.effect(
    () =>
      ctx.on("agent/settled", async (session, outcome) => {
        if (engine.isDisposed()) return;
        if (session.header?.side === true || session.header?.parent !== undefined) return;
        if (!Array.isArray(session.events) || typeof session.append !== "function") return;

        const existing = reconstructSessionGoal(session, engine.getDefaultMaxRounds());
        if (existing === null) return;

        if (outcome === "aborted") {
          engine.disarmSession(session.id);
          if (existing.phase === "active") {
            await engine.writeGoal(
              session.id,
              buildPausedGoalRecord(existing, Date.now()),
              { explicitSession: session, arm: false },
            );
          }
          return;
        }

        if (outcome === "error") {
          engine.disarmSession(session.id);
          if (existing.phase === "active") {
            const message = "上一轮模型或工具执行异常中断，已暂停自动推进等待排查。";
            await engine.writeGoal(
              session.id,
              buildBlockedGoalRecord(existing, "error", message, Date.now()),
              { explicitSession: session, arm: false },
            );
          }
          return;
        }

        if (outcome !== "done" && outcome !== "max-turns") return;
        if (!engine.isRoundDriverEnabled()) return;
        if (existing.phase !== "active" || !engine.isArmed(session.id, existing)) return;

        engine.scheduleGoalRound(session.id, existing.id, existing.revision, engine.getRoundDelayMs());
      }),
    "goal-tracker: agent/settled round driver",
  );
}

export default {
  name,
  inject,
  apply,
};
