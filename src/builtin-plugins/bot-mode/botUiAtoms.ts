/**
 * Reactive UI & Snapshot state atoms for `bot-mode` (`src/builtin-plugins/bot-mode/botUiAtoms.ts`).
 */
import type {
  BotConnectorPluginKey, UnattendedPermission, Frequency, BotActivityEntry, BotDocumentItem,
  BotPluginConnectorCatalogItem, BotSnapshotResult, BotSpaceSummary, McpServerStatus,
} from "@qianji/protocol";
import { PRIMARY_BOT_ID } from "@qianji/protocol";
import { availableConnectors, connectorKeys, mountedConnectors, visibleConnectorUi } from "./botConnectorPlugins";
import { accountKeys, availableAccounts, visibleAccountUi, type AccountProvider } from "./botAccountConnectors";
import { featuresOf, visibleBotUi, visibleSnapshot, type BotFeature, type BotSnapshot } from "./botFeatures";
import type { AttachmentPayload, SessionServiceSnapshot } from "@qianji/client";
import { createReactiveStore, useStoreValue } from "@qianji/client-store";
import { FALLBACK_BOT_SNAPSHOT } from "./botFallbackData";
import { saveBotDrafts } from "./botDraftStorage";
import { readBotFolds, withBotsFolded, type BotFolds } from "./botFoldsModel";
import { createSessionView, type BotSessionView } from "./botSessionsModel";

export type BotCatalogModel = SessionServiceSnapshot["availableModels"][number];

export function toBotSessionFile(sessionId: string): string {
  const trimmed = sessionId.trim();
  if (trimmed === "") return "";
  if (trimmed.startsWith("bot-harness:")) return trimmed;
  if (trimmed.startsWith("harness:")) return `bot-harness:${trimmed.slice("harness:".length)}`;
  return `bot-harness:${trimmed}`;
}

export type BotRailView = "chat" | "feed" | "ideas" | "goals" | "library" | "spaces";
export type BotCompanionTab = "activity" | "approvals" | "identity" | "inbox";
export type BotLibrarySection = "spaces" | "docs" | "images" | "videos" | "podcasts" | "sysfiles";
export type BotExpressionId = "calm" | "happy" | "focused" | "patrol" | "curious" | "sleepy";
export type BotActionId = "idle" | "wave" | "nod" | "think" | "scan" | "celebrate";
export type BotMoodMode = "auto" | "manual";
export type BotModalKind =
  | "search"
  | "soul"
  | "memory"
  | "shortcuts"
  | "settings"
  | "live-view"
  | "doc-preview"
  | "file-preview"
  | "space-detail"
  | "report-issue"
  | "scheduled"
  | "activity-detail"
  | null;

export interface BotActiveFilePreviewTarget {
  readonly path: string;
  readonly title?: string;
  readonly description?: string;
  readonly inlineText?: string;
  readonly inlineDataBase64?: string;
  readonly inlineMimeType?: string;
  readonly sizeLabel?: string;
  readonly updatedLabel?: string;
}
export type BotSettingsTab =
  | "general"
  | "features"
  | "models"
  | "server"
  | "browser"
  | "connectors"
  | "plugins"
  | "permissions"
  | "channels"
  | "data"
  | "voice";

export interface BotScheduledSummary {
  readonly id: string;
  readonly name: string;
  readonly prompt?: string;
  readonly cwd?: string;
  readonly frequency?: Frequency;
  readonly intervalMinutes?: number;
  readonly hour?: number;
  readonly minute?: number;
  readonly weekday?: number;
  readonly runAt?: number;
  readonly permissionMode?: UnattendedPermission;
  readonly timeoutMinutes?: number;
  readonly cronOrInterval: string;
  readonly enabled: boolean;
  readonly running?: boolean;
  readonly nextRunAt?: number;
  readonly lastRunAt?: number;
  readonly lastStatus?: string;
  readonly lastMessage?: string;
  readonly isHeartbeat?: boolean;
}

export const MIN_SPLIT_CHAT_WIDTH = 340;
export const MAX_SPLIT_CHAT_WIDTH = 620;
export const DEFAULT_SPLIT_CHAT_WIDTH = 440;

export function clampSplitChatWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_SPLIT_CHAT_WIDTH;
  return Math.max(MIN_SPLIT_CHAT_WIDTH, Math.min(MAX_SPLIT_CHAT_WIDTH, Math.round(width)));
}

