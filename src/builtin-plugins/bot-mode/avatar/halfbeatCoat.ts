import { HALFBEAT_COAT_IDS, type HalfbeatCoatId, type HalfbeatState } from "./halfbeatData.ts";
import type { CompanionTaskPhaseId } from "../botTaskChoreographer";
import type { BotExpressionId } from "../botUiAtoms";

/** The three presets of the retired Live2D avatars keep their meaning as a colour. */
const LEGACY_PRESET_COATS: Readonly<Record<string, HalfbeatCoatId>> = {
  "alabaster-felt": "flare",
  "warm-felt": "sun",
  "plush-ears": "ube",
};

export const DEFAULT_HALFBEAT_COAT: HalfbeatCoatId = "flare";

/** Any stored `avatarPreset` value to a coat; unknown values fall back to the default coat. */
export function resolveHalfbeatCoat(preset: string | undefined): HalfbeatCoatId {
  if (preset === undefined) return DEFAULT_HALFBEAT_COAT;
  const legacy = LEGACY_PRESET_COATS[preset];
  if (legacy !== undefined) return legacy;
  return HALFBEAT_COAT_IDS.find((id) => id === preset) ?? DEFAULT_HALFBEAT_COAT;
}

export const HALFBEAT_STATE_LABELS: Readonly<Record<HalfbeatState, string>> = {
  idle: "空闲",
  thinking: "思考中",
  working: "执行中",
  waiting: "等你回应",
  blocked: "受阻，需要帮助",
  done: "已完成",
};

/** The older expression vocabulary of the character stage, expressed as an avatar state. */
export function stateOfExpression(expression: BotExpressionId | undefined): HalfbeatState {
  switch (expression) {
    case "focused":
      return "working";
    case "curious":
    case "patrol":
      return "thinking";
    case "happy":
      return "done";
    default:
      return "idle";
  }
}

/**
 * What the comet shows for the phase of the task the companion is on. A phase that says nothing
 * about the work (idle, a hover preview, a briefing) leaves it to the expression, so a poke
 * still makes the comet smile.
 */
export function stateOfTaskPhase(
  phase: CompanionTaskPhaseId | undefined,
  expression?: BotExpressionId,
): HalfbeatState {
  switch (phase) {
    case "awaiting-approval":
      return "waiting";
    case "task-error":
      return "blocked";
    case "task-completed":
      return "done";
    case "tool-editing":
    case "tool-command":
    case "tool-reading":
    case "tool-web":
    case "patrol-running":
      return "working";
    case "thinking-stream":
    case "listening-draft":
      return "thinking";
    default:
      return stateOfExpression(expression);
  }
}
