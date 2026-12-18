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

/**
 * The eight colour pairs the characters are drawn in. Each character wears one of its own
 * ({@link BOT_AVATAR_CHARACTER_COATS}) and can be shown in any other.
 */
export type BotAvatarCoatId = "flare" | "tang" | "sun" | "citron" | "tide" | "bolt" | "ube" | "candy";

export const BOT_AVATAR_COAT_IDS: readonly BotAvatarCoatId[] = [
  "flare",
  "tang",
  "sun",
  "citron",
  "tide",
  "bolt",
  "ube",
  "candy",
];

/** The colours each character was drawn in. */
export const BOT_AVATAR_CHARACTER_COATS: Readonly<Record<BotAvatarCharacterId, BotAvatarCoatId>> = {
  bean: "flare",
  crack: "sun",
  wave: "tide",
  bloom: "candy",
  fish: "citron",
  bow: "ube",
  comet: "candy",
  bell: "bolt",
  shroom: "tang",
  kite: "tide",
  fold: "flare",
  ring: "ube",
};

/**
 * The Bot's avatar: a character in its own colours (`kite`), a character in another pair
 * (`kite-sun`), or `custom` for an uploaded picture.
 */
export type BotAvatarPresetId = BotAvatarCharacterId | `${BotAvatarCharacterId}-${BotAvatarCoatId}` | "custom";

export interface BotAvatarLook {
  readonly character: BotAvatarCharacterId;
  readonly coat: BotAvatarCoatId;
}

function characterOf(id: string): BotAvatarCharacterId | undefined {
  return BOT_AVATAR_CHARACTER_IDS.find((character) => character === id);
}

function coatOf(id: string): BotAvatarCoatId | undefined {
  return BOT_AVATAR_COAT_IDS.find((coat) => coat === id);
}

/** The value that stores a look: the bare character when it wears its own colours. */
export function botAvatarPresetOf(look: BotAvatarLook): BotAvatarPresetId {
  return BOT_AVATAR_CHARACTER_COATS[look.character] === look.coat ? look.character : `${look.character}-${look.coat}`;
}

/** The character and colours a stored value draws; an uploaded picture or anything unknown is the default. */
export function botAvatarLookOf(raw: string | undefined): BotAvatarLook {
  const normalized = normalizeBotAvatarPreset(raw);
  const preset = normalized === "custom" ? DEFAULT_BOT_AVATAR_CHARACTER : normalized;
  const split = preset.indexOf("-");
  const character = characterOf(split < 0 ? preset : preset.slice(0, split)) ?? DEFAULT_BOT_AVATAR_CHARACTER;
  const coat = split < 0 ? undefined : coatOf(preset.slice(split + 1));
  return { character, coat: coat ?? BOT_AVATAR_CHARACTER_COATS[character] };
}

/**
 * Earlier avatars, as stored: a colour coat alone (the comet in it), or one of three retired
 * Live2D characters. A coat becomes the character drawn in it, so Bots told apart by colour
 * stay apart. A silhouette and a coat (`kite-tide`) is already a character and its colours.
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
  const character = characterOf(raw);
  if (character !== undefined) return character;
  if (Object.hasOwn(LEGACY_AVATAR_COATS, raw)) return LEGACY_AVATAR_COATS[raw] ?? DEFAULT_BOT_AVATAR_CHARACTER;
  const split = raw.indexOf("-");
  const drawn = split > 0 ? characterOf(raw.slice(0, split)) : undefined;
  const coat = split > 0 ? coatOf(raw.slice(split + 1)) : undefined;
  if (drawn === undefined || coat === undefined) return DEFAULT_BOT_AVATAR_CHARACTER;
  return BOT_AVATAR_CHARACTER_COATS[drawn] === coat ? drawn : `${drawn}-${coat}`;
}
