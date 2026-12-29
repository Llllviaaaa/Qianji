/**
 * Reactive UI & Host RPC store for the built-in `bot-mode` client plugin.
 */
import { useCallback } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { featuresOf } from "./botFeatures";
import { resetBotDrafts } from "./botDraftStorage";
import { isConnectorKey } from "./botConnectorPlugins";
import { useFeatureRpc, refreshBotSnapshot, refreshBotConnectorCatalog } from "./botFeatureRpc";
import { useBotRpcService, useFrontendService } from "@qianji/client";
import type {
  BotServerConfigParams,
  BotAvatarPresetId,
  BotConnectorTestKind,
  BotSideChatUpdateParams,
  BotServerActionKind,
  BotTaskHandoffPayload,
} from "@qianji/protocol";
import {
  syncBotScheduledTasks,
} from "./botScheduleStore";
import { useBotDiscoveryActions } from "./botDiscoveryActions";
import { useBotMutation } from "./botMutation";
import { applyBotActionSnapshot, botDataStore, botFeatureEpoch, botUiStore, patchBotUi, revealCurrentBotChats, EMPTY_BOT_DRAFT } from "./botUiAtoms";

export { DEFAULT_FEED_INSTRUCTIONS, FALLBACK_BOT_SNAPSHOT } from "./botFallbackData";
export * from "./botUiAtoms";
export * from "./botUiModals";
export {
  discussInBot,
  formatFeedEditionLabel,
  formatFeedExactTimestamp,
  formatIdeaCapabilitiesBadge,
  groupCompletedGoalsByMonth,
  groupGoalTimelineByDate,
  isDiscoverySplitEligible,
  sortActiveGoals,
  startInBotNow,
} from "./botDiscoveryActions";
export {
  formatBotScheduleCadence,
  formatRelativeNextRun,
  parseNaturalScheduleInput,
  useBotScheduleManager,
  type BotScheduleFrequency,
  type BotScheduleSaveDraft,
  type NaturalScheduleParseResult,
} from "./botScheduleStore";