/** True inside the desktop shell, where Tauri commands and native file drops exist. */
export function isDesktopShell(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** `850ms` / `1.4s`, or "" when there is no duration to show. */
export function formatStepDuration(durationMs?: number): string {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) return "";
  return durationMs < 1000 ? `${Math.round(durationMs)}ms` : `${(durationMs / 1000).toFixed(1)}s`;
}

export interface BotDismissedIdeaSummary {
  readonly id: string;
  readonly title: string;
}

export interface BotDraft {
  readonly composerDraft: string;
  readonly quotedText: string | null;
  readonly composerApps: readonly string[];
  readonly composerAttachments: readonly AttachmentPayload[];
  readonly stagingCount: number;
  readonly pendingAutoSendPrompt: string | null;
  readonly sending: boolean;
  readonly sendFailed: boolean;
}

export const EMPTY_BOT_DRAFT: BotDraft = {
  composerDraft: "", quotedText: null, composerApps: [], composerAttachments: [],
  stagingCount: 0, pendingAutoSendPrompt: null, sending: false, sendFailed: false,
};

export interface BotUiState extends BotDraft {
  readonly savedDrafts: ReadonlyMap<string | null, BotDraft>;
  readonly activeView: BotRailView;
  /** Bots whose chats the sidebar folds away. */
  readonly foldedBots: BotFolds;
  readonly sessionView: BotSessionView;
  readonly activeSessionId: string | null;
  /** The group chat on the stage, in place of the Bot's chat. Opening any Bot chat or view closes it. */
  readonly activeGroupId: string | null;
  readonly rightPanelOpen: boolean;
  readonly rightTab: BotCompanionTab;
  readonly libSection: BotLibrarySection;
  readonly modal: BotModalKind;
  readonly returnModal: BotModalKind;
  readonly settingsTab: BotSettingsTab;
  readonly connectorOriginTab: BotSettingsTab | null;
  readonly modalNonce: number;
  readonly moreMenuOpen: boolean;
  readonly voiceCallActive: boolean;
  readonly scheduledExpanded: boolean;
  readonly scheduledTasks: readonly BotScheduledSummary[];
  readonly selectedScheduledTaskId: string | null;
  readonly activeActivityEntry: BotActivityEntry | null;
  readonly memoryContent: string;
  readonly serverFeedback: string | null;
  readonly serverBusy: boolean;
  readonly pendingActions: readonly string[];
  readonly activeConnectorId: string | null;
  readonly pluginConnectors: readonly BotPluginConnectorCatalogItem[];
  readonly mcpStatus: readonly McpServerStatus[];
  readonly availableModels: readonly BotCatalogModel[];
  readonly liveViewTargetUrl: string | null;
  readonly activeDoc: BotDocumentItem | null;
  readonly activeFilePreview: BotActiveFilePreviewTarget | null;
  readonly activeSpace: BotSpaceSummary | null;
  readonly splitChatOpen: boolean;
  readonly splitChatWidth: number;
  readonly activeIdeaId: string | null;
  readonly lastDismissedIdea: BotDismissedIdeaSummary | null;
  readonly activeGoalId: string | null;
  readonly activeGoalFocusSubGoal: boolean;
  readonly characterMoodMode: BotMoodMode;
  readonly characterExpression: BotExpressionId;
  readonly characterAction: BotActionId;
  readonly characterSpeech: string | null;
  readonly characterBurstNonce: number;
  readonly dismissedApprovalIds: readonly string[];
}

export const INITIAL_BOT_UI_STATE: BotUiState = {
  ...EMPTY_BOT_DRAFT, savedDrafts: new Map(),
  activeView: "chat",
  foldedBots: readBotFolds(),
  sessionView: createSessionView(),
  activeSessionId: null,
  activeGroupId: null,
  rightPanelOpen: true,
  rightTab: "activity",
  libSection: "spaces",
  modal: null,
  returnModal: null,
  settingsTab: "general",
  connectorOriginTab: null,
  modalNonce: 0,
  moreMenuOpen: false,
  voiceCallActive: false,
  scheduledExpanded: true,
  scheduledTasks: [
    {
      id: "heartbeat",
      name: "Heartbeat",
      prompt: "按设定间隔检查已连接的服务与待办事项。",
      frequency: "interval",
      intervalMinutes: 30,
      cronOrInterval: "每30分钟",
      enabled: true,
      isHeartbeat: true,
    },
  ],
  selectedScheduledTaskId: null,
  activeActivityEntry: null,
  memoryContent: "",
  serverFeedback: null,
  serverBusy: false,
  pendingActions: [],
  activeConnectorId: null,
  pluginConnectors: [],
  mcpStatus: [],
  availableModels: [],
  liveViewTargetUrl: null,
  activeDoc: null,
  activeFilePreview: null,
  activeSpace: null,
  splitChatOpen: false,
  splitChatWidth: DEFAULT_SPLIT_CHAT_WIDTH,
  activeIdeaId: null,
  lastDismissedIdea: null,
  activeGoalId: null,
  activeGoalFocusSubGoal: false,
  characterMoodMode: "auto",
  characterExpression: "calm",
  characterAction: "idle",
  characterSpeech: null,
  characterBurstNonce: 0,
  dismissedApprovalIds: [],
};

