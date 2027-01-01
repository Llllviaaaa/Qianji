/**
 * The list of Bots in the sidebar, and switching between them.
 *
 * `botDataStore` holds one Bot at a time, and its `botId` says which (absent for
 * the first one). Switching swaps that snapshot: the last one read for the Bot,
 * or a placeholder made from its row, until the Host answers with a fresh one.
 */
import type { BotRpcClient } from "@qianji/client";
import { PRIMARY_BOT_ID, type BotRosterEntry } from "@qianji/protocol";
import { createReactiveStore, useStoreValue } from "@qianji/client-store";
import { DEFAULT_FEED_INSTRUCTIONS, FALLBACK_BOT_SNAPSHOT } from "./botFallbackData";
import type { BotSnapshot } from "./botFeatures";
import { refreshBotSnapshot, supersedeBotSnapshot } from "./botFeatureRpc";
import { allBotsFolded } from "./botFoldsModel";
import { botDataStore, botUiStore, EMPTY_BOT_DRAFT, foldBots, patchBotUi } from "./botUiAtoms";
import { openDraftScope } from "./botDraftStorage";

/** Undefined until the Host has answered, or when it is too old to know about several Bots. */
export const botRosterStore = createReactiveStore<readonly BotRosterEntry[] | undefined>(undefined);

/** Why roster.json could not be read: the added Bots are then missing. Null when it was read. */
export const botRosterDamageStore = createReactiveStore<string | null>(null);

export function useBotRosterDamage(): string | null {
  return useStoreValue(botRosterDamageStore);
}

const visited = new Map<string, { snapshot: BotSnapshot; memoryContent: string }>();

export function activeBotId(): string {
  return botDataStore.get().botId ?? PRIMARY_BOT_ID;
}

/** Folds every Bot in use, or opens them all when all are folded already. */
export function toggleAllBotFolds(ids?: readonly string[]): void {
  const listed = ids ?? botRosterStore.get()?.filter((bot) => !bot.archived).map((bot) => bot.id) ?? [activeBotId()];
  foldBots(listed, !allBotsFolded(botUiStore.get().foldedBots, listed));
}

/** The current Bot's row, read from its snapshot, which is fresher than the list. */
export function rosterEntryOf(snapshot: BotSnapshot, listed?: BotRosterEntry): BotRosterEntry {
  const running = snapshot.sideThreads.some((t) => t.status === "running");
  return {
    id: snapshot.botId ?? PRIMARY_BOT_ID,
    isPrimary: snapshot.botId === undefined,
    archived: false,
    createdAt: listed?.createdAt ?? 0,
    updatedAt: listed?.updatedAt ?? 0,
    snippet: listed?.snippet,
    mainUpdatedAt: listed?.mainUpdatedAt,
    sessionCount: snapshot.sideThreads.filter((t) => t.archived !== true).length,
    ...snapshot.profile,
    mainSessionId: snapshot.mainSessionId,
    botCwd: snapshot.botCwd,
    status: running || listed?.status === "running" ? "running" : "idle",
    pendingApprovals: snapshot.pendingApprovals.length,
  };
}

/**
 * Marks a snapshot shown while a Bot's own is on its way: not to be read as its settings.
 * A symbol key survives the spread copies made when parts of it change; the Host's never has it.
 */
const OPENING = Symbol("bot-opening");

export function isOpening(snapshot: BotSnapshot): boolean {
  return (snapshot as unknown as Record<symbol, unknown>)[OPENING] === true;
}

/** What all Bots have in common is kept from the Bot being left; the rest waits for the Host. */
function opening(entry: BotRosterEntry, from: BotSnapshot): BotSnapshot {
  const { features, connectorPlugins, connectorConfigs, connectors, awareness, virtualServer, computerStudio,
    inboxEnabled, inboxAddress, inboxItems, defaultModel } = from;
  const shared = { connectorPlugins, connectorConfigs, connectors, awareness, virtualServer, computerStudio,
    inboxEnabled, inboxAddress, inboxItems, defaultModel };
  const known = visited.get(entry.id)?.snapshot;
  // The patrol belongs to the first Bot, so its availability is not carried over.
  const ownFeatures = features && { ...features, patrol: entry.isPrimary && known?.features?.patrol === true };
  if (known) return { ...known, ...shared, features: ownFeatures };
  return {
    ...FALLBACK_BOT_SNAPSHOT, ...shared,
    features: ownFeatures,
    ...(entry.isPrimary ? {} : { botId: entry.id }),
    mainSessionId: entry.mainSessionId,
    mainSessionFile: entry.mainSessionId ? `bot-harness:${entry.mainSessionId}` : "",
    botCwd: entry.botCwd,
    profile: {
      displayName: entry.displayName, avatarPreset: entry.avatarPreset,
      ...(entry.customAvatarDataUrl ? { customAvatarDataUrl: entry.customAvatarDataUrl } : {}),
    },
    soulContent: "", soulUpdatedAt: "", memoryUpdatedAt: "",
    feedInstructions: DEFAULT_FEED_INSTRUCTIONS,
    ideaSections: [],
  };
}

