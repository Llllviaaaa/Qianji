/**
 * 半拍 · Halfbeat, the Bot's avatar: twelve characters, each drawn in twelve states.
 *
 * Source: the animated set 半拍 · Halfbeat generated with ChatGPT and handed over by the owner
 * on 2026-12-18 (`Halfbeat.zip`, the 128 px "标准版"; the 40 px "侧栏版" is the same art scaled
 * down, so the browser scales this one instead). OpenAI's terms of use assign the rights in
 * Output to the user. `sprites/<character>/<state>.gif` is the animation as delivered;
 * `<state>.png` is one frame of it (a quarter of the way in), shown when nothing may move.
 */
import type { BotAvatarCharacterId } from "@qianji/protocol";

/** A character's look is fixed; protocol names the characters because the Bot's profile stores one. */
export type HalfbeatCharacterId = BotAvatarCharacterId;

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

const ANIMATED = import.meta.glob<string>("./sprites/*/*.gif", { eager: true, query: "?url", import: "default" });
const STILL = import.meta.glob<string>("./sprites/*/*.png", { eager: true, query: "?url", import: "default" });

/** The picture of a character in a state: the animation, or a still frame of it. */
export function halfbeatSprite(character: HalfbeatCharacterId, state: HalfbeatState, animated: boolean): string {
  const urls = animated ? ANIMATED : STILL;
  return urls[`./sprites/${character}/${state}.${animated ? "gif" : "png"}`] ?? "";
}
