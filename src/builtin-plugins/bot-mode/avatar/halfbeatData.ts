/**
 * 半拍 · Halfbeat, the Bot's avatar: twelve characters, each drawn in twelve states, in any
 * of eight colour pairs.
 *
 * Source: the animated set 半拍 · Halfbeat generated with ChatGPT and handed over by the owner
 * on 2026-12-18 (`Halfbeat.zip`, the 128 px "标准版"). OpenAI's terms of use assign the rights
 * in Output to the user. `scripts/build-halfbeat-sprites.py` turns each GIF into
 * `sprites/<character>/<state>.webp` (1.5x, soft edges) and `<state>-still.webp` (one frame,
 * shown when nothing may move). Those files hold colour shares, not colours: see the script,
 * and {@link halfbeatCoatMatrix}, which turns them back into a colour pair.
 */
import type { BotAvatarCharacterId, BotAvatarCoatId } from "@qianji/protocol";

/** Protocol names the characters and colour pairs because the Bot's profile stores them. */
export type HalfbeatCharacterId = BotAvatarCharacterId;
export type HalfbeatCoatId = BotAvatarCoatId;

/** The first six are what the Bot is doing; the other six are moods the stage can show. */
export type HalfbeatState =
  | "idle"
  | "thinking"
  | "working"
  | "waiting"
  | "blocked"
  | "done"
  | "curious"
  | "hesitant"
  | "clue"
  | "sprint"
  | "relief"
  | "wink";

export const HALFBEAT_STATES: readonly HalfbeatState[] = [
  "idle",
  "thinking",
  "working",
  "waiting",
  "blocked",
  "done",
  "curious",
  "hesitant",
  "clue",
  "sprint",
  "relief",
  "wink",
];

export const HALFBEAT_STATE_LABELS: Readonly<Record<HalfbeatState, string>> = {
  idle: "空闲",
  thinking: "思考中",
  working: "执行中",
  waiting: "等你回应",
  blocked: "受阻，需要帮助",
  done: "已完成",
  curious: "好奇",
  hesitant: "犹豫",
  clue: "发现线索",
  sprint: "全力冲刺",
  relief: "松一口气",
  wink: "俏皮眨眼",
};

export const HALFBEAT_CHARACTER_LABELS: Readonly<Record<HalfbeatCharacterId, string>> = {
  bean: "跳豆",
  crack: "爆星",
  wave: "卷浪",
  bloom: "花团",
  fish: "飞鱼",
  bow: "蝶结",
  comet: "彗星",
  bell: "水母",
  shroom: "伞菇",
  kite: "飞鳐",
  fold: "折纸",
  ring: "环星",
};

export interface HalfbeatCoat {
  readonly label: string;
  /** The colour behind (the tail, the wings), in front of it, and of the body. */
  readonly back: string;
  readonly front: string;
  readonly body: string;
}

/** Keep in step with COATS in scripts/build-halfbeat-sprites.py. */
export const HALFBEAT_COATS: Readonly<Record<HalfbeatCoatId, HalfbeatCoat>> = {
  flare: { label: "朱红·电紫", back: "#8938FF", front: "#FF392B", body: "#281132" },
  tang: { label: "橘色·洋红", back: "#F01E83", front: "#FF7A0E", body: "#351126" },
  sun: { label: "明黄·橙红", back: "#FF4B1D", front: "#FFC400", body: "#35191F" },
  citron: { label: "青柠·翡翠", back: "#00A675", front: "#B0D907", body: "#072621" },
  tide: { label: "薄荷·钴蓝", back: "#1E63FF", front: "#00D0AA", body: "#0A193A" },
  bolt: { label: "天蓝·蓝紫", back: "#6632F8", front: "#3296FF", body: "#181538" },
  ube: { label: "紫罗兰·莓红", back: "#D92470", front: "#AC70FF", body: "#300F31" },
  candy: { label: "桃粉·樱红", back: "#F23226", front: "#FF5EAE", body: "#351427" },
};

/** The eyes and highlights, the same in every pair. */
const CREAM = "#FFFEF2";

function channels(hex: string): readonly [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

/**
 * The `feColorMatrix` values that paint a sprite in a colour pair. A sprite's red, green and
 * blue are its shares of the back, front and body colours, and cream is what is left, so each
 * output channel is cream plus each share times how far that colour is from cream.
 */
export function halfbeatCoatMatrix(coat: HalfbeatCoatId): string {
  const { back, front, body } = HALFBEAT_COATS[coat];
  const [b, f, d, c] = [channels(back), channels(front), channels(body), channels(CREAM)];
  const round = (value: number) => Number(value.toFixed(4));
  const rows = [0, 1, 2].map((i) =>
    [b[i] - c[i], f[i] - c[i], d[i] - c[i], 0, c[i]].map(round).join(" "),
  );
  return [...rows, "0 0 0 1 0"].join("  ");
}

const SPRITES = import.meta.glob<string>("./sprites/*/*.webp", { eager: true, query: "?url", import: "default" });

/** The picture of a character in a state, in colour shares: the animation, or a still frame of it. */
export function halfbeatSprite(character: HalfbeatCharacterId, state: HalfbeatState, animated: boolean): string {
  return SPRITES[`./sprites/${character}/${state}${animated ? "" : "-still"}.webp`] ?? "";
}
