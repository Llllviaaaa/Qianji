/** The Bot's avatar: which character it is, and how earlier stored values read. */

/**
 * The twelve characters of the Bot's avatar 半拍 · Halfbeat, each drawn in all of
 * {@link BOT_AVATAR_STATES}. The order is the artist's.
 */
export type BotAvatarCharacterId =
  | "bean"
  | "crack"
  | "wave"
  | "bloom"
  | "fish"
  | "bow"
  | "comet"
  | "bell"
  | "shroom"
  | "kite"
  | "fold"
  | "ring";

export const BOT_AVATAR_CHARACTER_IDS: readonly BotAvatarCharacterId[] = [
  "bean",
  "crack",
  "wave",
  "bloom",
  "fish",
  "bow",
  "comet",
  "bell",
  "shroom",
  "kite",
  "fold",
  "ring",
];

/** What a new Bot looks like. */
export const DEFAULT_BOT_AVATAR_CHARACTER: BotAvatarCharacterId = "comet";

/** The Bot's avatar: one of the characters, or `custom` for an uploaded picture. */
export type BotAvatarPresetId = BotAvatarCharacterId | "custom";

/**
 * Earlier avatars, as stored: a colour coat (the comet in it), a silhouette and a coat
 * (`kite-tide`), or one of three retired Live2D characters. A coat becomes the character
 * drawn in it, so Bots told apart by colour stay apart; a silhouette keeps its character.
 */
const LEGACY_AVATAR_COATS: Readonly<Record<string, BotAvatarCharacterId>> = {
  flare: "bean",
  tang: "shroom",
  sun: "crack",
  citron: "fish",
  tide: "wave",
  bolt: "bell",
  ube: "bow",
  candy: "comet",
  "alabaster-felt": "bean",
  "warm-felt": "crack",
  "plush-ears": "bow",
};

/** Any stored `avatarPreset` value to the avatar it stands for. */
export function normalizeBotAvatarPreset(raw: string | undefined): BotAvatarPresetId {
  if (raw === undefined) return DEFAULT_BOT_AVATAR_CHARACTER;
  if (raw === "custom") return "custom";
  const character = BOT_AVATAR_CHARACTER_IDS.find((id) => id === raw);
  if (character !== undefined) return character;
  if (Object.hasOwn(LEGACY_AVATAR_COATS, raw)) return LEGACY_AVATAR_COATS[raw] ?? DEFAULT_BOT_AVATAR_CHARACTER;
  const split = raw.indexOf("-");
  const shape = raw.slice(0, split);
  const coat = raw.slice(split + 1);
  const wasCoat = Object.hasOwn(LEGACY_AVATAR_COATS, coat) && !coat.includes("-");
  if (split > 0 && wasCoat && (shape === "kite" || shape === "bell" || shape === "crack")) return shape;
  return DEFAULT_BOT_AVATAR_CHARACTER;
}
