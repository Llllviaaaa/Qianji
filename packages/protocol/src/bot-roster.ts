/** The Bots of this computer: one row of the sidebar each, and the methods that manage them. */
import type { BotAvatarPresetId, BotModelConfig, BotProfile } from "./bot-methods.ts";

/** The Bot that exists from the first start. It cannot be archived or deleted. */
export const PRIMARY_BOT_ID = "main";

/** Whose a scheduled task or one of its runs is. */
export interface ScheduleOwner {
  scope?: "agent" | "bot";
  /** The Bot that owns it, when `scope` is `"bot"`. Absent for the first Bot. */
  botId?: string;
}

export type BotRosterStatus = "idle" | "running";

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
}

/** Each call answers with the whole roster, so a client never merges. */
export interface BotRosterRpcMethodMap {
  "bot.roster.list": { params: Record<string, never>; result: { bots: BotRosterEntry[] } };
  "bot.roster.create": { params: BotCreateParams; result: { bot: BotRosterEntry; bots: BotRosterEntry[] } };
  /** Archiving stops the Bot's work and pauses its scheduled tasks. Restoring leaves them paused. */
  "bot.roster.setArchived": { params: { id: string; archived: boolean }; result: { bots: BotRosterEntry[] } };
  /** Deletes chats, memory, persona and schedules. `keptWorkspace` names the folder left behind when it has files. */
  "bot.roster.delete": { params: { id: string }; result: { bots: BotRosterEntry[]; keptWorkspace?: string } };
}
