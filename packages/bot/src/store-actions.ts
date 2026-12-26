/**
 * State mutation & permission helpers for `BotStateStore` (`store-actions.ts`).
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { deleteSpaceDocument } from "./space-documents.ts";
import type {
  BotActivityEntry,
  BotComputerStudioSnapshot,
  BotConnectorsConfig,
  BotHandoffCompleteParams,
  BotSideThreadInfo,
  BotSnapshotResult,
} from "@qianji/protocol";
import { buildConnectorSummaryItems } from "./connectors/legacy-profiles.ts";
import type { Session, Sessions } from "@qianji/session";
import {
  buildDefaultAwareness,
  buildDefaultBotState,
  buildDefaultConnectorsConfig,
  buildDefaultGoalViewPrefs,
  buildDefaultPacingConfig,
  DEFAULT_FEED_INSTRUCTIONS,
  normalizeAvatarPreset,
  type PersistedBotState,
} from "./defaults.ts";
import {
  appendActivityRecord,
  createSpaceRecord,
} from "./store-discovery.ts";
import { regroupAndSanitizeActivities } from "./store-activity-helpers.ts";
import { reconcileBotDiscoveryState } from "./store-ideas.ts";

export { appendActivityRecord, createSpaceRecord };
import {
  applyBotConfigOverlay,
  extractLearnedPreferencesFromMemory,
  scanBotWorkspaceArtifacts,
  type BotStoreConfig,
} from "./workspace-scanner.ts";
import {
  resolveBotApprovalRecord,
  retireBotApprovalsRecord,
  sanitizeApprovalHistory,
} from "./store-approvals.ts";
import { formatClock, formatFeedRelativeTime, isRecord } from "@qianji/protocol";

export { resolveBotApprovalRecord, retireBotApprovalsRecord };

export async function ensureMainBotSession(
  sessions: Sessions,
  botWorkspaceDir: string,
  botSessionIds: Set<string>,
  existingId?: string,
  defaultModel?: () => { provider: string; model: string } | undefined,
): Promise<Session> {
  let sess = existingId ? await sessions.get(existingId) : undefined;
  if (sess === undefined) {
    sess = sessions.create({ cwd: botWorkspaceDir, side: true });
    sess.append("label", { title: "主聊天" });
  }
  botSessionIds.add(sess.id);
  ensureBotFullAccessPermission(sess);
  if (sess.state().model === undefined) {
    const chosen = defaultModel?.();
    if (chosen && chosen.provider && chosen.model) {
      sess.setModel({ provider: chosen.provider, model: chosen.model });
    }
  }
  return sess;
}

function readSavedBotState(path: string): PersistedBotState | undefined {
  let text: string;
  try { text = readFileSync(path, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { throw new Error("无法解析分身数据，已保留原始 state.json"); }
  // Preserve the existing v1 upgrade path. Never initialize over a newer or damaged state.
  if (isRecord(value) && value.version === 1) return;
  if (!isRecord(value) || value.version !== 2 || typeof value.mainSessionId !== "string") {
    throw new Error("无法识别分身数据版本，已保留原始 state.json");
  }
  return dropChannelFields(value as unknown as PersistedBotState);
}

/**
 * Earlier versions let a side chat be a channel with a group, a colour and standing instructions.
 * Every side chat is now a session under its Bot, so those fields are dropped when read.
 */
function dropChannelFields(state: PersistedBotState): PersistedBotState {
  const legacy = state as PersistedBotState & { sideGroups?: unknown };
  delete legacy.sideGroups;
  for (const thread of state.sideThreads ?? []) {
    const old = thread as typeof thread & Record<"kind" | "instructions" | "color" | "groupId", unknown>;
    delete old.kind;
    delete old.instructions;
    delete old.color;
    delete old.groupId;
  }
  return state;
}

