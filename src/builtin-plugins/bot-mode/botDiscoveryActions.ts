/**
 * V2 Discovery (`动态` / `点子` / `目标`) & Resizable Side-by-Side Split Chat actions
 * and pure formatters (`src/builtin-plugins/bot-mode/botDiscoveryActions.ts`).
 */
import { useCallback } from "react";
import type { BotRpcClient, useFrontendService } from "@qianji/client";
import type {
  BotFeedCreateParams,
  BotFeedEditionKind,
  BotGoalCreateParams,
  BotGoalItem,
  BotGoalTimelineEntry,
  BotGoalUpdateParams,
  BotGoalViewPrefs,
  BotIdeaCapabilityItem,
  BotIdeaSentiment,
} from "@qianji/protocol";
import { useBotMutation } from "./botMutation";
import { botDataStore, botUiStore, patchBotUi, type BotRailView } from "./botUiAtoms";

const WEEKDAY_ZH = ["日", "一", "二", "三", "四", "五", "六"] as const;

export function isDiscoverySplitEligible(view: BotRailView): boolean {
  return view === "feed" || view === "ideas" || view === "goals";
}

export function discussInBot(prompt: string): void {
  const curView = botUiStore.get().activeView;
  if (isDiscoverySplitEligible(curView)) {
    patchBotUi({ splitChatOpen: true, activeSessionId: null, composerDraft: prompt, activeIdeaId: null, modal: null });
    return;
  }
  patchBotUi({ activeView: "chat", activeSessionId: null, composerDraft: prompt, activeIdeaId: null, modal: null });
}

export function startInBotNow(prompt: string): void {
  const curView = botUiStore.get().activeView;
  if (isDiscoverySplitEligible(curView)) {
    patchBotUi({
      splitChatOpen: true, activeSessionId: null,
      pendingAutoSendPrompt: prompt, activeIdeaId: null, modal: null,
    });
    return;
  }
  patchBotUi({
    activeView: "chat", activeSessionId: null,
    pendingAutoSendPrompt: prompt, activeIdeaId: null, modal: null,
  });
}

export function formatFeedEditionLabel(editionKind?: BotFeedEditionKind, kicker?: string): string | null {
  if (editionKind === "morning") return "早刊";
  if (editionKind === "midday") return "午刊";
  if (editionKind === "evening") return "晚刊";
  if (kicker !== undefined && kicker.trim() !== "") return kicker.trim();
  return null;
}

export function formatIdeaCapabilitiesBadge(capabilities?: readonly BotIdeaCapabilityItem[]): string | null {
  if (!capabilities || capabilities.length === 0) return null;
  const labels = capabilities.map((c) => {
    if (c.kind === "space") return "空间";
    if (c.kind === "schedule") return "定期任务";
    if (c.kind === "doc") return "文档";
    if (c.kind === "workbench") return "工作台草案";
    if (c.kind === "goal") return "目标追踪";
    return "提醒";
  });
  const unique = Array.from(new Set(labels));
  if (unique.length === 1 && unique[0] === "文档") return `${capabilities.length} 份文档`;
  return unique.slice(0, 2).join(" + ");
}

