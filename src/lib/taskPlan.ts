import {
  currentPlanStepIndex,
  planChangeOfMessage,
  readPlanChange,
  type PlanItemStatus,
  type TaskPlanChange,
  type TaskPlanStep,
  type TaskPlanSummary,
} from "@qianji/protocol";
import type { UiMessage, UiToolCall } from "../types";

export type TaskPlanStatus = PlanItemStatus;

export { currentPlanStepIndex, type TaskPlanStep, type TaskPlanSummary };

export interface TurnPlanState {
  turnPlans: Map<string, TaskPlanSummary>;
  latestPlanMessageId: string | undefined;
}

type ActiveTurnPlan = {
  ownerMessageId: string;
  plan: TaskPlanSummary;
};

interface TurnPlanPrefixEntry {
  settledCount: number;
  prefix: readonly UiMessage[];
  plans: Map<string, TaskPlanSummary>;
  latestSettledId: string | undefined;
  activePlan: ActiveTurnPlan | null;
  lastStreaming?: boolean;
  lastResult?: TurnPlanState;
}

const EMPTY_TURN_PLANS = new Map<string, TaskPlanSummary>();
const EMPTY_TURN_PLAN_STATE: TurnPlanState = {
  turnPlans: EMPTY_TURN_PLANS,
  latestPlanMessageId: undefined,
};
const messagePlanChangeCache = new WeakMap<UiMessage, TaskPlanChange | null>();
const turnPlanByArrayCache = new WeakMap<
  readonly UiMessage[],
  { streaming?: TurnPlanState; settled?: TurnPlanState }
>();
let lastPlanPrefix: TurnPlanPrefixEntry | null = null;

/** Parse a single update_plan tool call into the conversation/inspector plan widget. */
export function planFromToolCall(call: UiToolCall): TaskPlanSummary | null {
  const change = readPlanChange(call);
  return change?.kind === "set" ? change.plan : null;
}

function messagePlanAction(message: UiMessage): TaskPlanChange | null {
  const cached = messagePlanChangeCache.get(message);
  if (cached !== undefined) return cached;
  const change = planChangeOfMessage(message);
  messagePlanChangeCache.set(message, change);
  return change;
}

/** Return the latest valid update_plan payload for the active conversation branch. */
export function deriveTaskPlan(messages: UiMessage[]): TaskPlanSummary | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const action = messagePlanAction(messages[index]);
    if (action?.kind === "clear") return null;
    if (action?.kind === "set") return action.plan;
  }
  return null;
}

function isPlanFinished(plan: TaskPlanSummary): boolean {
  return plan.completed >= plan.steps.length;
}

function openTurnStart(messages: readonly UiMessage[]): number {
  let start = messages.length;
  while (start > 0 && messages[start - 1]?.role !== "user") start -= 1;
  return start;
}

function scanSettledPlans(
  messages: readonly UiMessage[],
  start: number,
  end: number,
  basePlans: Map<string, TaskPlanSummary>,
  baseLatestSettledId: string | undefined,
  baseActivePlan: ActiveTurnPlan | null,
): {
  plans: Map<string, TaskPlanSummary>;
  latestSettledId: string | undefined;
  activePlan: ActiveTurnPlan | null;
} {
  let plans: Map<string, TaskPlanSummary> | null = null;
  let latestSettledId = baseLatestSettledId;
  let activePlan: ActiveTurnPlan | null = baseActivePlan;
  let lastTurnAssistantId: string | undefined = undefined;
  let turnUpdatedPlan = false;

  for (let index = start; index < end; index += 1) {
    const message = messages[index];
    if (message.role === "user") {
      if (activePlan !== null) {
        if (isPlanFinished(activePlan.plan)) {
          plans ??= new Map(basePlans);
          plans.set(activePlan.ownerMessageId, activePlan.plan);
          latestSettledId = activePlan.ownerMessageId;
          activePlan = null;
        } else if (!turnUpdatedPlan && lastTurnAssistantId !== undefined) {
          activePlan = { ownerMessageId: lastTurnAssistantId, plan: activePlan.plan };
        }
      }
      if (messagePlanAction(message)?.kind === "clear") {
        activePlan = null;
      }
      lastTurnAssistantId = undefined;
      turnUpdatedPlan = false;
    } else {
      if (message.role === "assistant") {
        lastTurnAssistantId = message.id;
      }
      const action = messagePlanAction(message);
      if (action?.kind === "clear") {
        activePlan = null;
        turnUpdatedPlan = true;
      } else if (action?.kind === "set") {
        activePlan = { ownerMessageId: message.id, plan: action.plan };
        turnUpdatedPlan = true;
      }
    }
  }

  return {
    plans: plans ?? basePlans,
    latestSettledId,
    activePlan,
  };
}

