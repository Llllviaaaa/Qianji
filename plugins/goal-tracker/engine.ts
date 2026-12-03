import type { Context } from "@deepseek-ai/cordis";
import "@qianji/agent";
import "@qianji/rpc";
import type { Session } from "@qianji/session";
import {
  GOAL_NAMESPACE,
  PENDING_GOAL_TTL_MS,
  buildBlockedGoalRecord,
  buildCompletedGoalRecord,
  buildEditedGoalRecord,
  buildGoalRoundXml,
  buildPausedGoalRecord,
  buildResumedGoalRecord,
  checkCas,
  normalizeBlockedThreshold,
  normalizeMaxGoalRounds,
  normalizeRoundDelayMs,
  reconstructSessionGoal,
  sessionKeyOf,
  type GoalClearedPayload,
  type GoalPersistedPayload,
  type GoalRecord,
  type GoalTrackerConfig,
  type GoalView,
} from "./model.ts";

export interface GoalMutationResult {
  goal: GoalRecord | null;
  error?: string;
}

export interface GoalCasArgs {
  goalId?: unknown;
  revision?: unknown;
}

export interface GoalEngine {
  getDefaultMaxRounds(): number;
  getBlockedThreshold(): number;
  getRoundDelayMs(): number;
  isDisposed(): boolean;
  isRoundDriverEnabled(): boolean;
  isArmed(sessionId: string, record: GoalRecord): boolean;
  toView(sessionId: string, record: GoalRecord): GoalView;
  broadcastChange(sessionId: string, record: GoalRecord | null): void;
  armSession(sessionId: string, goalId: string): void;
  disarmSession(sessionId: string): void;
  resolveSession(sessionId?: string): Promise<Session | undefined>;
  buildNewRecord(
    sessionKey: string,
    objective: string,
    options?: {
      roundsStarted?: number;
      maxGoalRounds?: number;
      tokenBudget?: number;
      notes?: string;
    },
  ): GoalRecord;
  readGoal(sessionId?: string): Promise<GoalRecord | null>;
  writeGoal(
    sessionId: string | undefined,
    record: GoalRecord,
    options?: { explicitSession?: Session; justCompleted?: boolean; arm?: boolean },
  ): Promise<GoalRecord>;
  clearGoal(sessionId?: string, explicitSession?: Session): Promise<boolean>;
  scheduleGoalRound(sessionId: string, goalId: string, revision: number, delayMs: number): void;
  pauseSessionGoal(sessionId: string | undefined, cas?: GoalCasArgs, notes?: string): Promise<GoalMutationResult>;
  resumeSessionGoal(sessionId: string | undefined, cas?: GoalCasArgs, notes?: string): Promise<GoalMutationResult>;
  editSessionGoal(
    sessionId: string | undefined,
    objective: string,
    cas?: GoalCasArgs,
    options?: { maxGoalRounds?: number; notes?: string },
  ): Promise<GoalMutationResult>;
  completeSessionGoal(sessionId: string | undefined, cas?: GoalCasArgs, notes?: string): Promise<GoalMutationResult>;
  setPendingUnattachedGoal(record: GoalRecord): void;
  tryAttachPendingGoal(session: Session, slashObjective?: string): boolean;
  promoteSlashGoal(session: Session, objective: string): void;
}

