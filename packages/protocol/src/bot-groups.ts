/**
 * Group chats: several Bots share one room with the user. Who answers a message is the
 * group's reply setting, unless the message names Bots with `@`; a Bot can call on
 * another the same way, until the group pauses after `BOT_GROUP_HOP_LIMIT` such calls.
 */

/** Who answers a message that names no one. */
export type BotGroupReply =
  | { mode: "bot"; botId: string }
  | { mode: "all" }
  | { mode: "mentions" };

export const BOT_GROUP_HOP_LIMIT = 6;
export const BOT_GROUP_MIN_MEMBERS = 2;
/** `@所有人` (or `@everyone`) calls every member. */
export const BOT_GROUP_EVERYONE = "所有人";

/** Images per message, and the size of each, a group takes. */
export const BOT_GROUP_IMAGE_LIMIT = 4;
export const BOT_GROUP_IMAGE_BYTES = 5 * 1024 * 1024;
export const BOT_GROUP_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

/** An image in a group message; its bytes come from `bot.group.image`. */
export interface BotGroupImage {
  id: string;
  mimeType: string;
  name?: string;
}

/** An image as sent: base64 without a `data:` prefix. */
export interface BotGroupImageUpload {
  mimeType: string;
  data: string;
  name?: string;
}

export interface BotGroupMessage {
  id: string;
  /** "user", a Bot's id, or "system" for the group's own notes. */
  from: string;
  /** The speaker's name when it spoke. */
  name: string;
  text: string;
  at: number;
  /** The Bot could not answer; `text` says why. */
  failed?: boolean;
  /** Images the user sent with it. */
  images?: BotGroupImage[];
}

export interface BotGroupInfo {
  id: string;
  name: string;
  memberIds: string[];
  reply: BotGroupReply;
  createdAt: number;
  updatedAt: number;
  /** The last thing said, for the sidebar. */
  snippet?: string;
  /** The Bot answering now, if any. */
  speaking?: string;
  /** The chat it is answering in, to follow its reply as it is written. */
  speakingSessionId?: string;
  /** Bots waiting their turn. */
  queued?: string[];
  /** Bots called on each other too many times in a row; the next user message resumes. */
  paused?: boolean;
}

export interface BotGroupView extends BotGroupInfo {
  messages: BotGroupMessage[];
}

export interface BotGroupCreateParams {
  name: string;
  memberIds: string[];
  /** Defaults to the first member. */
  reply?: BotGroupReply;
}

/** A group message that matches a search. */
export interface BotGroupSearchHit {
  groupId: string;
  groupName: string;
  messageId: string;
  /** Who said it: "你" for the user. */
  name: string;
  /** The message around the match. */
  snippet: string;
  at: number;
}

export interface BotGroupsRpcMethodMap {
  "bot.group.list": { params: Record<string, never>; result: { groups: BotGroupInfo[] } };
  "bot.group.get": { params: { id: string }; result: { group: BotGroupView } };
  "bot.group.create": { params: BotGroupCreateParams; result: { group: BotGroupInfo; groups: BotGroupInfo[] } };
  "bot.group.update": {
    params: { id: string; name?: string; memberIds?: string[]; reply?: BotGroupReply };
    result: { groups: BotGroupInfo[] };
  };
  "bot.group.delete": { params: { id: string }; result: { groups: BotGroupInfo[] } };
  /** `text` may be empty when there are images. */
  "bot.group.send": { params: { id: string; text: string; images?: BotGroupImageUpload[] }; result: { group: BotGroupView } };
  "bot.group.image": { params: { id: string; imageId: string }; result: { mimeType: string; data: string } };
  /** Stops the Bot answering and drops the ones waiting. */
  "bot.group.stop": { params: { id: string }; result: { group: BotGroupView } };
  /** Asks a Bot again for a reply that failed: its latest message, which is replaced. */
  "bot.group.retry": { params: { id: string; messageId: string }; result: { group: BotGroupView } };
  /** Messages in every group that contain `query`, newest first. `chats` are the chats groups keep
   * for their Bots, which other searches should leave out: they are not shown anywhere. */
  "bot.group.search": { params: { query: string; limit?: number }; result: { hits: BotGroupSearchHit[]; chats: string[] } };
}

/** The `@` names in a message, in order, matched against the members' names. Longest names win. */
export function mentionedNames(text: string, names: readonly string[]): string[] {
  const sorted = [...names].sort((a, b) => b.length - a.length);
  const found: string[] = [];
  for (let at = text.indexOf("@"); at >= 0; at = text.indexOf("@", at + 1)) {
    const rest = text.slice(at + 1);
    const name = [BOT_GROUP_EVERYONE, "everyone", ...sorted].find((n) => rest.startsWith(n));
    const canonical = name === "everyone" ? BOT_GROUP_EVERYONE : name;
    if (canonical !== undefined && !found.includes(canonical)) found.push(canonical);
  }
  return found;
}