export async function loadOrCreatePersistedBotState(params: {
  stateFile: string;
  current?: PersistedBotState;
  sessions: Sessions;
  botWorkspaceDir: string;
  botSessionIds: Set<string>;
  config: BotStoreConfig;
  /** Attach what the Bot shares with others before anything reads the state. */
  adopt?: (state: PersistedBotState) => PersistedBotState;
}): Promise<PersistedBotState> {
  const { stateFile, sessions, botWorkspaceDir, botSessionIds, config } = params;
  const fallbackModel = () => config.defaultModel?.();
  const { current, adopt = (state) => state } = params;
  if (current) {
    const session = await ensureMainBotSession(sessions, botWorkspaceDir, botSessionIds, current.mainSessionId,
      () => current.modelConfig?.primary ?? fallbackModel());
    current.mainSessionId = session.id;
    return current;
  }

  const saved = readSavedBotState(stateFile);
  if (saved) {
    const parsed = adopt(saved);
    const resolveModel = () => parsed.modelConfig?.primary ?? fallbackModel();
    parsed.connectorConfigs = ensureBotWorkspaceDefaults(parsed.connectorConfigs ?? buildDefaultConnectorsConfig());
    const mainSession = await ensureMainBotSession(sessions, botWorkspaceDir, botSessionIds, parsed.mainSessionId, resolveModel);
    parsed.mainSessionId = mainSession.id;
    // An avatar saved by an earlier version (three characters) becomes the coat that came closest.
    parsed.profile.avatarPreset = normalizeAvatarPreset(parsed.profile.avatarPreset);
    reconcileBotDiscoveryState(parsed);
    sanitizeApprovalHistory(parsed);
    parsed.activityGroups = regroupAndSanitizeActivities(parsed.activityGroups ?? []);
    parsed.virtualServer.local.sharedFolders = (parsed.virtualServer.local.sharedFolders ?? []).filter(
      (f) => f.path.toLowerCase() !== botWorkspaceDir.toLowerCase(),
    );
    for (const side of parsed.sideThreads ?? []) {
      botSessionIds.add(side.sessionId);
      const s = await sessions.get(side.sessionId).catch(() => undefined);
      if (s !== undefined) {
        ensureBotFullAccessPermission(s);
        if (s.state().model === undefined) {
          const chosen = resolveModel();
          if (chosen && chosen.provider && chosen.model) s.setModel({ provider: chosen.provider, model: chosen.model });
        }
      }
    }
    applyBotConfigOverlay(parsed, config);
    return parsed;
  }
  const mainSession = await ensureMainBotSession(sessions, botWorkspaceDir, botSessionIds, undefined, fallbackModel);
  const fresh = adopt(buildDefaultBotState({
    mainSessionId: mainSession.id,
    defaultCwd: botWorkspaceDir,
    displayName: config.displayName,
    avatarPreset: config.avatarPreset,
  }));
  applyBotConfigOverlay(fresh, config);
  return fresh;
}

export function ensureBotFullAccessPermission(session: Session): void {
  for (let i = session.events.length - 1; i >= 0; i -= 1) {
    const ev = session.events[i];
    if (ev?.type === "custom" && ev.data && (ev.data as { ns?: string }).ns === "qianji-permissions") {
      const payload = (ev.data as { data?: { permission?: string; agentMode?: string } }).data;
      if (payload?.permission === "full-access" && payload.agentMode === "agent") return;
      break;
    }
  }
  session.append("custom", { ns: "qianji-permissions", data: { permission: "full-access", agentMode: "agent" } });
}

export function createSideChatRecord(params: {
  sessions: Sessions;
  st: PersistedBotState;
  botWorkspaceDir: string;
  botSessionIds: Set<string>;
  defaultModel?: { provider: string; model: string };
  title?: string;
}): BotSideThreadInfo {
  const { sessions, st, botWorkspaceDir, botSessionIds, defaultModel, title } = params;
  const session = sessions.create({ cwd: botWorkspaceDir, side: true });
  ensureBotFullAccessPermission(session);
  if (defaultModel?.provider && defaultModel?.model) {
    session.setModel({ provider: defaultModel.provider, model: defaultModel.model });
  }
  botSessionIds.add(session.id);
  const resolvedTitle = title?.trim() || `新会话 · ${formatClock()}`;
  session.append("label", { title: resolvedTitle });
  const info: BotSideThreadInfo = {
    id: `side-${randomUUID().slice(0, 8)}`,
    sessionId: session.id,
    sessionFile: `bot-harness:${session.id}`,
    title: resolvedTitle,
    updatedAt: Date.now(),
  };
  st.sideThreads.unshift(info);
  return info;
}