export function createGoalEngine(ctx: Context, rawConfig: GoalTrackerConfig): GoalEngine {
  const fallbackGoals = new Map<string, GoalRecord>();
  const armedSessions = new Map<string, string>();
  const drivingSessions = new Set<string>();
  const pendingTimers = new Map<string, { timer: ReturnType<typeof setTimeout>; release: () => void }>();
  let pendingUnattachedGoal: GoalRecord | undefined;
  let sequence = 0;
  let disposed = false;

  const getDefaultMaxRounds = (): number => normalizeMaxGoalRounds(rawConfig.defaultMaxGoalRounds);
  const getBlockedThreshold = (): number => normalizeBlockedThreshold(rawConfig.blockedAfterConsecutiveRounds);
  const getRoundDelayMs = (): number => normalizeRoundDelayMs(rawConfig.roundDelayMs);

  const isArmed = (sessionId: string, record: GoalRecord): boolean =>
    record.phase === "active" && armedSessions.get(sessionId) === record.id;

  const toView = (sessionId: string, record: GoalRecord): GoalView => ({
    ...record,
    armed: isArmed(sessionId, record),
  });

  const broadcastChange = (sessionId: string, record: GoalRecord | null): void => {
    try {
      ctx.rpc.broadcast("goalTracker/changed", {
        sessionId,
        goal: record === null ? null : toView(sessionId, record),
      });
    } catch {
      // Ignore broadcast errors during teardown.
    }
  };

  const cancelScheduledRound = (sessionId: string): void => {
    const entry = pendingTimers.get(sessionId);
    if (entry === undefined) return;
    clearTimeout(entry.timer);
    pendingTimers.delete(sessionId);
    entry.release();
  };

  const disarmSession = (sessionId: string): void => {
    cancelScheduledRound(sessionId);
    armedSessions.delete(sessionId);
  };

  ctx.effect(() => () => {
    disposed = true;
    for (const sessionId of [...pendingTimers.keys()]) {
      cancelScheduledRound(sessionId);
    }
    armedSessions.clear();
  }, "goal-tracker: dispose timers");

  const resolveSession = async (sessionId?: string): Promise<Session | undefined> => {
    const trimmed = sessionId?.trim();
    if (trimmed === undefined || trimmed === "" || trimmed === "default") return undefined;
    return await ctx.sessions.get(trimmed);
  };

  const buildNewRecord = (
    sessionKey: string,
    objective: string,
    options?: {
      roundsStarted?: number;
      maxGoalRounds?: number;
      tokenBudget?: number;
      notes?: string;
    },
  ): GoalRecord => {
    const now = Date.now();
    sequence += 1;
    return {
      id: `goal_${now}_${sequence}`,
      sessionId: sessionKey,
      revision: 1,
      objective,
      phase: "active",
      status: "active",
      roundsStarted: options?.roundsStarted ?? 1,
      maxGoalRounds: normalizeMaxGoalRounds(options?.maxGoalRounds, getDefaultMaxRounds()),
      createdAt: now,
      updatedAt: now,
      accumulatedMs: 0,
      activeSince: now,
      consecutiveBlockCount: 0,
      ...(typeof options?.tokenBudget === "number" && Number.isFinite(options.tokenBudget) && options.tokenBudget > 0
        ? { tokenBudget: Math.round(options.tokenBudget) }
        : {}),
      ...(typeof options?.notes === "string" && options.notes.trim() !== ""
        ? { notes: options.notes.trim() }
        : {}),
    };
  };

  const readGoal = async (sessionId?: string): Promise<GoalRecord | null> => {
    const session = await resolveSession(sessionId);
    if (session !== undefined) {
      const persisted = reconstructSessionGoal(session, getDefaultMaxRounds());
      if (persisted !== null) return persisted;
      return fallbackGoals.get(session.id) ?? null;
    }
    return fallbackGoals.get(sessionKeyOf(sessionId)) ?? null;
  };

  const writeGoal = async (
    sessionId: string | undefined,
    record: GoalRecord,
    options?: { explicitSession?: Session; justCompleted?: boolean; arm?: boolean },
  ): Promise<GoalRecord> => {
    const session = options?.explicitSession ?? (await resolveSession(sessionId));
    const key = session !== undefined ? session.id : sessionKeyOf(sessionId);
    const normalized: GoalRecord = { ...record, sessionId: key, status: record.phase };
    if (options?.arm === true && normalized.phase === "active") {
      armedSessions.set(key, normalized.id);
    } else if (options?.arm === false || normalized.phase !== "active") {
      disarmSession(key);
    }

    if (session !== undefined) {
      const payload: GoalPersistedPayload = {
        ...normalized,
        ...(options?.justCompleted === true ? { justCompleted: true } : {}),
      };
      session.append("custom", { ns: GOAL_NAMESPACE, data: payload });
      fallbackGoals.delete(session.id);
      if (pendingUnattachedGoal?.id === normalized.id) {
        pendingUnattachedGoal = undefined;
      }
      broadcastChange(session.id, normalized);
      return normalized;
    }

    fallbackGoals.set(key, normalized);
    broadcastChange(key, normalized);
    return normalized;
  };

  const clearGoal = async (sessionId?: string, explicitSession?: Session): Promise<boolean> => {
    const session = explicitSession ?? (await resolveSession(sessionId));
    const key = session !== undefined ? session.id : sessionKeyOf(sessionId);
    disarmSession(key);
    if (session !== undefined) {
      let cleared = false;
      if (reconstructSessionGoal(session, getDefaultMaxRounds()) !== null) {
        const payload: GoalClearedPayload = { cleared: true, updatedAt: Date.now() };
        session.append("custom", { ns: GOAL_NAMESPACE, data: payload });
        cleared = true;
      }
      if (fallbackGoals.delete(session.id)) cleared = true;
      if (cleared) broadcastChange(session.id, null);
      return cleared;
    }
    if (key === "default") pendingUnattachedGoal = undefined;
    const removed = fallbackGoals.delete(key);
    if (removed) broadcastChange(key, null);
    return removed;
  };

  const driveNextGoalRound = async (
    sessionId: string,
    expectedGoalId: string,
    expectedRevision: number,
  ): Promise<boolean> => {
    if (disposed || drivingSessions.has(sessionId) || rawConfig.enableRoundDriver === false) return false;
    drivingSessions.add(sessionId);
    try {
      const session = await ctx.sessions.get(sessionId);
      if (session === undefined || disposed) return false;
      const agentStatus = ctx.agents.status(sessionId);
      if (agentStatus.running || agentStatus.queue.steer > 0 || agentStatus.queue.followUp > 0) return false;

      const hasRunningChild = ctx.sessions
        .openSessions()
        .some((child) => child.header.parent?.sessionId === sessionId && ctx.agents.status(child.id).running);
      if (hasRunningChild) return false;
      if (session.state().model === undefined) return false;

      const current = reconstructSessionGoal(session, getDefaultMaxRounds());
      if (
        current === null
        || current.id !== expectedGoalId
        || current.revision !== expectedRevision
        || current.phase !== "active"
        || !isArmed(sessionId, current)
      ) {
        return false;
      }

      const now = Date.now();
      if (current.tokenBudget !== undefined) {
        const usage = session.summary().usage;
        const used = usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
        if (used >= current.tokenBudget) {
          const message = `已达到 Token 预算上限（${used.toLocaleString()} / ${current.tokenBudget.toLocaleString()} tok）`;
          await writeGoal(
            sessionId,
            buildBlockedGoalRecord(current, "token-budget", message, now),
            { explicitSession: session, arm: false },
          );
          return false;
        }
      }

      if (current.roundsStarted >= current.maxGoalRounds) {
        const message = `已达到最大自动推进轮次上限（${current.roundsStarted}/${current.maxGoalRounds} 轮）`;
        await writeGoal(
          sessionId,
          buildBlockedGoalRecord(current, "round-limit", message, now),
          { explicitSession: session, arm: false },
        );
        return false;
      }

      const reserved = await writeGoal(
        sessionId,
        {
          ...current,
          roundsStarted: current.roundsStarted + 1,
          revision: current.revision + 1,
          updatedAt: now,
          activeSince: current.activeSince ?? now,
        },
        { explicitSession: session, arm: true },
      );

      ctx.agents.prompt(session, [{ type: "text", text: buildGoalRoundXml(reserved), meta: true }]);
      return true;
    } finally {
      drivingSessions.delete(sessionId);
    }
  };

  const scheduleGoalRound = (sessionId: string, goalId: string, revision: number, delayMs: number): void => {
    if (disposed || rawConfig.enableRoundDriver === false) return;
    cancelScheduledRound(sessionId);
    const release = ctx.sessions.hold(sessionId);
    const timer = setTimeout(() => {
      pendingTimers.delete(sessionId);
      void driveNextGoalRound(sessionId, goalId, revision).finally(release);
    }, delayMs);
    pendingTimers.set(sessionId, { timer, release });
  };

  const pauseSessionGoal = async (
    sessionId: string | undefined,
    cas?: GoalCasArgs,
    notes?: string,
  ): Promise<GoalMutationResult> => {
    const existing = await readGoal(sessionId);
    if (existing === null) return { goal: null };
    const conflict = checkCas(existing, cas?.goalId, cas?.revision);
    if (conflict !== undefined) return { goal: existing, error: conflict };
    if (existing.phase === "complete") return { goal: existing, error: "当前目标已完成，无法暂停。" };

    const saved = await writeGoal(
      sessionId,
      buildPausedGoalRecord(existing, Date.now(), notes),
      { arm: false },
    );
    return { goal: saved };
  };

  const resumeSessionGoal = async (
    sessionId: string | undefined,
    cas?: GoalCasArgs,
    notes?: string,
  ): Promise<GoalMutationResult> => {
    const session = await resolveSession(sessionId);
    const existing = await readGoal(sessionId);
    if (existing === null) return { goal: null };
    const conflict = checkCas(existing, cas?.goalId, cas?.revision);
    if (conflict !== undefined) return { goal: existing, error: conflict };
    if (existing.phase === "complete") return { goal: existing, error: "当前目标已完成，请使用 /goal <新目标> 重新开启。" };
    if (existing.roundsStarted >= existing.maxGoalRounds) {
      return {
        goal: existing,
        error: `目标已达最大轮次上限（${existing.roundsStarted}/${existing.maxGoalRounds}），请使用 /goal <新目标> 或 /goal clear。`,
      };
    }

    const saved = await writeGoal(
      sessionId,
      buildResumedGoalRecord(existing, Date.now(), notes),
      { explicitSession: session, arm: true },
    );

    if (
      session !== undefined
      && rawConfig.enableRoundDriver !== false
      && !ctx.agents.status(session.id).running
      && session.state().model !== undefined
    ) {
      void driveNextGoalRound(session.id, saved.id, saved.revision);
    }

    return { goal: saved };
  };

  const editSessionGoal = async (
    sessionId: string | undefined,
    objective: string,
    cas?: GoalCasArgs,
    options?: { maxGoalRounds?: number; notes?: string },
  ): Promise<GoalMutationResult> => {
    const trimmed = objective.trim();
    if (trimmed === "") return { goal: null, error: "目标描述不能为空。" };
    const existing = await readGoal(sessionId);
    if (existing === null) return { goal: null };
    const conflict = checkCas(existing, cas?.goalId, cas?.revision);
    if (conflict !== undefined) return { goal: existing, error: conflict };

    const key = sessionKeyOf(existing.sessionId);
    const keepArmed = isArmed(key, existing);
    const saved = await writeGoal(
      sessionId,
      buildEditedGoalRecord(existing, trimmed, Date.now(), options),
      { arm: keepArmed },
    );
    return { goal: saved };
  };

  const completeSessionGoal = async (
    sessionId: string | undefined,
    cas?: GoalCasArgs,
    notes?: string,
  ): Promise<GoalMutationResult> => {
    const existing = await readGoal(sessionId);
    if (existing === null) return { goal: null };
    const conflict = checkCas(existing, cas?.goalId, cas?.revision);
    if (conflict !== undefined) return { goal: existing, error: conflict };

    const saved = await writeGoal(
      sessionId,
      buildCompletedGoalRecord(existing, Date.now(), notes),
      { justCompleted: true, arm: false },
    );
    return { goal: saved };
  };

  return {
    getDefaultMaxRounds,
    getBlockedThreshold,
    getRoundDelayMs,
    isDisposed: () => disposed,
    isRoundDriverEnabled: () => rawConfig.enableRoundDriver !== false,
    isArmed,
    toView,
    broadcastChange,
    armSession: (sessionId, goalId) => {
      armedSessions.set(sessionId, goalId);
    },
    disarmSession,
    resolveSession,
    buildNewRecord,
    readGoal,
    writeGoal,
    clearGoal,
    scheduleGoalRound,
    pauseSessionGoal,
    resumeSessionGoal,
    editSessionGoal,
    completeSessionGoal,
    setPendingUnattachedGoal: (record) => {
      pendingUnattachedGoal = record;
    },
    tryAttachPendingGoal: (session, slashObjective) => {
      if (
        pendingUnattachedGoal === undefined
        || Date.now() - pendingUnattachedGoal.createdAt > PENDING_GOAL_TTL_MS
        || (reconstructSessionGoal(session, getDefaultMaxRounds()) !== null
          && (slashObjective === undefined || pendingUnattachedGoal.objective !== slashObjective))
      ) {
        return false;
      }
      const attached: GoalRecord = {
        ...pendingUnattachedGoal,
        sessionId: session.id,
        maxGoalRounds: getDefaultMaxRounds(),
      };
      pendingUnattachedGoal = undefined;
      fallbackGoals.delete("default");
      armedSessions.set(session.id, attached.id);
      session.append("custom", { ns: GOAL_NAMESPACE, data: attached });
      broadcastChange(session.id, attached);
      return true;
    },
    promoteSlashGoal: (session, objective) => {
      const promoted = buildNewRecord(session.id, objective, { roundsStarted: 1 });
      fallbackGoals.delete("default");
      armedSessions.set(session.id, promoted.id);
      session.append("custom", { ns: GOAL_NAMESPACE, data: promoted });
      broadcastChange(session.id, promoted);
    },
  };
}
