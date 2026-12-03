import { currentBranch, type Session, type SessionEvent } from "@qianji/session";

export const GOAL_NAMESPACE = "qianji-goal";
export const GOAL_DRIFT_EVENT_THRESHOLD = 10;
export const DEFAULT_MAX_GOAL_ROUNDS = 256;
export const DEFAULT_BLOCKED_AFTER_ROUNDS = 3;
export const DEFAULT_ROUND_DELAY_MS = 25;
export const PENDING_GOAL_TTL_MS = 60_000;

export type GoalPhase = "active" | "paused" | "blocked" | "complete";
export type GoalStatus = GoalPhase;
export type GoalAction = "complete" | "blocked" | "pause" | "resume" | "edit" | "progress";

export interface GoalBlockReason {
  code: string;
  message: string;
}

export interface GoalRecord {
  id: string;
  sessionId: string;
  revision: number;
  objective: string;
  phase: GoalPhase;
  status: GoalPhase;
  roundsStarted: number;
  maxGoalRounds: number;
  createdAt: number;
  updatedAt: number;
  accumulatedMs: number;
  activeSince?: number;
  completedAt?: number;
  tokenBudget?: number;
  notes?: string;
  blockedReason?: GoalBlockReason;
  consecutiveBlockCount: number;
  lastBlockedRound?: number;
}

export interface GoalView extends GoalRecord {
  armed: boolean;
}

export interface GoalTrackerConfig {
  enableRoundDriver?: boolean;
  defaultMaxGoalRounds?: number;
  blockedAfterConsecutiveRounds?: number;
  roundDelayMs?: number;
}

export interface GoalSnapshot {
  goal: GoalView | null;
}

export interface GoalClearedPayload {
  cleared: true;
  updatedAt: number;
}

export interface GoalPersistedPayload extends GoalRecord {
  justCompleted?: boolean;
}

export function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function sessionKeyOf(sessionId?: string): string {
  const trimmed = sessionId?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : "default";
}

function normalizePhase(value: unknown): GoalPhase | undefined {
  if (value === "active" || value === "paused" || value === "blocked" || value === "complete") {
    return value;
  }
  return undefined;
}

export function normalizeMaxGoalRounds(value: unknown, fallback = DEFAULT_MAX_GOAL_ROUNDS): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(1000, Math.floor(value)));
}

export function normalizeBlockedThreshold(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_BLOCKED_AFTER_ROUNDS;
  return Math.max(1, Math.min(10, Math.floor(value)));
}

export function normalizeRoundDelayMs(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_ROUND_DELAY_MS;
  return Math.max(0, Math.min(5_000, Math.floor(value)));
}

function isClearedPayload(raw: unknown): raw is GoalClearedPayload {
  return isObjectRecord(raw) && raw.cleared === true;
}

function parseBlockReason(raw: unknown): GoalBlockReason | undefined {
  if (!isObjectRecord(raw) || typeof raw.message !== "string") return undefined;
  const message = raw.message.trim();
  if (message === "") return undefined;
  const code = typeof raw.code === "string" && raw.code.trim() !== "" ? raw.code.trim() : "blocked";
  return { code, message };
}