export async function deleteSideChatRecord(
  sessions: Sessions,
  st: PersistedBotState,
  botSessionIds: Set<string>,
  id: string,
): Promise<void> {
  const target = st.sideThreads.find((item) => item.id === id || item.sessionId === id);
  st.sideThreads = st.sideThreads.filter((item) => item.id !== id && item.sessionId !== id);
  if (target !== undefined) {
    botSessionIds.delete(target.sessionId);
    await sessions.delete(target.sessionId).catch(() => false);
  }
}

export function deleteSpaceRecord(st: PersistedBotState, botWorkspaceDir: string, id: string): void {
  if (!st.spaces.some(space => space.id === id)) throw new Error("未找到要删除的空间");
  deleteSpaceDocument(botWorkspaceDir, id);
  st.spaces = st.spaces.filter(space => space.id !== id);
}

export function ensureBotWorkspaceDefaults(cfg: BotConnectorsConfig): BotConnectorsConfig {
  const defaults = buildDefaultConnectorsConfig();
  return {
    ...defaults,
    ...cfg,
    email: { ...defaults.email, ...cfg.email },
    calendar: { ...defaults.calendar, ...cfg.calendar },
    processSensor: { ...defaults.processSensor, ...cfg.processSensor },
    meetingsIm: { ...defaults.meetingsIm, ...cfg.meetingsIm },
    github: { ...(defaults.github ?? { enabled: false, permission: "read-only", watchedRepos: [] }), ...cfg.github },
    notion: { ...(defaults.notion ?? { enabled: false, permission: "read-only", parentPageId: "" }), ...cfg.notion },
    slack: { ...(defaults.slack ?? { enabled: false, permission: "ask-write", channelLabel: "" }), ...cfg.slack },
    customWebhook: {
      ...(defaults.customWebhook ?? { enabled: false, permission: "ask-write", label: "Zapier / 自定义 Webhook", endpointUrl: "" }),
      ...cfg.customWebhook,
    },
  };
}

export function buildBotSnapshotResult(params: {
  includeFiles?: boolean;
  st: PersistedBotState;
  botWorkspaceDir: string;
  memoryFile?: string;
  soulContent: string;
  memoryUpdatedAt: string;
  defaultModel?: { provider: string; model: string };
  computerStudio?: BotComputerStudioSnapshot;
}): BotSnapshotResult {
  const { st, botWorkspaceDir, memoryFile, soulContent, memoryUpdatedAt, defaultModel, computerStudio } = params;
  const scanned = params.includeFiles === false ? { documents: [], media: [] } : scanBotWorkspaceArtifacts(botWorkspaceDir);
  const memPrefs = memoryFile ? extractLearnedPreferencesFromMemory(memoryFile) : [];
  const normalizedCfg = ensureBotWorkspaceDefaults(st.connectorConfigs ?? buildDefaultConnectorsConfig());
  const virtualServer = computerStudio
    ? { ...st.virtualServer, takeoverRequired: computerStudio.handoff.status !== "idle", computerStudio }
    : st.virtualServer;
  return {
    mainSessionId: st.mainSessionId,
    mainSessionFile: `bot-harness:${st.mainSessionId}`,
    botCwd: botWorkspaceDir,
    customBotCwd: st.customWorkspaceDir ?? "",
    profile: st.profile,
    sideThreads: st.sideThreads.map((t) => ({
      ...t,
      sessionFile: t.sessionFile.startsWith("bot-harness:") ? t.sessionFile : `bot-harness:${t.sessionId}`,
    })),
    soulContent,
    soulUpdatedAt: st.soulUpdatedAt,
    memoryUpdatedAt,
    learnedPreferences: memPrefs.length > 0 ? memPrefs : st.learnedPreferences,
    activityGroups: regroupAndSanitizeActivities(st.activityGroups ?? []),
    pendingApprovals: st.pendingApprovals,
    recentApprovals: st.recentApprovals,
    feed: st.feed.map((item) => ({
      ...item,
      timeLabel: formatFeedRelativeTime(item.createdAt),
    })),
    feedInstructions: st.feedInstructions ?? DEFAULT_FEED_INSTRUCTIONS,
    ideaSections: st.ideaSections,
    goals: st.goals,
    goalViewPrefs: st.goalViewPrefs ?? buildDefaultGoalViewPrefs(),
    spaces: st.spaces.map(space => ({ ...space, updatedLabel: formatFeedRelativeTime(space.updatedAt, "时间未知") })),
    documents: scanned.documents,
    media: scanned.media,
    inboxEnabled: st.inboxEnabled,
    inboxAddress: st.inboxAddress,
    inboxItems: st.inboxItems,
    connectors: buildConnectorSummaryItems(normalizedCfg),
    modelConfig: st.modelConfig ?? {},
    ...(defaultModel?.provider && defaultModel?.model ? { defaultModel } : {}),
    pacing: st.pacing ?? buildDefaultPacingConfig(),
    connectorConfigs: normalizedCfg,
    awareness: st.awareness ?? buildDefaultAwareness(),
    virtualServer,
    ...(computerStudio ? { computerStudio } : {}),
    embeddedTasks: st.embeddedTasks,
  };
}