export function useBotController(ctx?: Context) {
  const rpcService = useFeatureRpc(useBotRpcService(ctx));
  const navigationService = useFrontendService("navigationService", ctx);
  const workbenchService = useFrontendService("workbenchService", ctx);
  const workspaceService = useFrontendService("workspaceService", ctx);

  const refresh = useCallback(async () => {
    if (rpcService === undefined) return;
    try {
      const snap = await refreshBotSnapshot(rpcService);
      if (!snap) return;
      const scheduleEpoch = botFeatureEpoch("schedule");
      const memoryEpoch = botFeatureEpoch("memory");
      const [memRes, schedRes, , mcpRes, provRes] = await Promise.all([
        featuresOf(snap).memory ? rpcService.call("bot.memory.get", {}).catch(() => null) : null,
        featuresOf(snap).schedule ? rpcService.call("schedule.list", {}).catch(() => null) : null,
        refreshBotConnectorCatalog(rpcService),
        rpcService.call("mcp.status", {}).catch(() => null),
        rpcService.call("provider.list", {}).catch(() => null),
      ]);
      const availableModels = Array.isArray(provRes?.providers)
        ? (
            await Promise.all(
              provRes.providers.map(async (provider) => {
                const listRes = await rpcService
                  .call("model.list", { provider: provider.id })
                  .catch(() => null);
                return (listRes?.models ?? []).map((model) => ({
                  id: model.id,
                  name: model.name || model.id,
                  provider: provider.id,
                  ...(model.reasoning !== undefined ? { reasoning: model.reasoning } : {}),
                  ...(model.contextWindow !== undefined ? { contextWindow: model.contextWindow } : {}),
                }));
              }),
            )
          ).flat()
        : undefined;
      patchBotUi({
        ...(memoryEpoch === botFeatureEpoch("memory") && memRes && typeof memRes.content === "string" ? { memoryContent: memRes.content } : {}),
        ...(Array.isArray(mcpRes?.servers) ? { mcpStatus: mcpRes.servers } : {}),
        ...(availableModels !== undefined ? { availableModels } : {}),
      });
      if (scheduleEpoch === botFeatureEpoch("schedule")) syncBotScheduledTasks(schedRes?.tasks);
    } catch {
      // Offline before Host finishes connecting.
    }
  }, [rpcService]);

  const mutate = useBotMutation(navigationService);
  const updateProfile = useCallback(
    async (input: { displayName?: string; avatarPreset?: BotAvatarPresetId; customAvatarDataUrl?: string }) => {
      const res = await mutate("保存分身资料", () => rpcService?.call("bot.updateProfile", input), (r) => !!r.profile);
      if (res) botDataStore.set((prev) => ({ ...prev, profile: res.profile }));
      return !!res;
    }, [mutate, rpcService],
  );

  const createSideChat = useCallback(
    async (title?: string, quotedText?: string) => {
      const timeStr = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
      const label = title?.trim() || `新会话 · ${timeStr}`;
      const res = await mutate("新建会话", () => rpcService?.call("bot.sideChat.create", {
        title: label,
      }), (r) => !!r.thread?.sessionId, "new-side");
      if (!res) return;
      revealCurrentBotChats();
      patchBotUi({ activeSessionId: res.thread.sessionId, quotedText: quotedText ?? null, activeView: "chat" });
      await refresh();
      return res.thread;
    }, [mutate, refresh, rpcService],
  );

  const updateSideChat = useCallback(
    async (id: string, patch: Omit<BotSideChatUpdateParams, "id">) => {
      const res = await mutate("更新会话", () => rpcService?.call("bot.sideChat.update", { id, ...patch }), (r) => !!r.thread);
      if (res) await refresh();
    }, [mutate, refresh, rpcService],
  );

  const deleteSideChat = useCallback(
    async (id: string) => {
      const target = botDataStore.get().sideThreads.find((t) => t.id === id);
      const res = await mutate("删除旁聊", () => rpcService?.call("bot.sideChat.delete", { id }), (r) => r.ok);
      if (!res) return;
      if (target) {
        if (botUiStore.get().activeSessionId === target.sessionId) patchBotUi({ activeSessionId: null });
        const savedDrafts = new Map(botUiStore.get().savedDrafts);
        savedDrafts.delete(target.sessionId);
        patchBotUi({ savedDrafts });
      }
      await refresh();
    }, [mutate, refresh, rpcService],
  );

  const resolveApproval = useCallback(
    async (id: string, decision: "approved" | "denied") => {
      const res = await mutate("审核结果", () => rpcService?.call("bot.approvals.resolve", { id, decision }),
        (r) => r.resolved?.id === id && r.resolved.decision === decision, "approval:" + id);
      if (!res) return;
      botDataStore.set((prev) => ({
        ...prev, pendingApprovals: prev.pendingApprovals.filter((a) => a.id !== id),
      }));
      const closed = res.resolved.timeLabel === "已关闭";
      navigationService?.showToast(closed ? "已关闭，请核对发送记录" : decision === "approved" ? "已批准请求" : "已拒绝请求", "info");
      await refresh();
    }, [mutate, navigationService, refresh, rpcService],
  );

  const clearApprovalHistory = useCallback(async () => {
    const res = await mutate("清空审批记录", () => rpcService?.call("bot.approvals.clearHistory", {}), (r) => r.ok, "clear-history");
    if (!res) return;
    botDataStore.set((prev) => ({ ...prev, recentApprovals: [] }));
    navigationService?.showToast("已清空审批记录", "info");
    await refresh();
  }, [mutate, navigationService, refresh, rpcService]);

  const saveSoul = useCallback(async (content: string) => {
    const res = await mutate("保存 SOUL.md", () => rpcService?.call("bot.soul.save", { content }),
      (r) => typeof r.content === "string", "soul");
    if (!res) return false;
    botDataStore.set((prev) => ({ ...prev, soulContent: res.content, soulUpdatedAt: res.updatedAt }));
    navigationService?.showToast("已保存 SOUL.md", "info");
    return true;
  }, [mutate, navigationService, rpcService]);

  const saveMemory = useCallback(async (content: string) => {
    const res = await mutate("保存长期记忆", () => rpcService?.call("bot.memory.save", { content }),
      (r) => typeof r.content === "string", "memory");
    if (!res) return false;
    patchBotUi({ memoryContent: res.content });
    navigationService?.showToast("已保存长期记忆", "info");
    return true;
  }, [mutate, navigationService, rpcService]);

  const createSpace = useCallback(
    async (title: string, description?: string) => {
      const trimmed = title.replace(/^我想创建一个空间，关于\s*/, "").trim();
      if (!trimmed) {
        navigationService?.showToast("请输入空间主题", "warning");
        return null;
      }
      const res = await mutate("创建空间", () => rpcService?.call("bot.spaces.create", {
        title: trimmed, description,
      }), (r) => !!r.space?.id, "space-create");
      if (!res) return null;
      await refresh();
      navigationService?.showToast("已创建新空间：" + trimmed, "info");
      return res.space;
    }, [mutate, navigationService, refresh, rpcService],
  );

  const deleteSpace = useCallback(async (id: string) => {
    const res = await mutate("删除空间", () => rpcService?.call("bot.spaces.delete", { id }), (r) => r.ok);
    if (res) await refresh();
  }, [mutate, refresh, rpcService]);

  const discoveryActions = useBotDiscoveryActions({ rpcService, navigationService, refresh });

  const enableInbox = useCallback(async () => {
    const res = await mutate("启用本地收件箱", () => rpcService?.call("bot.inbox.enable", {}), (r) => r.inboxEnabled);
    if (!res) return;
    await refresh();
    navigationService?.showToast("已启用本地收件箱", "info");
  }, [mutate, navigationService, refresh, rpcService]);

  const toggleConnector = useCallback(
    async (id: string) => {
      const res = await mutate("更新连接器", () => rpcService?.call("bot.connector.toggle", { id }), (r) => r.ok);
      if (res) await refresh();
    },
    [mutate, refresh, rpcService],
  );

  const configureBot = useCallback(
    async (patch: Record<string, unknown>) => {
      const res = await mutate("保存设置", () => rpcService?.call("bot.configure", patch), (r) => !!r.snapshot);
      if (!res) return false;
      applyBotActionSnapshot(res.snapshot);
      syncBotScheduledTasks(null);
      return true;
    }, [mutate, rpcService],
  );

  const testConnector = useCallback(
    async (kind: BotConnectorTestKind, source: "native" | "account" = "native") => {
      patchBotUi({ serverBusy: true });
      const account = kind === "github" ? "github" : source === "account" ? "google" : undefined;
      const epoch = account && botFeatureEpoch(account);
      const expired = () => account && botFeatureEpoch(account) !== epoch;
      try {
        const modern = botDataStore.get().connectorPlugins !== undefined;
        const google = modern && source === "account" && (kind === "email" || kind === "calendar");
        const res = modern && source === "native" && isConnectorKey(kind)
          ? await rpcService?.call(`bot.connector.${kind}.test` as const, {})
          : await rpcService?.call("bot.connector.test", google ? { kind, provider: "google" } : { kind });
        if (expired()) return null;
        if (!res) throw new Error("后台未连接，请稍后重试");
        if (res.snapshot) applyBotActionSnapshot(res.snapshot);
        if (res?.message) {
          patchBotUi({ serverFeedback: res.message });
          navigationService?.showToast(res.message, res.ok ? "info" : "warning");
        }
        return res ?? null;
      } catch (err) {
        if (expired()) return null;
        const msg = err instanceof Error ? err.message : "连接器检测失败";
        patchBotUi({ serverFeedback: msg });
        navigationService?.showToast(msg, "error");
        return null;
      } finally {
        patchBotUi({ serverBusy: false });
      }
    },
    [navigationService, rpcService],
  );

  const runPatrolNow = useCallback(async () => {
    const res = await mutate("巡检结果", () => rpcService?.call("bot.patrol.runNow", { force: true }),
      (r) => !!r.snapshot && typeof r.triggered === "boolean", "patrol-now");
    if (!res) return null;
    applyBotActionSnapshot(res.snapshot);
    navigationService?.showToast(res.triggered ? "巡检完成" : res.summary || "本次没有新动态", "info");
    return res;
  }, [mutate, navigationService, rpcService]);

  const configureServer = useCallback(
    async (patch: BotServerConfigParams) => {
      const res = await mutate("保存电脑配置", () => rpcService?.call("bot.server.configure", patch), (r) => !!r.virtualServer);
      if (res) botDataStore.set((prev) => ({ ...prev, virtualServer: res.virtualServer }));
      return !!res;
    }, [mutate, rpcService],
  );

  const runServerAction = useCallback(
    async (action: BotServerActionKind) => {
      patchBotUi({
        serverBusy: true,
        serverFeedback: null,
      });
      try {
        const res = await rpcService?.call("bot.server.action", { action });
        if (res) {
          botDataStore.set((prev) => ({ ...prev, virtualServer: res.virtualServer }));
          patchBotUi({ serverFeedback: res.message, serverBusy: false });
          navigationService?.showToast(res.message, res.ok ? "info" : "warning");
        } else {
          patchBotUi({ serverBusy: false });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "操作执行失败，请检查后台服务状态";
        patchBotUi({ serverFeedback: msg, serverBusy: false });
      }
    },
    [navigationService, rpcService],
  );

  const resetAllData = useCallback(async () => {
    const snap = await rpcService?.call("bot.data.reset", {}).catch(() => null);
    if (snap) {
      resetBotDrafts();
      applyBotActionSnapshot(snap);
      patchBotUi({ ...EMPTY_BOT_DRAFT, activeSessionId: null, savedDrafts: new Map(), modal: null });
      navigationService?.showToast("已清空所有 Bot 对话与动态记录", "info");
    }
  }, [navigationService, rpcService]);

  const triggerHandoff = useCallback(
    (payload: BotTaskHandoffPayload) => {
      const cwd = payload.targetCwd || workspaceService?.getSnapshot().cwd || "";
      const { botId, mainSessionId } = botDataStore.get();
      if (!mainSessionId) {
        navigationService?.showToast("正在连接分身，请稍后再试", "warning");
        return;
      }
      const returnSessionId = payload.returnSessionId ?? (payload.targetSessionFile?.startsWith("bot-harness:")
        ? payload.targetSessionFile.slice("bot-harness:".length) : undefined);
      navigationService?.beginBotHandoff({
        ...payload, ...(botId ? { botId } : {}), mainSessionId, targetCwd: cwd,
        ...(returnSessionId && returnSessionId !== mainSessionId ? { returnSessionId } : {}),
      });
      if (payload.highlightFile) {
        void workbenchService?.openFile(payload.highlightFile, {
          cwd,
          ...(payload.highlightLine ? { line: payload.highlightLine } : {}),
        });
      } else {
        workbenchService?.openReview();
      }
    },
    [navigationService, workbenchService, workspaceService],
  );

  const jumpToChatWithPrompt = useCallback((prompt: string) => {
    patchBotUi({ activeView: "chat", activeSessionId: null, composerDraft: prompt, modal: null });
  }, []);

  return {
    refresh,
    updateProfile,
    createSideChat,
    updateSideChat,
    deleteSideChat,
    resolveApproval,
    clearApprovalHistory,
    saveSoul,
    saveMemory,
    createSpace,
    deleteSpace,
    ...discoveryActions,
    enableInbox,
    toggleConnector,
    configureBot,
    testConnector,
    runPatrolNow,
    configureServer,
    runServerAction,
    resetAllData,
    triggerHandoff,
    jumpToChatWithPrompt,
  };
}
