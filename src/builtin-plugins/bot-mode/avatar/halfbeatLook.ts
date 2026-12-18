import {
  BOT_AVATAR_CHARACTER_IDS,
  DEFAULT_BOT_AVATAR_CHARACTER,
  normalizeBotAvatarPreset,
  type BotAvatarPresetId,
} from "@qianji/protocol";
import type { HalfbeatCharacterId, HalfbeatState } from "./halfbeatData.ts";
import type { CompanionTaskPhaseId } from "../botTaskChoreographer";
import type { BotExpressionId } from "../botUiAtoms";

export const HALFBEAT_CHARACTER_IDS: readonly HalfbeatCharacterId[] = BOT_AVATAR_CHARACTER_IDS;
export const DEFAULT_HALFBEAT_CHARACTER: HalfbeatCharacterId = DEFAULT_BOT_AVATAR_CHARACTER;

/**
 * Any stored `avatarPreset` value to the character it draws. An uploaded picture (drawn
 * elsewhere) and anything unknown is the default character; earlier coats and silhouettes
 * map the way protocol maps them.
 */
export function resolveHalfbeatCharacter(preset: string | undefined): HalfbeatCharacterId {
  const normalized = normalizeBotAvatarPreset(preset);
  return normalized === "custom" ? DEFAULT_HALFBEAT_CHARACTER : normalized;
}

/** The `avatarPreset` that stores a character. */
export function presetOfCharacter(character: HalfbeatCharacterId): BotAvatarPresetId {
  return character;
}

/** The older expression vocabulary of the character stage, expressed as an avatar state. */
export function stateOfExpression(expression: BotExpressionId | undefined): HalfbeatState {
  switch (expression) {
    case "focused":
      return "working";
    case "curious":
      return "curious";
    case "patrol":
      return "thinking";
    case "happy":
      return "wink";
    case "sleepy":
      return "relief";
    default:
      return "idle";
  }
}

/**
 * What the avatar shows for the phase of the task the companion is on. A phase that says
 * nothing about the work (idle, a hover preview, a briefing) leaves it to the expression,
 * so a poke still makes it wink.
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
    case "tool-reading":
    case "tool-web":
      return "clue";
    case "tool-editing":
    case "tool-command":
    case "patrol-running":
      return "working";
    case "thinking-stream":
    case "listening-draft":
      return "thinking";
    default:
      return stateOfExpression(expression);
  }
}
