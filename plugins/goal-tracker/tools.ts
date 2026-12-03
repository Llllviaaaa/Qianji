import type { Context } from "@deepseek-ai/cordis";
import { textOutput } from "@qianji/tools";
import type { GoalEngine } from "./engine.ts";
import {
  buildBlockedGoalRecord,
  buildResumedGoalRecord,
  checkCas,
  isAutomatedGoalRoundTurn,
  normalizeActionArg,
  serializeGoalView,
  sessionKeyOf,
  type GoalAction,
  type GoalPhase,
} from "./model.ts";

export function registerGoalTools(ctx: Context, engine: GoalEngine): void {
  ctx.effect(
    () =>
      ctx.tools.register<{
        objective: string;
        max_goal_rounds?: number;
        token_budget?: number;
        notes?: string;
      }>({
        name: "create_goal",
        description: "为当前会话设定长程任务目标，由调度器持续多轮推进直至经验证达成。",
        parameters: {
          type: "object",
          properties: {
            objective: { type: "string", description: "清晰、可验证的最终完成目标" },
            max_goal_rounds: { type: "number", description: "可选：最大自动推进轮次（1–1000，默认 256）" },
            token_budget: { type: "number", description: "可选：会话 Token 预算上限（如 120000）" },
            notes: { type: "string", description: "可选：约束条件或补充备注" },
          },
          required: ["objective"],
        },
        async execute(args, env) {
          const objective = typeof args.objective === "string" ? args.objective.trim() : "";
          if (objective === "") {
            return textOutput("create_goal 失败：objective 不能为空。", true);
          }
          const session = await engine.resolveSession(env.sessionId);
          const existing = await engine.readGoal(env.sessionId);
          if (existing !== null && existing.phase === "active" && isAutomatedGoalRoundTurn(session)) {
            return textOutput(
              "create_goal 拒绝：当前处于自动推进轮次中且已有活跃目标，禁止重置 roundsStarted 或替换目标。请使用 update_goal 更新当前目标。",
              true,
            );
          }
          const key = session?.id ?? sessionKeyOf(env.sessionId);
          const draft = engine.buildNewRecord(key, objective, {
            roundsStarted: 1,
            maxGoalRounds: args.max_goal_rounds,
            tokenBudget: args.token_budget,
            notes: args.notes,
          });
          const created = await engine.writeGoal(env.sessionId, draft, { explicitSession: session, arm: true });
          return textOutput(`已建立会话目标：\n${serializeGoalView(engine.toView(created.sessionId, created))}`);
        },
      }),
    "goal-tracker: create_goal",
  );

  ctx.effect(
    () =>
      ctx.tools.register({
        name: "get_goal",
        description: "读取当前会话长程目标的 id、revision、phase、armed 状态与轮次进度。",
        readOnly: true,
        parameters: { type: "object", properties: {} },
        async execute(_args, env) {
          const record = await engine.readGoal(env.sessionId);
          if (record === null) {
            return textOutput("当前会话尚未设定长程目标。");
          }
          return textOutput(serializeGoalView(engine.toView(record.sessionId, record)));
        },
      }),
    "goal-tracker: get_goal",
  );

  ctx.effect(
    () =>
      ctx.tools.register<{
        action?: GoalAction;
        goal_id?: string;
        revision?: number;
        objective?: string;
        max_goal_rounds?: number;
        blocked_reason?: string;
        notes?: string;
        status?: GoalPhase;
      }>({
        name: "update_goal",
        description:
          "按 DSH 状态机更新当前长程目标（支持 action: complete | blocked | pause | resume | edit | progress 及 goal_id/revision CAS 校验）。",
        parameters: {
          type: "object",
          properties: {
            action: {
              type: "string",
              enum: ["complete", "blocked", "pause", "resume", "edit", "progress"],
              description: "状态流转动作",
            },
            goal_id: { type: "string", description: "可选：用于 CAS 校验的 goal id" },
            revision: { type: "number", description: "可选：用于 CAS 校验的 revision 版本号" },
            objective: { type: "string", description: '仅在 action="edit" 时用于修改目标描述' },
            max_goal_rounds: { type: "number", description: '仅非自动轮次且 action="edit" 时可调整最大轮次' },
            blocked_reason: { type: "string", description: '当 action="blocked" 时必填：具体阻塞原因' },
            notes: { type: "string", description: "可选：阶段进展摘要或验收结论" },
            status: {
              type: "string",
              enum: ["active", "paused", "blocked", "complete"],
              description: "兼容别名（建议优先使用 action）",
            },
          },
        },
        async execute(args, env) {
          const session = await engine.resolveSession(env.sessionId);
          const existing = await engine.readGoal(env.sessionId);
          if (existing === null) {
            return textOutput("当前会话尚无活动目标，请先调用 create_goal。", true);
          }

          const conflict = checkCas(existing, args.goal_id, args.revision);
          if (conflict !== undefined) {
            return textOutput(`update_goal ${conflict}，请先调用 get_goal 获取最新状态。`, true);
          }

          const action = normalizeActionArg(args.action, args.status, existing.phase);
          if (action === undefined) {
            return textOutput(
              "无效的 action/status，仅支持 complete、blocked、pause、resume、edit 或 progress。",
              true,
            );
          }

          const key = session?.id ?? existing.sessionId;
          const notesArg = typeof args.notes === "string" && args.notes.trim() !== "" ? args.notes.trim() : undefined;

          if (action === "complete") {
            const res = await engine.completeSessionGoal(env.sessionId, undefined, notesArg);
            if (res.error !== undefined || res.goal === null) {
              return textOutput(res.error ?? "标记完成失败。", true);
            }
            return textOutput(`已更新目标状态：\n${serializeGoalView(engine.toView(res.goal.sessionId, res.goal))}`);
          }

          if (action === "pause") {
            const res = await engine.pauseSessionGoal(env.sessionId, undefined, notesArg);
            if (res.error !== undefined || res.goal === null) {
              return textOutput(res.error ?? "暂停目标失败。", true);
            }
            return textOutput(`已暂停目标：\n${serializeGoalView(engine.toView(res.goal.sessionId, res.goal))}`);
          }

          if (action === "resume") {
            const saved = await engine.writeGoal(
              env.sessionId,
              buildResumedGoalRecord(existing, Date.now(), notesArg),
              { explicitSession: session, arm: true },
            );
            return textOutput(`已恢复目标：\n${serializeGoalView(engine.toView(saved.sessionId, saved))}`);
          }

          if (action === "edit") {
            if (args.max_goal_rounds !== undefined && isAutomatedGoalRoundTurn(session)) {
              return textOutput(
                "update_goal 拒绝：自动推进轮次中禁止提高或篡改 max_goal_rounds 轮次上限。",
                true,
              );
            }
            const nextObjective =
              typeof args.objective === "string" && args.objective.trim() !== ""
                ? args.objective.trim()
                : existing.objective;
            const res = await engine.editSessionGoal(env.sessionId, nextObjective, undefined, {
              ...(args.max_goal_rounds === undefined ? {} : { maxGoalRounds: args.max_goal_rounds }),
              ...(notesArg === undefined ? {} : { notes: notesArg }),
            });
            if (res.error !== undefined || res.goal === null) {
              return textOutput(res.error ?? "修订目标失败。", true);
            }
            return textOutput(`已修订目标：\n${serializeGoalView(engine.toView(res.goal.sessionId, res.goal))}`);
          }

          if (action === "blocked") {
            const reason =
              (typeof args.blocked_reason === "string" ? args.blocked_reason.trim() : "") || (notesArg ?? "");
            if (reason === "") {
              return textOutput('update_goal(action="blocked") 必须提供非空的 blocked_reason 或 notes。', true);
            }
            const threshold = engine.getBlockedThreshold();
            const armedNow = engine.isArmed(key, existing);
            const currentRound = existing.roundsStarted;
            const sameRound = existing.lastBlockedRound === currentRound;

            if (armedNow) {
              if (sameRound && existing.consecutiveBlockCount < threshold) {
                return textOutput(
                  `当前第 ${currentRound} 轮已记录受阻信号（${existing.consecutiveBlockCount}/${threshold}）：${reason}。请继续尝试排查或换用其他方法验证，若连续 ${threshold} 轮均无法解决再进入 blocked 态。`,
                );
              }
              const nextCount = sameRound ? existing.consecutiveBlockCount : existing.consecutiveBlockCount + 1;
              if (nextCount < threshold) {
                const kept = await engine.writeGoal(
                  env.sessionId,
                  {
                    ...existing,
                    revision: existing.revision + 1,
                    updatedAt: Date.now(),
                    notes: reason,
                    consecutiveBlockCount: nextCount,
                    lastBlockedRound: currentRound,
                  },
                  { explicitSession: session, arm: true },
                );
                return textOutput(
                  `已记录连续受阻信号（${nextCount}/${threshold} 轮，Revision ${kept.revision}）：${reason}。请继续排查或尝试替代方案，达到 ${threshold} 轮阈值后方可转入 blocked 态。`,
                );
              }

              const blockedRecord = await engine.writeGoal(
                env.sessionId,
                buildBlockedGoalRecord(existing, "model-blocked", reason, Date.now(), {
                  consecutiveBlockCount: nextCount,
                  lastBlockedRound: currentRound,
                }),
                { explicitSession: session, arm: false },
              );
              return textOutput(
                `目标已进入受阻态：\n${serializeGoalView(engine.toView(blockedRecord.sessionId, blockedRecord))}`,
              );
            }

            const blockedRecord = await engine.writeGoal(
              env.sessionId,
              buildBlockedGoalRecord(existing, "model-blocked", reason, Date.now(), {
                consecutiveBlockCount: existing.consecutiveBlockCount + (sameRound ? 0 : 1),
                lastBlockedRound: currentRound,
              }),
              { explicitSession: session, arm: false },
            );
            return textOutput(
              `目标已进入受阻态：\n${serializeGoalView(engine.toView(blockedRecord.sessionId, blockedRecord))}`,
            );
          }

          // action === "progress"
          const { lastBlockedRound: _dropRound, ...rest } = existing;
          const keepArmed = engine.isArmed(key, existing);
          const progressed = await engine.writeGoal(
            env.sessionId,
            {
              ...rest,
              revision: existing.revision + 1,
              updatedAt: Date.now(),
              consecutiveBlockCount: 0,
              ...(notesArg === undefined ? {} : { notes: notesArg }),
            },
            { explicitSession: session, arm: keepArmed },
          );
          return textOutput(
            `已更新目标进展：\n${serializeGoalView(engine.toView(progressed.sessionId, progressed))}`,
          );
        },
      }),
    "goal-tracker: update_goal",
  );
}
