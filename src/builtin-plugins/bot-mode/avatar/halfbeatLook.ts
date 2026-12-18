import {
  BOT_AVATAR_CHARACTER_COATS,
  BOT_AVATAR_CHARACTER_IDS,
  BOT_AVATAR_COAT_IDS,
  DEFAULT_BOT_AVATAR_CHARACTER,
  botAvatarLookOf,
  botAvatarPresetOf,
  type BotAvatarLook,
  type BotAvatarPresetId,
} from "@qianji/protocol";
import type { HalfbeatCharacterId, HalfbeatCoatId, HalfbeatState } from "./halfbeatData.ts";
import type { CompanionTaskPhaseId } from "../botTaskChoreographer";
import type { BotExpressionId } from "../botUiAtoms";

export const HALFBEAT_CHARACTER_IDS: readonly HalfbeatCharacterId[] = BOT_AVATAR_CHARACTER_IDS;
export const DEFAULT_HALFBEAT_CHARACTER: HalfbeatCharacterId = DEFAULT_BOT_AVATAR_CHARACTER;

export const HALFBEAT_COAT_IDS: readonly HalfbeatCoatId[] = BOT_AVATAR_COAT_IDS;

/** A character and the colour pair it is painted in. */
export type HalfbeatLook = BotAvatarLook;

/**
 * Any stored `avatarPreset` value to what it draws. An uploaded picture (drawn elsewhere) and
 * anything unknown is the default character; earlier coats and silhouettes map the way
 * protocol maps them.
 */
export function resolveHalfbeatLook(preset: string | undefined): HalfbeatLook {
  return botAvatarLookOf(preset);
}

export function resolveHalfbeatCharacter(preset: string | undefined): HalfbeatCharacterId {
  return botAvatarLookOf(preset).character;
}

/** The `avatarPreset` that stores a look. */
export function presetOfLook(look: HalfbeatLook): BotAvatarPresetId {
  return botAvatarPresetOf(look);
}

/** The `avatarPreset` of a character in its own colours. */
export function presetOfCharacter(character: HalfbeatCharacterId): BotAvatarPresetId {
  return character;
}

/**
 * The look after picking another character: a Bot in its character's own colours takes the
 * new one's own colours, and a Bot recoloured keeps the colours it was given.
 */
export function withCharacter(current: HalfbeatLook, character: HalfbeatCharacterId): HalfbeatLook {
  const ownColours = BOT_AVATAR_CHARACTER_COATS[current.character] === current.coat;
  return { character, coat: ownColours ? BOT_AVATAR_CHARACTER_COATS[character] : current.coat };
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