const rawUi = createReactiveStore<BotUiState>(INITIAL_BOT_UI_STATE);
const rawData = createReactiveStore<BotSnapshot>(FALLBACK_BOT_SNAPSHOT);
type Activation = BotFeature | BotConnectorPluginKey | AccountProvider;
const epochs = new Map<Activation, number>();
export function botFeatureEpoch(feature: Activation) { return epochs.get(feature) ?? 0; }
export const botUiStore: typeof rawUi = {
  ...rawUi,
  set(next) {
    const state = typeof next === "function" ? next(rawUi.get()) : next;
    const flags = featuresOf(rawData.get());
    const visible = visibleConnectorUi(Object.values(flags).every(Boolean) ? state : visibleBotUi(state, flags), rawData.get());
    const result = visibleAccountUi(visible, rawData.get(), rawUi.get());
    saveBotDrafts(rawUi.get(), result);
    rawUi.set(result);
  },
};
export const botDataStore: typeof rawData = {
  ...rawData,
  set(next) {
    const prev = rawData.get();
    const state = typeof next === "function" ? next(prev) : next;
    if (state === prev) return;
    const before = featuresOf(prev);
    const flags = featuresOf(state);
    const changed = (Object.keys(flags) as BotFeature[]).filter(key => flags[key] !== before[key]);
    for (const feature of changed) epochs.set(feature, botFeatureEpoch(feature) + 1);
    const previous = availableConnectors(prev);
    const current = availableConnectors(state);
    const adapters = connectorKeys.filter(key => previous[key] !== current[key]);
    for (const key of adapters) epochs.set(key, botFeatureEpoch(key) + 1);
    const oldAccounts = availableAccounts(prev);
    const accounts = availableAccounts(state);
    const providers = accountKeys.filter(key => oldAccounts[key] !== accounts[key]);
    for (const key of providers) epochs.set(key, botFeatureEpoch(key) + 1);
    if (changed.length || adapters.length || providers.length) {
      const ui = visibleConnectorUi(visibleBotUi(rawUi.get(), flags), state);
      const pluginConnectors = providers.length && state.connectorPlugins !== undefined
        ? ui.pluginConnectors.filter(item => !item.nativeOAuth || accounts[item.nativeOAuth]) : ui.pluginConnectors;
      rawUi.set(visibleAccountUi({ ...ui, pluginConnectors }, state, rawUi.get()));
    }
    rawData.set(visibleSnapshot(state));
    // The main chat of an added Bot goes by its session id, which a reset or a moved workspace changes.
    if (state.botId !== undefined && state.botId === prev.botId && state.mainSessionId !== prev.mainSessionId &&
      rawUi.get().activeSessionId === prev.mainSessionId) {
      rawUi.set({ ...rawUi.get(), activeSessionId: state.mainSessionId, sending: false });
    }
  },
};

/** Only the fresh bot.getSnapshot response owns availability. Mutation replies can arrive out of order. */
export function applyBotActionSnapshot(snapshot: BotSnapshot) {
  const current = botDataStore.get();
  if (snapshot.botId !== current.botId) return;
  const before = featuresOf(current);
  const flags = featuresOf(snapshot);
  if ((Object.keys(flags) as BotFeature[]).some(key => before[key] !== flags[key])) return;
  const connectors = mountedConnectors(current);
  const next = mountedConnectors(snapshot);
  if (connectorKeys.some(key => connectors[key] !== next[key])) return;
  const accounts = availableAccounts(current);
  const received = availableAccounts(snapshot);
  if (accountKeys.some(key => accounts[key] !== received[key])) return;
  botDataStore.set({ ...snapshot, features: current.features, connectorPlugins: current.connectorPlugins });
}