export const ZERO_USAGE = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
export const SYNTHETIC_BOT_MODEL = { provider: "qianji", model: "bot-companion" };

export async function syncBotSessionsModel(
  sessions: Sessions,
  st: PersistedBotState,
  targetModel: { provider: string; model: string } | undefined,
  includeSideThreads: boolean,
): Promise<void> {
  if (!targetModel?.provider || !targetModel.model) return;
  const mainSess = await sessions.get(st.mainSessionId).catch(() => undefined);
  mainSess?.setModel(targetModel);
  if (includeSideThreads) {
    for (const side of st.sideThreads) {
      if (side.status === "running") continue;
      const sideSess = await sessions.get(side.sessionId).catch(() => undefined);
      sideSess?.setModel(targetModel);
    }
  }
}

export async function completeBotHandoffRecord(
  sessions: Sessions,
  st: PersistedBotState,
  params: BotHandoffCompleteParams,
): Promise<BotActivityEntry> {
  if (params.mainSessionId && st.mainSessionId !== params.mainSessionId) {
    throw new Error("分身主会话已变更，请重新发起交接");
  }
  const targetId = params.returnSessionId ?? st.mainSessionId;
  const side = st.sideThreads.find(thread => thread.sessionId === targetId);
  if (targetId !== st.mainSessionId && !side) throw new Error("原会话已不存在，未回传到其他会话");
  const session = await sessions.get(targetId);
  if (!session) throw new Error(side ? "找不到原分身会话" : "找不到分身主会话，请重新连接后重试");
  if (!params.summary.trim()) throw new Error("请填写回传内容");
  const deliveryId = params.requestId ? "handoff:" + params.requestId : undefined;
  const text = "Agent 工作台已完成接力回传：" + params.summary;
  // The event and its key share a single JSONL append. If the process stopped
  // before saving the activity, a retry can safely repair just that record.
  const prior = deliveryId && session.events.find(e => e.type === "assistant" && e.data.deliveryId === deliveryId);
  let seq: number;
  if (prior && prior.type === "assistant") {
    seq = prior.seq;
    const first = prior.data.content[0];
    if (first?.type !== "text" || first.text !== text) throw new Error("这次回传已保存，请核对原消息");
  } else {
    seq = session.append("assistant", {
      ...(deliveryId ? { deliveryId } : {}),
      content: [{ type: "text", text }],
      model: SYNTHETIC_BOT_MODEL,
      usage: ZERO_USAGE,
      stop: "stop",
    }).seq;
  }
  await session.flush();
  if (side) {
    if (!st.sideThreads.includes(side)) throw new Error("原会话已变更，请核对回传结果");
    if (!prior) {
      side.snippet = params.summary.slice(0, 120);
      side.updatedAt = Date.now();
    }
  }
  if (deliveryId) {
    for (const group of st.activityGroups) {
      const saved = group.items.find(item => item.id === deliveryId);
      if (saved) return saved;
    }
  }
  return appendActivityRecord(st, {
    ...(deliveryId ? { id: deliveryId } : {}),
    sessionId: targetId,
    messageSeq: seq,
    kind: "system",
    statusTitle: "已回传",
    finishMessage: params.summary,
    title: params.title?.trim() || "完成 Agent 工作台接力回传",
    description: params.summary,
  });
}