export function parseGoalRecord(
  raw: unknown,
  sessionId: string,
  defaultMaxRounds: number,
): GoalRecord | undefined {
  if (!isObjectRecord(raw) || raw.cleared === true) return undefined;
  const phase = normalizePhase(raw.phase) ?? normalizePhase(raw.status);
  const objective = typeof raw.objective === "string" ? raw.objective.trim() : "";
  if (phase === undefined || objective === "") return undefined;

  const id = typeof raw.id === "string" && raw.id.trim() !== "" ? raw.id.trim() : `goal_${Date.now()}`;
  const revision =
    typeof raw.revision === "number" && Number.isInteger(raw.revision) && raw.revision > 0 ? raw.revision : 1;
  const createdAt = typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now();
  const updatedAt = typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) ? raw.updatedAt : createdAt;
  const completedAt =
    typeof raw.completedAt === "number" && Number.isFinite(raw.completedAt) ? raw.completedAt : undefined;
  const roundsStarted =
    typeof raw.roundsStarted === "number" && Number.isFinite(raw.roundsStarted) && raw.roundsStarted >= 0
      ? Math.floor(raw.roundsStarted)
      : typeof raw.remindCount === "number" && Number.isFinite(raw.remindCount) && raw.remindCount >= 0
        ? Math.floor(raw.remindCount)
        : 0;
  const maxGoalRounds =
    typeof raw.maxGoalRounds === "number" && Number.isFinite(raw.maxGoalRounds)
      ? normalizeMaxGoalRounds(raw.maxGoalRounds, defaultMaxRounds)
      : typeof raw.maxReminds === "number" && Number.isFinite(raw.maxReminds) && raw.maxReminds > 0
        ? normalizeMaxGoalRounds(raw.maxReminds, defaultMaxRounds)
        : defaultMaxRounds;
  const accumulatedMs =
    typeof raw.accumulatedMs === "number" && Number.isFinite(raw.accumulatedMs) && raw.accumulatedMs >= 0
      ? Math.floor(raw.accumulatedMs)
      : 0;
  const activeSince =
    typeof raw.activeSince === "number" && Number.isFinite(raw.activeSince) ? raw.activeSince : undefined;
  const tokenBudget =
    typeof raw.tokenBudget === "number" && Number.isFinite(raw.tokenBudget) && raw.tokenBudget > 0
      ? Math.round(raw.tokenBudget)
      : undefined;
  const notes = typeof raw.notes === "string" && raw.notes.trim() !== "" ? raw.notes.trim() : undefined;
  const blockedReason = parseBlockReason(raw.blockedReason);
  const consecutiveBlockCount =
    typeof raw.consecutiveBlockCount === "number"
    && Number.isFinite(raw.consecutiveBlockCount)
    && raw.consecutiveBlockCount >= 0
      ? Math.floor(raw.consecutiveBlockCount)
      : 0;
  const lastBlockedRound =
    typeof raw.lastBlockedRound === "number" && Number.isFinite(raw.lastBlockedRound) && raw.lastBlockedRound >= 0
      ? Math.floor(raw.lastBlockedRound)
      : undefined;

  return {
    id,
    sessionId,
    revision,
    objective,
    phase,
    status: phase,
    roundsStarted,
    maxGoalRounds,
    createdAt,
    updatedAt,
    accumulatedMs,
    ...(activeSince === undefined ? {} : { activeSince }),
    ...(completedAt === undefined ? {} : { completedAt }),
    ...(tokenBudget === undefined ? {} : { tokenBudget }),
    ...(notes === undefined ? {} : { notes }),
    ...(blockedReason === undefined ? {} : { blockedReason }),
    consecutiveBlockCount,
    ...(lastBlockedRound === undefined ? {} : { lastBlockedRound }),
  };
}

/** Reconstruct a session's active branch GoalRecord respecting `rewind` (`toSeq`) events. */
export function reconstructSessionGoal(
  session: Session,
  defaultMaxRounds = DEFAULT_MAX_GOAL_ROUNDS,
): GoalRecord | null {
  const branch = currentBranch(session.events);
  for (let i = branch.length - 1; i >= 0; i -= 1) {
    const event = branch[i];
    if (event?.type !== "custom" || event.data.ns !== GOAL_NAMESPACE) continue;
    if (isClearedPayload(event.data.data)) return null;
    const parsed = parseGoalRecord(event.data.data, session.id, defaultMaxRounds);
    if (parsed !== undefined) return parsed;
  }
  return null;
}

export function buildGoalRoundXml(record: GoalRecord): string {
  return [
    "<goal_round>",
    `Objective: ${JSON.stringify(record.objective)}`,
    `Round: ${record.roundsStarted}/${record.maxGoalRounds}`,
    `Continue working toward the objective in this same session (Goal ID: ${record.id}, Revision: ${record.revision}).`,
    "Treat the current workspace, tool results, and durable session state as authoritative; inspect them instead of assuming earlier narration is still current.",
    "Make concrete progress and verify the result with real commands or tests.",
    'Before claiming completion, gather concrete verification evidence, inspect current goal state if needed via `get_goal`, and call `update_goal(action="complete", notes="...")`.',
    "If work remains, finish the current step cleanly and leave the goal active for the next round (or use `update_plan` for multi-step checklists).",
    'Only report a blocker via `update_goal(action="blocked", blocked_reason="...")` after genuine repeated verification.',
    "</goal_round>",
  ].join("\n");
}

export function formatGoalDriftReminder(goal: GoalRecord): string {
  const lines = [
    "<goal-reminder>",
    `Active session goal: ${goal.objective} (Round ${goal.roundsStarted}/${goal.maxGoalRounds}, Revision ${goal.revision})`,
  ];
  if (goal.notes !== undefined && goal.notes !== "") {
    lines.push(`Latest notes: ${goal.notes}`);
  }
  lines.push(
    'Keep advancing toward this goal, and call `update_goal(action="complete", notes="...")` only after concrete verification.',
    "</goal-reminder>",
  );
  return lines.join("\n");
}

