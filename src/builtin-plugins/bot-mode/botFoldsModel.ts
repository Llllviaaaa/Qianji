/**
 * Which Bots have their chats folded away in the sidebar, as Orca folds them. A Bot is open
 * unless it is listed here; the set survives a restart.
 */

export type BotFolds = Readonly<Record<string, true>>;

const FOLDS_STORAGE_KEY = "qianji.bot.folded";

export function readBotFolds(): BotFolds {
  try {
    const raw = window.localStorage.getItem(FOLDS_STORAGE_KEY);
    const parsed: unknown = raw === null ? null : JSON.parse(raw);
    if (!Array.isArray(parsed)) return {};
    return Object.fromEntries(parsed.filter((id): id is string => typeof id === "string").map((id) => [id, true as const]));
  } catch {
    // No storage, or damaged content: every Bot starts open.
    return {};
  }
}

function saveBotFolds(folds: BotFolds): void {
  try {
    window.localStorage.setItem(FOLDS_STORAGE_KEY, JSON.stringify(Object.keys(folds)));
  } catch {
    // The folds then reset on the next launch.
  }
}

/** Folds or opens the given Bots, and saves the result. */
export function withBotsFolded(folds: BotFolds, ids: readonly string[], folded: boolean): BotFolds {
  const next: Record<string, true> = { ...folds };
  for (const id of ids) {
    if (folded) next[id] = true;
    else delete next[id];
  }
  saveBotFolds(next);
  return next;
}

/** True when there is something to fold and all of it is folded. */
export function allBotsFolded(folds: BotFolds, ids: readonly string[]): boolean {
  return ids.length > 0 && ids.every((id) => folds[id] === true);
}
