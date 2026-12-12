/**
 * Reactive UI & Snapshot state atoms for `bot-mode` (`src/builtin-plugins/bot-mode/botUiAtoms.ts`).
 */
import type {
  BotConnectorPluginKey, UnattendedPermission, Frequency, BotActivityEntry, BotDocumentItem,
  BotPluginConnectorCatalogItem, BotSnapshotResult, BotSpaceSummary, McpServerStatus,
} from "@qianji/protocol";
import { availableConnectors, connectorKeys, mountedConnectors, visibleConnectorUi } from "./botConnectorPlugins";
import { accountKeys, availableAccounts, visibleAccountUi, type AccountProvider } from "./botAccountConnectors";
import { featuresOf, visibleBotUi, visibleSnapshot, type BotFeature, type BotSnapshot } from "./botFeatures";
import type { AttachmentPayload, SessionServiceSnapshot } from "@qianji/client";
import { createReactiveStore, useStoreValue } from "@qianji/client-store";
import { FALLBACK_BOT_SNAPSHOT } from "./botFallbackData";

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
  | "vault"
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
  readonly chatDrawerOpen: boolean;
  readonly chatDrawerPinned: boolean;
  readonly chatDrawerShowArchived: boolean;
  readonly chatDrawerWidth: number;
  readonly activeSessionId: string | null;
  readonly rightPanelOpen: boolean;
  readonly rightTab: BotCompanionTab;
  readonly libSection: BotLibrarySection;
  readonly modal: BotModalKind;
  readonly returnModal: BotModalKind;
  readonly settingsTab: BotSettingsTab;
  readonly settingsPageMode: boolean;
  readonly connectorOriginTab: BotSettingsTab | null;
  readonly suspendedForHostSettings: boolean;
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
  chatDrawerOpen: false,
  chatDrawerPinned: false,
  chatDrawerShowArchived: false,
  chatDrawerWidth: 256,
  activeSessionId: null,
  rightPanelOpen: true,
  rightTab: "activity",
  libSection: "spaces",
  modal: null,
  returnModal: null,
  settingsTab: "general",
  settingsPageMode: false,
  connectorOriginTab: null,
  suspendedForHostSettings: false,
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
    rawUi.set(visibleAccountUi(visible, rawData.get(), rawUi.get()));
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
  },
};

/** Only the fresh bot.getSnapshot response owns availability. Mutation replies can arrive out of order. */
export function applyBotActionSnapshot(snapshot: BotSnapshot) {
  const current = botDataStore.get();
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

export function patchBotUi(patch: Partial<BotUiState>): void {
  const activeSessionId = patch.activeSessionId === botDataStore.get().mainSessionId ? null : patch.activeSessionId;
  botUiStore.set((prev) => ({
    ...prev,
    ...switchDraft(prev, activeSessionId),
    ...patch,
    ...(activeSessionId !== undefined ? { activeSessionId } : {}),
    ...(patch.splitChatWidth !== undefined
      ? { splitChatWidth: clampSplitChatWidth(patch.splitChatWidth) }
      : {}),
  }));
}

export function openBotModal(
  modal: Exclude<BotModalKind, null>,
  settingsTab?: BotSettingsTab,
  options?: { readonly returnToCurrent?: boolean },
): void {
  botUiStore.set((prev) => ({
    ...prev,
    modal,
    returnModal:
      options?.returnToCurrent === true && prev.modal !== null && prev.modal !== modal
        ? prev.modal
        : null,
    moreMenuOpen: false,
    serverFeedback: null,
    suspendedForHostSettings: false,
    ...(modal === "settings" ? { activeConnectorId: null, connectorOriginTab: null } : {}),
    modalNonce: prev.modalNonce + 1,
    ...(settingsTab !== undefined ? { settingsTab } : {}),
  }));
}

export function closeActiveBotModal(): void {
  botUiStore.set((prev) => {
    if (prev.returnModal !== null && prev.returnModal !== prev.modal) {
      return {
        ...prev,
        modal: prev.returnModal,
        returnModal: null,
      };
    }
    return {
      ...prev,
      modal: null,
      returnModal: null,
      connectorOriginTab: null,
    };
  });
}

export function openBotScheduledModal(
  taskId?: string | null,
  options?: { readonly returnToCurrent?: boolean },
): void {
  botUiStore.set((prev) => ({
    ...prev,
    modal: "scheduled",
    returnModal:
      options?.returnToCurrent === true && prev.modal !== null && prev.modal !== "scheduled"
        ? prev.modal
        : null,
    selectedScheduledTaskId: taskId ?? null,
    moreMenuOpen: false,
    suspendedForHostSettings: false,
    modalNonce: prev.modalNonce + 1,
  }));
}

export function openBotActivityDetail(entry: BotActivityEntry): void {
  botUiStore.set((prev) => ({
    ...prev,
    modal: "activity-detail",
    returnModal: null,
    activeActivityEntry: entry,
    moreMenuOpen: false,
    modalNonce: prev.modalNonce + 1,
  }));
}

export function openBotConnector(
  connectorId: string | null,
  originTab?: BotSettingsTab | null,
): void {
  botUiStore.set((prev) => ({
    ...prev,
    modal: "settings",
    returnModal: null,
    settingsTab: "connectors",
    activeConnectorId: connectorId,
    connectorOriginTab: originTab ?? null,
    moreMenuOpen: false,
    serverFeedback: null,
    suspendedForHostSettings: false,
    modalNonce: prev.modalNonce + 1,
  }));
}

export function openBotLiveView(
  targetUrl?: string,
  options?: { readonly returnToCurrent?: boolean },
): void {
  botUiStore.set((prev) => ({
    ...prev,
    modal: "live-view",
    returnModal:
      options?.returnToCurrent === true && prev.modal !== null && prev.modal !== "live-view"
        ? prev.modal
        : null,
    liveViewTargetUrl: targetUrl?.trim() ? targetUrl.trim() : null,
    moreMenuOpen: false,
    suspendedForHostSettings: false,
    modalNonce: prev.modalNonce + 1,
  }));
}

export function openBotFilePreview(
  target: BotActiveFilePreviewTarget,
  options?: { readonly returnToCurrent?: boolean },
): void {
  botUiStore.set((prev) => ({
    ...prev,
    modal: "file-preview",
    returnModal:
      options?.returnToCurrent === true && prev.modal !== null && prev.modal !== "file-preview"
        ? prev.modal
        : null,
    activeFilePreview: target,
    moreMenuOpen: false,
    suspendedForHostSettings: false,
    modalNonce: prev.modalNonce + 1,
  }));
}

export function openHostSettingsFromBot(
  navigationService: { openSettings(page?: string): void } | undefined,
  page: string,
): void {
  if (!navigationService) return;
  const fromBotSettings = botUiStore.get().modal === "settings";
  if (fromBotSettings) {
    patchBotUi({ modal: null, returnModal: null, suspendedForHostSettings: true });
  }
  navigationService.openSettings(page);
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