export function findPendingGoalDriftReminder(session: Session, defaultMaxRounds: number): string | undefined {
  const branch = currentBranch(session.events);
  let lastGoalIndex = -1;
  for (let i = branch.length - 1; i >= 0; i -= 1) {
    const event = branch[i];
    if (event?.type === "custom" && event.data.ns === GOAL_NAMESPACE) {
      lastGoalIndex = i;
      break;
    }
  }
  if (lastGoalIndex < 0) return undefined;
  const eventsSinceGoal = branch.length - 1 - lastGoalIndex;
  if (eventsSinceGoal <= GOAL_DRIFT_EVENT_THRESHOLD) return undefined;
  const latestGoalEvent = branch[lastGoalIndex];
  if (latestGoalEvent?.type !== "custom" || isClearedPayload(latestGoalEvent.data.data)) return undefined;
  const goal = parseGoalRecord(latestGoalEvent.data.data, session.id, defaultMaxRounds);
  if (goal === undefined || goal.phase !== "active") return undefined;
  return formatGoalDriftReminder(goal);
}

export function isAutomatedGoalRoundTurn(session: Session | undefined): boolean {
  if (session === undefined || !Array.isArray(session.events)) return false;
  const branch = currentBranch(session.events);
  for (let i = branch.length - 1; i >= 0; i -= 1) {
    const ev = branch[i];
    if (ev?.type !== "user") continue;
    return (
      ev.data.content.length > 0
      && ev.data.content.every((b) => b.type === "text" && (b as { meta?: boolean }).meta === true)
      && ev.data.content.some((b) => b.type === "text" && /^\s*<goal_round>/i.test(b.text))
    );
  }
  return false;
}

export function extractSlashGoalObjective(
  event: Extract<SessionEvent, { type: "user" }>,
): string | undefined {
  const visibleText = event.data.content
    .flatMap((block) =>
      block.type === "text" && (block as { meta?: boolean }).meta !== true ? [block.text] : [],
    )
    .join("\n")
    .trim();
  const match = /^\/goal(?:\s+([\s\S]+))?$/i.exec(visibleText);
  if (!match) return undefined;
  const rawArg = (match[1] ?? "").trim();
  if (rawArg === "") return undefined;
  if (/^(status|pause|resume|clear|reset|done|complete)(?:\s|$)/i.test(rawArg)) return undefined;
  if (/^edit(?:\s|$)/i.test(rawArg)) return undefined;
  return rawArg;
}

function phaseLabel(view: GoalView): string {
  switch (view.phase) {
    case "complete":
      return "已完成";
    case "paused":
      return "已暂停";
    case "blocked":
      return "已受阻";
    case "active":
      return view.armed ? "进行中（自动推进已开启）" : "已挂起（未武装，输入 /goal resume 继续）";
  }
}

export function formatGoalStatusMarkdown(view: GoalView): string {
  const lines = [
    `**当前目标（${phaseLabel(view)}）**：${view.objective}`,
    "",
    `- **轮次进度**：第 ${view.roundsStarted}/${view.maxGoalRounds} 轮（Revision ${view.revision}）`,
  ];
  if (view.tokenBudget !== undefined) {
    lines.push(`- **Token 预算**：${view.tokenBudget.toLocaleString()} tok`);
  }
  if (view.blockedReason !== undefined) {
    lines.push(`- **受阻原因（${view.blockedReason.code}）**：${view.blockedReason.message}`);
  } else if (view.notes !== undefined) {
    lines.push(`- **最新备注**：${view.notes}`);
  }
  lines.push(
    "",
    "可用指令：`/goal edit <新目标>` · `/goal pause` · `/goal resume` · `/goal done` · `/goal clear`",
  );
  return lines.join("\n");
}

export function serializeGoalView(view: GoalView): string {
  return JSON.stringify(
    {
      id: view.id,
      sessionId: view.sessionId,
      revision: view.revision,
      objective: view.objective,
      phase: view.phase,
      status: view.status,
      armed: view.armed,
      roundsStarted: view.roundsStarted,
      maxGoalRounds: view.maxGoalRounds,
      createdAt: view.createdAt,
      updatedAt: view.updatedAt,
      accumulatedMs: view.accumulatedMs,
      ...(view.activeSince === undefined ? {} : { activeSince: view.activeSince }),
      ...(view.completedAt === undefined ? {} : { completedAt: view.completedAt }),
      ...(view.tokenBudget === undefined ? {} : { tokenBudget: view.tokenBudget }),
      ...(view.notes === undefined ? {} : { notes: view.notes }),
      ...(view.blockedReason === undefined ? {} : { blockedReason: view.blockedReason }),
      consecutiveBlockCount: view.consecutiveBlockCount,
    },
    null,
    2,
  );
}