export function useBotUiState(): BotUiState {
  return useStoreValue(botUiStore);
}

export function useBotSnapshot(): BotSnapshot {
  return useStoreValue(botDataStore);
}

function switchDraft(prev: BotUiState, target: string | null | undefined): Partial<BotUiState> {
  if (target === undefined || target === prev.activeSessionId) return {};
  const savedDrafts = new Map(prev.savedDrafts);
  const { composerDraft, quotedText, composerApps, composerAttachments, stagingCount,
    pendingAutoSendPrompt, sending, sendFailed } = prev;
  savedDrafts.set(prev.activeSessionId, { composerDraft, quotedText, composerApps,
    composerAttachments, stagingCount, pendingAutoSendPrompt, sending, sendFailed });
  const next = savedDrafts.get(target) ?? EMPTY_BOT_DRAFT;
  savedDrafts.delete(target);
  return { ...next, savedDrafts };
}

// Uploads and sends can finish after switching chats. Never apply them to the new chat.
export function updateBotDraft(session: string | null, update: (draft: BotDraft) => Partial<BotDraft>): void {
  botUiStore.set((prev) => {
    if (session === prev.activeSessionId) return { ...prev, ...update(prev) };
    const draft = prev.savedDrafts.get(session);
    if (!draft) return prev;
    const savedDrafts = new Map(prev.savedDrafts);
    savedDrafts.set(session, { ...draft, ...update(draft) });
    return { ...prev, savedDrafts };
  });
}

/**
 * The key of the current Bot's main chat: `null` for the first Bot, the session
 * id for the others. Drafts, uploads and sends keyed by it cannot reach another Bot.
 */
export function mainChatKey(): string | null {
  const { botId, mainSessionId } = botDataStore.get();
  return botId === undefined ? null : mainSessionId;
}

/** The main chat's draft, whether or not that chat is on screen. */
export function mainChatDraft(ui: BotUiState): BotDraft | undefined {
  const key = mainChatKey();
  return ui.activeSessionId === key ? ui : ui.savedDrafts.get(key);
}

/** Folds or opens these Bots' chats in the sidebar. */
export function foldBots(ids: readonly string[], folded: boolean): void {
  botUiStore.set((prev) => ({ ...prev, foldedBots: withBotsFolded(prev.foldedBots, ids, folded) }));
}

/** Opens the chats of the Bot on screen, so the chat about to be shown is listed. */
export function revealCurrentBotChats(): void {
  const id = botDataStore.get().botId ?? PRIMARY_BOT_ID;
  if (botUiStore.get().foldedBots[id]) foldBots([id], false);
}

export function patchBotUi(patch: Partial<BotUiState>): void {
  const isMain = patch.activeSessionId === null || patch.activeSessionId === botDataStore.get().mainSessionId;
  const activeSessionId = isMain ? mainChatKey() : patch.activeSessionId;
  botUiStore.set((prev) => ({
    ...prev,
    ...switchDraft(prev, activeSessionId),
    ...patch,
    ...(activeSessionId !== undefined ? { activeSessionId } : {}),
    ...((patch.activeSessionId !== undefined || patch.activeView !== undefined) && patch.activeGroupId === undefined
      ? { activeGroupId: null }
      : {}),
    ...(patch.splitChatWidth !== undefined
      ? { splitChatWidth: clampSplitChatWidth(patch.splitChatWidth) }
      : {}),
  }));
}

export function formatVirtualServerStatus(
  vs: BotSnapshotResult["virtualServer"],
): { readonly label: string; readonly dotColor: string } {
  if (vs.mode === "remote") {
    const online = vs.lifecycle === "running" || vs.remote.initialized;
    return {
      label: online ? "远程执行节点 · 已连接" : "远程执行节点 · 未连接",
      dotColor: online ? "var(--qj-status-success)" : "var(--qj-text-muted)",
    };
  }
  const unsandboxed =
    vs.computerStudio?.localComputer.sandboxMode === "unsandboxed" ||
    vs.local.engine === "host-unsandboxed";
  return {
    label: unsandboxed ? "本地电脑（无沙箱） · 已连接" : "本地电脑（沙箱） · 已连接",
    dotColor: "var(--qj-status-success)",
  };
}