function getSettledPlanPrefix(messages: readonly UiMessage[], settledCount: number): TurnPlanPrefixEntry | null {
  if (settledCount <= 0) return null;
  const cached = lastPlanPrefix;
  if (cached && settledCount >= cached.settledCount && cached.prefix.every((item, idx) => messages[idx] === item)) {
    if (settledCount > cached.settledCount) {
      const adv = scanSettledPlans(
        messages,
        cached.settledCount,
        settledCount,
        cached.plans,
        cached.latestSettledId,
        cached.activePlan,
      );
      Object.assign(cached, {
        settledCount,
        prefix: messages.slice(0, settledCount),
        plans: adv.plans,
        latestSettledId: adv.latestSettledId,
        activePlan: adv.activePlan,
        lastResult: undefined,
      });
    }
    return cached;
  }
  const built = scanSettledPlans(messages, 0, settledCount, EMPTY_TURN_PLANS, undefined, null);
  return (lastPlanPrefix = {
    settledCount,
    prefix: messages.slice(0, settledCount),
    plans: built.plans,
    latestSettledId: built.latestSettledId,
    activePlan: built.activePlan,
  });
}

function resolveOpenTurnPlan(
  messages: readonly UiMessage[],
  settledCount: number,
  inheritedActive: ActiveTurnPlan | null,
): ActiveTurnPlan | null {
  let openActive = inheritedActive;
  let lastOpenAssistantId: string | undefined = undefined;
  let turnUpdatedPlan = false;

  for (let index = settledCount; index < messages.length; index += 1) {
    const message = messages[index];
    if (message.role === "assistant") {
      lastOpenAssistantId = message.id;
    }
    const action = messagePlanAction(message);
    if (action?.kind === "clear") {
      openActive = null;
      turnUpdatedPlan = true;
    } else if (action?.kind === "set") {
      openActive = { ownerMessageId: message.id, plan: action.plan };
      turnUpdatedPlan = true;
    }
  }

  if (openActive !== null && !turnUpdatedPlan && lastOpenAssistantId !== undefined) {
    openActive = { ownerMessageId: lastOpenAssistantId, plan: openActive.plan };
  }
  return openActive;
}

/** The plan of the open turn: either updated after the latest user message or carried over if still unfinished. */
export function deriveLiveTaskPlan(messages: UiMessage[]): TaskPlanSummary | null {
  const settledCount = openTurnStart(messages);
  const entry = getSettledPlanPrefix(messages, settledCount);
  const openActive = resolveOpenTurnPlan(messages, settledCount, entry ? entry.activePlan : null);
  return openActive ? openActive.plan : null;
}

/** Single-pass cached derivation of per-turn plans and the newest plan message ID. */
export function deriveTurnPlanState(messages: UiMessage[], isStreaming = false): TurnPlanState {
  const arrayCached = turnPlanByArrayCache.get(messages);
  const hit = isStreaming ? arrayCached?.streaming : arrayCached?.settled;
  if (hit) return hit;

  const settledCount = openTurnStart(messages);
  const entry = getSettledPlanPrefix(messages, settledCount);
  const prefixPlans = entry ? entry.plans : EMPTY_TURN_PLANS;
  const openActive = resolveOpenTurnPlan(messages, settledCount, entry ? entry.activePlan : null);

  let result: TurnPlanState;
  if (isStreaming || !openActive) {
    const latestPlanMessageId = openActive ? openActive.ownerMessageId : entry?.latestSettledId;
    if (prefixPlans === EMPTY_TURN_PLANS && latestPlanMessageId === undefined) {
      result = EMPTY_TURN_PLAN_STATE;
    } else if (
      entry?.lastResult
      && entry.lastStreaming === isStreaming
      && entry.lastResult.turnPlans === prefixPlans
      && entry.lastResult.latestPlanMessageId === latestPlanMessageId
    ) {
      result = entry.lastResult;
    } else {
      result = { turnPlans: prefixPlans, latestPlanMessageId };
    }
  } else {
    const turnPlans = new Map(prefixPlans);
    turnPlans.set(openActive.ownerMessageId, openActive.plan);
    result = { turnPlans, latestPlanMessageId: openActive.ownerMessageId };
  }

  if (entry) {
    entry.lastStreaming = isStreaming;
    entry.lastResult = result;
  }
  turnPlanByArrayCache.set(
    messages,
    isStreaming ? { ...arrayCached, streaming: result } : { ...arrayCached, settled: result },
  );
  return result;
}

export function findLatestTurnPlanMessageId(messages: UiMessage[]): string | undefined {
  return deriveTurnPlanState(messages, false).latestPlanMessageId;
}

/** Map each turn's final plan to the message that last updated it; skips open turn while streaming. */
export function deriveTurnPlans(messages: UiMessage[], skipOpenTurn = false): Map<string, TaskPlanSummary> {
  return deriveTurnPlanState(messages, skipOpenTurn).turnPlans;
}