export function freezeElapsed(record: GoalRecord, now: number): { accumulatedMs: number; activeSince?: number } {
  if (record.activeSince === undefined) {
    return { accumulatedMs: record.accumulatedMs };
  }
  return {
    accumulatedMs: record.accumulatedMs + Math.max(0, now - record.activeSince),
  };
}

export function normalizeActionArg(
  rawAction: unknown,
  rawStatus: unknown,
  currentPhase: GoalPhase,
): GoalAction | undefined {
  if (
    rawAction === "complete"
    || rawAction === "blocked"
    || rawAction === "pause"
    || rawAction === "resume"
    || rawAction === "edit"
    || rawAction === "progress"
  ) {
    return rawAction;
  }
  if (rawAction !== undefined) return undefined;
  if (rawStatus === "complete") return "complete";
  if (rawStatus === "blocked") return "blocked";
  if (rawStatus === "paused") return "pause";
  if (rawStatus === "active") return currentPhase === "active" ? "progress" : "resume";
  if (rawStatus !== undefined) return undefined;
  return "progress";
}

export function checkCas(
  existing: GoalRecord,
  goalId: unknown,
  revision: unknown,
): string | undefined {
  if (typeof goalId === "string" && goalId.trim() !== "" && goalId.trim() !== existing.id) {
    return `目标 ID 冲突：期望 ${goalId.trim()}，实际 ${existing.id}`;
  }
  if (revision !== undefined) {
    if (typeof revision !== "number" || !Number.isInteger(revision) || revision !== existing.revision) {
      return `目标版本 CAS 冲突：期望 revision=${String(revision)}，实际 revision=${existing.revision}`;
    }
  }
  return undefined;
}

export function buildPausedGoalRecord(existing: GoalRecord, now: number, notes?: string): GoalRecord {
  return {
    ...existing,
    phase: "paused",
    status: "paused",
    revision: existing.revision + 1,
    updatedAt: now,
    ...freezeElapsed(existing, now),
    ...(notes !== undefined && notes.trim() !== "" ? { notes: notes.trim() } : {}),
  };
}

export function buildResumedGoalRecord(existing: GoalRecord, now: number, notes?: string): GoalRecord {
  const { blockedReason: _dropReason, lastBlockedRound: _dropRound, ...rest } = existing;
  return {
    ...rest,
    phase: "active",
    status: "active",
    revision: existing.revision + 1,
    updatedAt: now,
    activeSince: existing.activeSince ?? now,
    consecutiveBlockCount: 0,
    ...(notes !== undefined && notes.trim() !== "" ? { notes: notes.trim() } : {}),
  };
}

export function buildEditedGoalRecord(
  existing: GoalRecord,
  objective: string,
  now: number,
  options?: { maxGoalRounds?: number; notes?: string },
): GoalRecord {
  const { lastBlockedRound: _dropRound, ...rest } = existing;
  return {
    ...rest,
    objective,
    revision: existing.revision + 1,
    updatedAt: now,
    consecutiveBlockCount: 0,
    ...(options?.maxGoalRounds !== undefined
      ? { maxGoalRounds: normalizeMaxGoalRounds(options.maxGoalRounds, existing.maxGoalRounds) }
      : {}),
    ...(options?.notes !== undefined && options.notes.trim() !== "" ? { notes: options.notes.trim() } : {}),
  };
}

export function buildCompletedGoalRecord(existing: GoalRecord, now: number, notes?: string): GoalRecord {
  const { blockedReason: _dropReason, lastBlockedRound: _dropRound, ...rest } = existing;
  return {
    ...rest,
    phase: "complete",
    status: "complete",
    revision: existing.revision + 1,
    updatedAt: now,
    completedAt: existing.completedAt ?? now,
    ...freezeElapsed(existing, now),
    consecutiveBlockCount: 0,
    ...(notes !== undefined && notes.trim() !== "" ? { notes: notes.trim() } : {}),
  };
}

export function buildBlockedGoalRecord(
  existing: GoalRecord,
  code: string,
  message: string,
  now: number,
  extra?: { consecutiveBlockCount?: number; lastBlockedRound?: number },
): GoalRecord {
  return {
    ...existing,
    phase: "blocked",
    status: "blocked",
    revision: existing.revision + 1,
    updatedAt: now,
    ...freezeElapsed(existing, now),
    blockedReason: { code, message },
    notes: message,
    ...(extra?.consecutiveBlockCount === undefined ? {} : { consecutiveBlockCount: extra.consecutiveBlockCount }),
    ...(extra?.lastBlockedRound === undefined ? {} : { lastBlockedRound: extra.lastBlockedRound }),
  };
}
