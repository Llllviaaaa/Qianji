import { BOT_FEATURE_IDS, type BotActivityEntry, type BotComputerSnapshot, type BotIdeaItem, type BotSnapshotResult } from "@qianji/protocol";
import type { BotUiState } from "./botUiAtoms";

export const botFeatureIds = BOT_FEATURE_IDS;
export type BotFeature = keyof typeof botFeatureIds;
export type BotFeatureFlags = NonNullable<BotSnapshotResult["features"]>;
export type BotSnapshot = BotSnapshotResult;

export const noFeatures: BotFeatureFlags = {
  soul: false, memory: false, inbox: false, liveView: false,
  files: false, patrol: false, feed: false, ideas: false, goals: false, spaces: false, schedule: false, reflection: false,
};
const legacyFeatures: BotFeatureFlags = {
  soul: true, memory: true, inbox: true, liveView: true,
  files: true, patrol: true, feed: true, ideas: true, goals: true, spaces: true, schedule: true, reflection: true,
};

/** A legacy host predates feature flags. Once a host publishes them, a missing flag is unavailable. */
export function featuresOf(snapshot: BotSnapshot): BotFeatureFlags {
  const features = snapshot.features;
  if (features === undefined) return legacyFeatures;
  if (!features || typeof features !== "object") return noFeatures;
  return {
    files: features.files === true, patrol: features.patrol === true, feed: features.feed === true, ideas: features.ideas === true,
    goals: features.goals === true, spaces: features.spaces === true, schedule: features.schedule === true,
    reflection: features.reflection === true,
    soul: features.soul === true, memory: features.memory === true,
    inbox: features.inbox === true, liveView: features.liveView === true,
  };
}

export function featureName(pluginId: string): BotFeature | undefined {
  return (Object.keys(botFeatureIds) as BotFeature[]).find(key => botFeatureIds[key] === pluginId);
}

export function backgroundModelAvailable(f: BotFeatureFlags) {
  return f.patrol || f.reflection || f.feed || f.ideas;
}

export function viewAvailable(flags: BotFeatureFlags, view: string): boolean {
  switch (view) {
    case "library": return flags.files || flags.spaces;
    case "feed": case "ideas": case "goals": case "spaces": return flags[view];
    default: return true;
  }
}

export function heroActionAvailable(f: BotFeatureFlags, id: string) {
  switch (id) {
    case "patrol": case "run-patrol": return f.patrol;
    case "goals": case "plan-today-goals": return f.goals;
    case "briefing": case "summarize-briefing": return f.feed;
    default: return true;
  }
}

export function activityAvailable(flags: BotFeatureFlags, entry: BotActivityEntry) {
  switch (entry.kind) {
    case "scheduled": return flags.schedule;
    case "patrol": return flags.patrol;
    case "goal": return flags.goals;
    case "space": return flags.spaces;
    default: return true;
  }
}

export function ideaFeatures(item?: BotIdeaItem): BotFeature[] {
  const needed = new Set<BotFeature>(["ideas"]);
  for (const cap of item?.capabilities ?? []) {
    if (cap.kind === "space" || cap.spacePreset) needed.add("spaces");
    if (cap.kind === "doc" || cap.docPreset) needed.add("files");
    if (cap.kind === "schedule" || cap.kind === "reminder" || cap.schedulePreset) needed.add("schedule");
    if (cap.kind === "goal") needed.add("goals");
  }
  return [...needed];
}

export function ideaUnavailable(snapshot: BotSnapshot, item?: BotIdeaItem): string | null {
  const flags = featuresOf(snapshot);
  const missing = ideaFeatures(item).find(key => !flags[key]);
  switch (missing) {
    case "ideas": return "点子插件不可用";
    case "spaces": return "需要启用空间插件";
    case "files": return "需要启用文件插件";
    case "schedule": return "需要启用预定任务插件";
    case "goals": return "需要启用目标插件";
    default: return null;
  }
}

/** Drop transient screen data, keeping routing, execution and local permission settings intact. */
export function withoutLiveView(snapshot: BotComputerSnapshot): BotComputerSnapshot {
  const { latestScreenshotBase64: _image, ...computer } = snapshot;
  return {
    ...computer,
    box: { ...snapshot.box, desktopReady: false, vncUrl: null },
    handoff: { status: "idle" },
  };
}

