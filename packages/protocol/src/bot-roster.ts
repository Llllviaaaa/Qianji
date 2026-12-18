/** The Bots of this computer: one row of the sidebar each, and the methods that manage them. */
import type { BotAvatarPresetId } from "./bot-avatar.ts";
import type { BotModelConfig, BotPeerOrigin, BotProfile, BotSideThreadStatus } from "./bot-methods.ts";

/** The Bot that exists from the first start. It cannot be archived or deleted. */
export const PRIMARY_BOT_ID = "main";

/** Whose a scheduled task or one of its runs is. */
export interface ScheduleOwner {
  scope?: "agent" | "bot";
  /** The Bot that owns it, when `scope` is `"bot"`. Absent for the first Bot. */
  botId?: string;
}

export type BotRosterStatus = "idle" | "running";

/** One of a Bot's chats besides its main chat, as its sidebar row shows it. */
export interface BotRosterSession {
  /** The side thread's id. */
  id: string;
  sessionId: string;
  title: string;
  updatedAt: number;
  pinned?: boolean;
  status?: BotSideThreadStatus;
  /** Another Bot started it, to ask a question or hand over a task. */
  from?: Pick<BotPeerOrigin, "name" | "kind">;
}

export interface BotRosterEntry extends BotProfile {
  /** `main`, or the id of a Bot the user created. */
  id: string;
  isPrimary: boolean;
  archived: boolean;
  createdAt: number;
  mainSessionId: string;
  botCwd: string;
  /** When this Bot last did something, or when it was created. */
  updatedAt: number;
  status: BotRosterStatus;
  pendingApprovals: number;
  /** The latest activity in a few words. */
  snippet?: string;
  /** When the main chat last had a message; 0 when it has none. */
  mainUpdatedAt?: number;
  /** Its most recent chats besides the main one, newest first; archived ones are left out. */
  sessions?: BotRosterSession[];
  /** How many chats it has besides the main one, archived ones left out. */
  sessionCount?: number;
  /** Why the Bot's data cannot be read. Its other fields are then placeholders. */
  loadError?: string;
}

export interface BotCreateParams {
  displayName: string;
  avatarPreset?: BotAvatarPresetId;
  customAvatarDataUrl?: string;
  /** Who it is and what it does: the body of its SOUL.md. */
  purpose?: string;
  model?: BotModelConfig["primary"];
  /**
   * What it does first: once made, the Bot opens its main chat itself and does this (a
   * template's first task). Without it, it introduces itself and asks what to take on.
   */
  firstChat?: string;
}

/** Each call answers with the whole roster, so a client never merges. */
export interface BotRosterRpcMethodMap {
  /** `damaged` says why roster.json could not be read: the added Bots are then missing from `bots`. */
  "bot.roster.list": { params: Record<string, never>; result: { bots: BotRosterEntry[]; damaged?: string } };
  "bot.roster.create": { params: BotCreateParams; result: { bot: BotRosterEntry; bots: BotRosterEntry[] } };
  /** Archiving stops the Bot's work and pauses its scheduled tasks. Restoring leaves them paused. */
  "bot.roster.setArchived": { params: { id: string; archived: boolean }; result: { bots: BotRosterEntry[] } };
  /** Deletes chats, memory, persona and schedules. `keptWorkspace` names the folder left behind when it has files. */
  "bot.roster.delete": { params: { id: string }; result: { bots: BotRosterEntry[]; keptWorkspace?: string } };
}