/** Show another Bot, at its main chat. The caller brings the stage up and reads the rest. */
export function switchBot(entry: BotRosterEntry): void {
  const from = botDataStore.get();
  if (entry.id === activeBotId()) return;
  if (from.mainSessionId !== "") visited.set(activeBotId(), { snapshot: from, memoryContent: botUiStore.get().memoryContent });
  supersedeBotSnapshot();
  botDataStore.set({ ...opening(entry, from), [OPENING]: true } as BotSnapshot);
  patchBotUi({
    activeSessionId: null, activeView: "chat", modal: null, returnModal: null, moreMenuOpen: false,
    memoryContent: visited.get(entry.id)?.memoryContent ?? "",
    scheduledTasks: [], selectedScheduledTaskId: null, activeActivityEntry: null, activeDoc: null,
    activeFilePreview: null, activeSpace: null, activeIdeaId: null, lastDismissedIdea: null,
    activeGoalId: null, activeGoalFocusSubGoal: false, serverFeedback: null,
  });
}

/** Counts reads of the list, so only the latest one is taken. */
let reading = 0;

/** Take the Host's list. If the Bot on screen is no longer in use, the first one takes its place. */
export function applyRoster(bots: readonly BotRosterEntry[]): boolean {
  // A list asked for before this one is older: it must not land after it
  reading += 1;
  const primary = bots.find((bot) => bot.isPrimary);
  const drafts = primary && openDraftScope(primary, botUiStore.get(), EMPTY_BOT_DRAFT);
  if (drafts) {
    visited.clear();
    patchBotUi(drafts);
  }
  const removed = drafts ? [] : (botRosterStore.get() ?? []).filter((old) => !bots.some((bot) => bot.id === old.id));
  botRosterStore.set(bots);
  const current = bots.find((bot) => bot.id === activeBotId());
  const move = (!current || current.archived) && primary;
  if (move) switchBot(move);
  // Switching stores the old Bot's last draft. Purge it after moving, along
  // with the sessions of the deleted Bot, while keeping archived Bots intact.
  if (removed.length > 0) {
    const savedDrafts = new Map(botUiStore.get().savedDrafts);
    for (const bot of removed) {
      savedDrafts.delete(bot.mainSessionId);
      for (const side of bot.sessions ?? []) savedDrafts.delete(side.sessionId);
      for (const side of visited.get(bot.id)?.snapshot.sideThreads ?? []) savedDrafts.delete(side.sessionId);
      visited.delete(bot.id);
    }
    patchBotUi({ savedDrafts });
  }
  return Boolean(move);
}

const LAST_BOT_KEY = "qianji.bot.active";
let restored = false;

export function rememberBot(id: string): void {
  restored = true;
  try {
    window.localStorage.setItem(LAST_BOT_KEY, id);
  } catch {
    // Without storage the next start opens the first Bot.
  }
}

/** A pinned Bot is local to the UI. A removed, archived or damaged Bot must not be opened. */
function restoreLast(bots: readonly BotRosterEntry[], preferred: string): boolean {
  if (restored) return false;
  restored = true;
  const available = bots.filter((bot) => !bot.archived && bot.loadError === undefined);
  let entry = available.find((bot) => bot.id === preferred);
  if (!entry) {
    try {
      const last = window.localStorage.getItem(LAST_BOT_KEY);
      entry = available.find((bot) => bot.id === last);
    } catch {
      return false;
    }
  }
  if (!entry || entry.id === activeBotId()) return false;
  switchBot(entry);
  return true;
}

export async function refreshRoster(rpc: BotRpcClient, preferred = ""): Promise<void> {
  const read = ++reading;
  const result = await rpc.call("bot.roster.list", {}).catch(() => null);
  if (read !== reading || !Array.isArray(result?.bots)) return;
  botRosterDamageStore.set(typeof result.damaged === "string" ? result.damaged : null);
  const moved = applyRoster(result.bots);
  if (restoreLast(result.bots, preferred) || moved) await refreshBotSnapshot(rpc);
}

/** Keep the rows of the Bots that are not on screen current. */
export function subscribeBotRoster(rpc: BotRpcClient, preferred = ""): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      void refreshRoster(rpc, preferred);
    }, 120);
  };
  schedule();
  const off = [
    rpc.onNotification("bot/updated", schedule),
    rpc.onNotification("plugin/changed", schedule),
    rpc.subscribe?.(() => { if (rpc.getSnapshot().connected) schedule(); }) ?? (() => {}),
  ];
  return () => {
    clearTimeout(timer);
    for (const dispose of off) dispose();
  };
}

export function useBotRoster(): readonly BotRosterEntry[] | undefined {
  return useStoreValue(botRosterStore);
}