export function formatFeedExactTimestamp(createdAt: number, fallbackLabel?: string): string {
  if (!Number.isFinite(createdAt) || createdAt <= 0) {
    return fallbackLabel && fallbackLabel.trim() !== "" ? fallbackLabel : "刚刚生成";
  }
  const d = new Date(createdAt);
  const wd = WEEKDAY_ZH[d.getDay()] ?? "一";
  return `${d.getMonth() + 1}月${d.getDate()}日星期${wd} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function sortActiveGoals(goals: readonly BotGoalItem[], autoSort: boolean): BotGoalItem[] {
  const active = goals.filter((g) => g.status !== "completed");
  if (!autoSort) return active;
  return [...active].sort((a, b) => {
    if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
    const aTotal = a.subGoals?.length ?? 0;
    const bTotal = b.subGoals?.length ?? 0;
    const aRatio = aTotal > 0 ? (a.subGoals?.filter((s) => s.done).length ?? 0) / aTotal : 0;
    const bRatio = bTotal > 0 ? (b.subGoals?.filter((s) => s.done).length ?? 0) / bTotal : 0;
    return bRatio - aRatio;
  });
}

export function groupCompletedGoalsByMonth(
  goals: readonly BotGoalItem[],
): ReadonlyArray<{ readonly monthLabel: string; readonly items: readonly BotGoalItem[] }> {
  const completed = goals
    .filter((g) => g.status === "completed")
    .sort((a, b) => (b.completedAt ?? b.updatedAt) - (a.completedAt ?? a.updatedAt));
  const groups = new Map<string, BotGoalItem[]>();
  for (const cg of completed) {
    const ts = cg.completedAt ?? cg.updatedAt;
    const d = new Date(ts > 0 ? ts : Date.now());
    const label = `${d.getFullYear()}年${String(d.getMonth() + 1).padStart(2, "0")}月`;
    const bucket = groups.get(label);
    if (bucket !== undefined) bucket.push(cg);
    else groups.set(label, [cg]);
  }
  return Array.from(groups.entries()).map(([monthLabel, items]) => ({ monthLabel, items }));
}

export function groupGoalTimelineByDate(
  goal: BotGoalItem,
  nowMs = Date.now(),
): ReadonlyArray<{ readonly label: string; readonly items: readonly BotGoalTimelineEntry[] }> {
  const raw = goal.timeline ?? [];
  const entries: BotGoalTimelineEntry[] = raw.length > 0
    ? [...raw].sort((a, b) => b.createdAt - a.createdAt)
    : [{
        id: `init-${goal.id}`,
        title: `Added ${goal.title}`,
        detail: goal.summary || `分类：${goal.category} · 持续追踪中`,
        createdAt: goal.createdAt ?? goal.updatedAt,
      }];

  const today = new Date(nowMs);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  const groups = new Map<string, BotGoalTimelineEntry[]>();
  for (const item of entries) {
    const ts = item.createdAt > 0 ? item.createdAt : nowMs;
    const d = new Date(ts);
    const label = ts >= startOfToday
      ? "TODAY"
      : ts >= startOfYesterday
        ? "昨天"
        : `${String(d.getMonth() + 1).padStart(2, "0")}月${String(d.getDate()).padStart(2, "0")}日`;
    const bucket = groups.get(label);
    if (bucket !== undefined) bucket.push(item);
    else groups.set(label, [item]);
  }
  return Array.from(groups.entries()).map(([label, items]) => ({ label, items }));
}

interface DiscoveryActionDeps {
  readonly rpcService: BotRpcClient | undefined;
  readonly navigationService: ReturnType<typeof useFrontendService<"navigationService">>;
  readonly refresh: () => Promise<void>;
}

export function useBotDiscoveryActions({ rpcService, navigationService, refresh }: DiscoveryActionDeps) {
  const mutate = useBotMutation(navigationService);
  const createFeedItem = useCallback(
    async (titleOrParams: string | BotFeedCreateParams, body?: string, seedPrompt?: string) => {
      const payload: BotFeedCreateParams =
        typeof titleOrParams === "string" ? { title: titleOrParams, body: body ?? "", seedPrompt } : titleOrParams;
      const res = await mutate("创建动态", () => rpcService?.call("bot.feed.create", payload), (r) => !!r.item);
      if (res) await refresh();
    }, [mutate, refresh, rpcService],
  );

  const generateFeedEdition = useCallback(async (editionKind?: BotFeedEditionKind) => {
    if (botUiStore.get().serverBusy) return null;
    patchBotUi({ serverBusy: true });
    try {
      const res = await mutate("生成动态刊", () => rpcService?.call("bot.feed.generateEdition", {
        ...(editionKind !== undefined ? { editionKind } : {}), force: true,
      }), (r) => !!r.snapshot && Number.isFinite(r.added));
      if (!res) return null;
      botDataStore.set(res.snapshot);
      navigationService?.showToast(res.added ? "已生成今日专属动态刊" : "本次没有新动态", "info");
      return res;
    } finally {
      patchBotUi({ serverBusy: false });
    }
  }, [mutate, navigationService, rpcService]);

  const toggleFeedLike = useCallback(async (id: string) => {
    const liked = !botDataStore.get().feed.find((f) => f.id === id)?.liked;
    const res = await mutate("更新点赞", () => rpcService?.call("bot.feed.toggleLike", { id, liked }), (r) => !!r.item);
    const updated = res?.item;
    if (updated) botDataStore.set((prev) => ({ ...prev, feed: prev.feed.map((f) => f.id === id ? updated : f) }));
  }, [mutate, rpcService]);

  const deleteFeedItem = useCallback(async (id: string) => {
    const res = await mutate("删除动态", () => rpcService?.call("bot.feed.delete", { id }), (r) => r.ok);
    if (res) botDataStore.set((prev) => ({ ...prev, feed: prev.feed.filter((f) => f.id !== id) }));
  }, [mutate, rpcService]);

  const saveFeedInstructions = useCallback(async (instructions: string, refreshNow = false) => {
    const res = await mutate("保存动态说明", () => rpcService?.call("bot.feed.saveInstructions", {
      instructions: instructions.trim(), refreshNow,
    }), (r) => !!r.snapshot);
    if (!res) return false;
    botDataStore.set(res.snapshot);
    navigationService?.showToast("已保存动态版块说明", "info");
    return true;
  }, [mutate, navigationService, rpcService]);

  const feedbackIdea = useCallback(async (id: string, sentiment: BotIdeaSentiment) => {
    const title = botDataStore.get().ideaSections.flatMap((s) => s.items).find((it) => it.id === id)?.title;
    const res = await mutate("更新点子偏好", () => rpcService?.call("bot.ideas.feedback", { id, sentiment }),
      (r) => r.ok && !!r.snapshot);
    if (!res) return;
    botDataStore.set(res.snapshot);
    if (sentiment === "not_interested") {
      patchBotUi({
        lastDismissedIdea: { id, title: title ?? "该点子" },
        ...(botUiStore.get().activeIdeaId === id ? { activeIdeaId: null } : {}),
      });
      navigationService?.showToast("已减少此类点子推荐", "info");
    } else {
      navigationService?.showToast("已记录点子偏好", "info");
    }
  }, [mutate, navigationService, rpcService]);

  const restoreIdea = useCallback(async (id: string) => {
    const res = await mutate("恢复点子", () => rpcService?.call("bot.ideas.restore", { id }), (r) => r.ok && !!r.snapshot);
    if (!res) return;
    patchBotUi({ lastDismissedIdea: null });
    botDataStore.set(res.snapshot);
    navigationService?.showToast("已恢复该点子", "info");
  }, [mutate, navigationService, rpcService]);

  const launchIdea = useCallback(async (id: string, fallbackPrompt?: string) => {
    const existing = botDataStore.get().ideaSections.flatMap((s) => s.items).find((it) => it.id === id);
    const res = await mutate("启动点子", () => rpcService?.call("bot.ideas.launch", { id }),
      (r) => r.ok && !!r.snapshot, "launch:" + id);
    if (!res) return null;
    botDataStore.set(res.snapshot);
    const promptToSend = res.launchPrompt?.trim() || fallbackPrompt || existing?.seedPrompt || "";
    patchBotUi({ activeIdeaId: null });
    if (promptToSend.trim() !== "") startInBotNow(promptToSend);
    return res;
  }, [mutate, rpcService]);

  const refreshIdeas = useCallback(async () => {
    const res = await mutate("刷新点子", () => rpcService?.call("bot.ideas.refresh", {}), (r) => !!r.snapshot);
    if (!res) return;
    botDataStore.set(res.snapshot);
    navigationService?.showToast(res.added ? "已更新点子建议" : "暂无新点子", "info");
  }, [mutate, navigationService, rpcService]);

  const createGoal = useCallback(
    async (title: string, category: string, extra?: Omit<BotGoalCreateParams, "title" | "category">) => {
      const trimmed = title.trim();
      if (!trimmed) return null;
      const res = await mutate("添加目标", () => rpcService?.call("bot.goals.create", { title: trimmed, category, ...extra }),
        (r) => !!r.goal?.id, "new-goal");
      if (!res) return null;
      botDataStore.set((prev) => ({ ...prev, goals: [res.goal, ...prev.goals.filter((g) => g.id !== res.goal.id)] }));
      navigationService?.showToast("已添加目标：" + trimmed, "info");
      return res.goal;
    }, [mutate, navigationService, rpcService],
  );

  const updateGoal = useCallback(async (params: BotGoalUpdateParams) => {
    const res = await mutate("更新目标", () => rpcService?.call("bot.goals.update", params),
      (r) => r.goal?.id === params.id, "goal:" + params.id);
    const saved = res?.goal;
    if (!saved) return false;
    botDataStore.set((prev) => ({ ...prev, goals: prev.goals.map((g) => g.id === params.id ? saved : g) }));
    return true;
  }, [mutate, rpcService]);

  const deleteGoal = useCallback(async (id: string) => {
    const res = await mutate("删除目标", () => rpcService?.call("bot.goals.delete", { id }), (r) => r.ok, "goal:" + id);
    if (!res) return;
    botDataStore.set((prev) => ({ ...prev, goals: prev.goals.filter((g) => g.id !== id) }));
    if (botUiStore.get().activeGoalId === id) patchBotUi({ activeGoalId: null, activeGoalFocusSubGoal: false });
  }, [mutate, rpcService]);

  const saveGoalPrefs = useCallback(async (prefs: Partial<BotGoalViewPrefs>) => {
    const res = await mutate("保存目标偏好", () => rpcService?.call("bot.goals.savePrefs", prefs), (r) => !!r.goalViewPrefs);
    if (res) botDataStore.set((prev) => ({ ...prev, goalViewPrefs: res.goalViewPrefs }));
  }, [mutate, rpcService]);

  return {
    createFeedItem, generateFeedEdition, toggleFeedLike, deleteFeedItem, saveFeedInstructions,
    feedbackIdea, restoreIdea, launchIdea, refreshIdeas,
    createGoal, updateGoal, deleteGoal, saveGoalPrefs, discussInBot, startInBotNow,
  };
}
