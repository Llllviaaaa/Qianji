/**
 * Channel fields and groups on top of Bot side chats.
 */
import { randomUUID } from "node:crypto";
import {
  BOT_CHANNEL_COLORS,
  BOT_CHANNEL_INSTRUCTIONS_LIMIT,
  type BotSideChatUpdateParams,
  type BotSideGroup,
  type BotSideThreadInfo,
} from "@qianji/protocol";
import type { PersistedBotState } from "./defaults.ts";

const GROUP_NAME_LIMIT = 40;

function groupName(name: string): string {
  const trimmed = name.trim().slice(0, GROUP_NAME_LIMIT);
  if (trimmed === "") throw new Error("分组名称不能为空");
  return trimmed;
}

export function createSideGroup(st: PersistedBotState, name: string): BotSideGroup {
  const group = { id: `group-${randomUUID().slice(0, 8)}`, name: groupName(name) };
  (st.sideGroups ??= []).push(group);
  return { ...group };
}

export function renameSideGroup(st: PersistedBotState, id: string, name: string): BotSideGroup | null {
  const group = st.sideGroups?.find((item) => item.id === id);
  if (group === undefined) return null;
  group.name = groupName(name);
  return { ...group };
}

export function deleteSideGroup(st: PersistedBotState, id: string): void {
  st.sideGroups = (st.sideGroups ?? []).filter((item) => item.id !== id);
  for (const thread of st.sideThreads) {
    if (thread.groupId === id) delete thread.groupId;
  }
}

/** Applies `instructions`, `color` and `groupId`; rejects unknown colors and groups before writing. */
export function applyChannelFields(
  st: PersistedBotState,
  thread: BotSideThreadInfo,
  params: BotSideChatUpdateParams,
): void {
  const { instructions, color, groupId } = params;
  if (color !== undefined && color !== "" && !BOT_CHANNEL_COLORS.includes(color)) {
    throw new Error(`不支持的频道颜色：${String(color)}`);
  }
  if (groupId !== undefined && groupId !== "" && !st.sideGroups?.some((item) => item.id === groupId)) {
    throw new Error("分组不存在");
  }
  if (instructions !== undefined) {
    const text = instructions.trim().slice(0, BOT_CHANNEL_INSTRUCTIONS_LIMIT);
    if (text === "") delete thread.instructions;
    else thread.instructions = text;
  }
  if (color === "") delete thread.color;
  else if (color !== undefined) thread.color = color;
  if (groupId === "") delete thread.groupId;
  else if (groupId !== undefined) thread.groupId = groupId;
}

/** The channel a session belongs to, when it has instructions to apply. */
export function channelPromptFor(
  st: PersistedBotState,
  sessionId: string,
): { name: string; instructions: string } | undefined {
  const thread = st.sideThreads.find((item) => item.sessionId === sessionId);
  return thread?.instructions ? { name: thread.title, instructions: thread.instructions } : undefined;
}
