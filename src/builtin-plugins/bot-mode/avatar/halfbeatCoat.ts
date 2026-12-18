import type { BotAvatarPresetId } from "@qianji/protocol";
import {
  HALFBEAT_COAT_IDS,
  HALFBEAT_SHAPE_IDS,
  type HalfbeatCoatId,
  type HalfbeatShapeId,
  type HalfbeatState,
} from "./halfbeatData.ts";
import type { CompanionTaskPhaseId } from "../botTaskChoreographer";
import type { BotExpressionId } from "../botUiAtoms";

/** The three presets of the retired Live2D avatars keep their meaning as a colour. */
const LEGACY_PRESET_COATS: Readonly<Record<string, HalfbeatCoatId>> = {
  "alabaster-felt": "flare",
  "warm-felt": "sun",
  "plush-ears": "ube",
};

export const DEFAULT_HALFBEAT_COAT: HalfbeatCoatId = "flare";

export interface HalfbeatLook {
  readonly shape: HalfbeatShapeId;
  readonly coat: HalfbeatCoatId;
}

function coatOf(id: string): HalfbeatCoatId | undefined {
  return HALFBEAT_COAT_IDS.find((coat) => coat === id);
}

function shapeOf(id: string): HalfbeatShapeId | undefined {
  return HALFBEAT_SHAPE_IDS.find((shape) => shape === id);
}

/**
 * Any stored `avatarPreset` value to what it draws: a bare coat is the comet in it, `kite-tide`
 * is the kite in tide, an earlier character is its nearest coat, and anything else (including
 * an uploaded picture, which is drawn elsewhere) is the default comet.
 */
export function resolveHalfbeatLook(preset: string | undefined): HalfbeatLook {
  const fallback: HalfbeatLook = { shape: "comet", coat: DEFAULT_HALFBEAT_COAT };
  if (preset === undefined) return fallback;
  const legacy = LEGACY_PRESET_COATS[preset];
  if (legacy !== undefined) return { shape: "comet", coat: legacy };
  const bare = coatOf(preset);
  if (bare !== undefined) return { shape: "comet", coat: bare };
  const split = preset.indexOf("-");
  const shape = split < 0 ? undefined : shapeOf(preset.slice(0, split));
  const coat = split < 0 ? undefined : coatOf(preset.slice(split + 1));
  return shape !== undefined && coat !== undefined ? { shape, coat } : fallback;
}

/** The `avatarPreset` that stores a look: the comet keeps the bare coat id of earlier versions. */
export function presetOfLook(look: HalfbeatLook): BotAvatarPresetId {
  return look.shape === "comet" ? look.coat : `${look.shape}-${look.coat}`;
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
