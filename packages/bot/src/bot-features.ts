import { BOT_FEATURE_IDS, type BotFeatureAvailability, type BotSnapshotResult } from "@qianji/protocol";
import type { PersistedBotState } from "./defaults.ts";

export type BotFeature = keyof BotFeatureAvailability;
const featureKeys = Object.keys(BOT_FEATURE_IDS) as BotFeature[];

export function operationSignal(ms: number, lifetime?: AbortSignal): AbortSignal {
  const deadline = AbortSignal.timeout(ms);
  return lifetime ? AbortSignal.any([lifetime, deadline]) : deadline;
}

/** Abandon a non-cooperative third-party operation without publishing a late result. */
export async function untilUnmount<T>(signal: AbortSignal | undefined, operation: Promise<T>): Promise<T> {
  if (!signal) return operation;
  let cancel = () => {};
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
  });
  try {
    return await Promise.race([operation, aborted]);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

// Mark only the built-in remote implementation. A local or replacement computer_* tool must
// still pass the local GUI access gate even when a remote execution node is enabled.
export const REMOTE_GUI = Symbol("bot-remote-gui");
export function isRemoteGui(def?: { name: string; pluginId?: string }): boolean {
  return def?.name === "computer_use" && def.pluginId === BOT_FEATURE_IDS.liveView && REMOTE_GUI in def;
}

export const featureTools = new Map<string, BotFeature>([
  ["bot_request_takeover", "liveView"],
  ["box_screenshot", "liveView"],
  ["computer_use", "liveView"],
  ["bot_remember_preference", "memory"],
  ["bot_sense_apps", "patrol"],
  ["bot_present_file", "files"],
  ["copy_to_box", "files"],
  ["copy_from_box", "files"],
  ["bot_watch_process", "patrol"],
  ["bot_publish_briefing", "feed"],
  ["bot_propose_idea", "ideas"],
  ["bot_manage_goal", "goals"],
  ["bot_manage_space", "spaces"],
  ["bot_manage_schedule", "schedule"],
]);

export function isFileTransferApproval(command: string | undefined): boolean {
  return command?.startsWith("copy_to_box://") === true || command?.startsWith("copy_from_box://") === true;
}

/** A lease lasts for a single Cordis mount, never across a stop/reload. */
export class BotFeatures {
  private readonly current = new Map<BotFeature, AbortSignal>();
  private readonly standalone = new AbortController();

  constructor(readonly managed = false) {}

  mount(key: BotFeature, signal: AbortSignal): void {
    if (this.current.has(key)) throw new Error(`Duplicate Bot feature: ${key}`);
    signal.throwIfAborted();
    this.current.set(key, signal);
    signal.addEventListener("abort", () => this.current.delete(key), { once: true });
  }

  active(key: BotFeature): boolean {
    return !this.managed || this.current.has(key);
  }

  /** Keep work started by one plugin from writing to a reloaded sibling. */
  capture(): (key: BotFeature) => boolean {
    const mounted = new Map(this.current);
    return (key) => !this.managed || mounted.get(key)?.aborted === false;
  }

  require(key: BotFeature): AbortSignal {
    const signal = this.managed ? this.current.get(key) : this.standalone.signal;
    if (!signal) throw new Error(`插件 ${BOT_FEATURE_IDS[key]} 未启用`);
    return signal;
  }

  availability(): BotFeatureAvailability {
    return Object.fromEntries(featureKeys.map(key => [key, this.active(key)])) as Record<BotFeature, boolean>;
  }

  /** Filter a read-only view. Never apply these overrides to stored user data. */
  view<T extends BotSnapshotResult | PersistedBotState>(state: T): T {
    if (!this.managed) return state;
    const { patrol, feed, ideas, goals, spaces, files } = this.availability();
    return {
      ...state,
      ...(!this.active("inbox") && { inboxEnabled: false, inboxAddress: "", inboxItems: [] }),
      ...(!this.active("soul") && { soulContent: "", soulUpdatedAt: "" }),
      ...(!this.active("memory") && { learnedPreferences: [], memoryUpdatedAt: "" }),
      ...(!files && {
        documents: [], media: [],
        pendingApprovals: state.pendingApprovals.filter((item) => !isFileTransferApproval(item.commandSignature)),
      }),
      ...(!feed && { feed: [], feedInstructions: undefined }),
      ...(!ideas && { ideaSections: [] }),
      ...(!goals && { goals: [], goalViewPrefs: undefined }),
      ...(!spaces && { spaces: [] }),
      ...(!patrol && state.pacing && { pacing: { ...state.pacing, heartbeatEnabled: false } }),
      ...(!patrol && state.awareness && {
        awareness: { ...state.awareness, lastPatrolAt: undefined, lastPatrolSummary: undefined },
      }),
    };
  }

  snapshot(result: BotSnapshotResult): BotSnapshotResult {
    return this.managed ? { ...this.view(result), features: this.availability() } : result;
  }
}