/** A late response must not surface cached results for a feature just removed. */
export function visibleSnapshot(snapshot: BotSnapshot): BotSnapshot {
  const f = featuresOf(snapshot);
  if (Object.values(f).every(Boolean)) return snapshot;
  return {
    ...snapshot, features: f,
    ...(!f.soul ? { soulContent: "", soulUpdatedAt: "" } : {}),
    ...(!f.memory ? { learnedPreferences: [], memoryUpdatedAt: "" } : {}),
    ...(!f.inbox ? { inboxItems: [], inboxEnabled: false, inboxAddress: "" } : {}),
    ...(!f.liveView ? {
      computerStudio: snapshot.computerStudio && withoutLiveView(snapshot.computerStudio),
      virtualServer: {
        ...snapshot.virtualServer, liveViewUrl: undefined, liveViewTaskTitle: undefined, takeoverRequired: false,
        computerStudio: snapshot.virtualServer.computerStudio && withoutLiveView(snapshot.virtualServer.computerStudio),
      },
    } : {}),
    ...(!f.patrol ? {
      pacing: { ...snapshot.pacing, heartbeatEnabled: false },
      awareness: { ...snapshot.awareness, lastPatrolAt: undefined, lastPatrolSummary: undefined },
    } : {}),
    ...(!f.feed ? { feed: [], feedInstructions: undefined } : {}),
    ...(!f.ideas ? { ideaSections: [] } : {}),
    ...(!f.goals ? { goals: [], goalViewPrefs: undefined } : {}),
    ...(!f.spaces ? { spaces: [] } : {}),
    ...(!f.files ? { documents: [], media: [] } : {}),
    activityGroups: snapshot.activityGroups.map(group => ({
      ...group, items: group.items.filter(entry => activityAvailable(f, entry)),
    })).filter(group => group.items.length),
  };
}

export function taskAvailable(f: BotFeatureFlags, taskId?: string | null): boolean {
  if (taskId === "heartbeat") return f.patrol;
  return taskId ? f.schedule : f.patrol || f.schedule;
}

/** Route cleanup also runs for stale click handlers and saved modal return paths. */
export function visibleBotUi(state: BotUiState, f: BotFeatureFlags): BotUiState {
  const validPage = viewAvailable(f, state.activeView);
  const validModal = (kind: BotUiState["modal"]) => {
    if (kind === "soul" || kind === "memory") return f[kind];
    if (kind === "live-view") return f.liveView;
    if (kind === "scheduled") return taskAvailable(f, state.selectedScheduledTaskId);
    if (kind === "file-preview" || kind === "doc-preview") return f.files;
    if (kind === "space-detail") return f.spaces;
    if (kind === "activity-detail") return Boolean(state.activeActivityEntry && activityAvailable(f, state.activeActivityEntry));
    return true;
  };
  const returning = validModal(state.returnModal) ? state.returnModal : null;
  const tasks = state.scheduledTasks.filter(task => taskAvailable(f, task.isHeartbeat ? "heartbeat" : task.id));
  let savedDrafts = state.savedDrafts;
  if (!f.files && [...savedDrafts.values()].some(draft => draft.stagingCount)) {
    const reset = new Map(savedDrafts);
    for (const [id, draft] of savedDrafts) {
      if (draft.stagingCount) reset.set(id, { ...draft, stagingCount: 0 });
    }
    savedDrafts = reset;
  }
  return {
    ...state,
    savedDrafts,
    ...(!validPage ? { activeView: "chat", splitChatOpen: false } : {}),
    ...(!f.spaces ? { activeSpace: null } : {}),
    ...(!f.memory ? { memoryContent: "" } : {}),
    ...(!f.inbox && state.rightTab === "inbox" ? { rightTab: "activity" } : {}),
    ...(!f.liveView ? { liveViewTargetUrl: null } : {}),
    ...(!f.files ? { activeFilePreview: null, activeDoc: null, stagingCount: 0 } : {}),
    libSection: !f.files && f.spaces ? "spaces" : !f.spaces && f.files && state.libSection === "spaces" ? "docs" : state.libSection,
    ...(!f.ideas ? { activeIdeaId: null, lastDismissedIdea: null } : {}),
    ...(!f.goals ? { activeGoalId: null, activeGoalFocusSubGoal: false } : {}),
    modal: validModal(state.modal) ? state.modal : returning,
    returnModal: validModal(state.modal) ? returning : null,
    activeActivityEntry: validModal("activity-detail") ? state.activeActivityEntry : null,
    scheduledTasks: tasks.length === state.scheduledTasks.length ? state.scheduledTasks : tasks,
    selectedScheduledTaskId: validModal("scheduled") ? state.selectedScheduledTaskId : null,
  };
}
