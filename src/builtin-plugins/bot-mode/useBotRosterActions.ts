/** Opening, creating, editing, archiving and deleting Bots. */
import { useCallback, useEffect } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { useAppStore, useBotRpcService, useFrontendService } from "@qianji/client";
import type { BotAvatarPresetId, BotCreateParams, BotModelConfig, BotRosterEntry, RpcParamsOf } from "@qianji/protocol";
import { useFeatureRpc } from "./botFeatureRpc";
import { useBotMutation } from "./botMutation";
import { activeBotId, applyRoster, isOpening, refreshRoster, rememberBot, subscribeBotRoster, switchBot } from "./botRoster";
import { botDataStore } from "./botUiAtoms";
import { holdSharedSubscription } from "./sharedSubscription";

/** What the edit form can change about a Bot. */
export interface BotDetails {
  readonly displayName: string;
  readonly avatarPreset: BotAvatarPresetId;
  readonly purpose: string;
  readonly model?: BotModelConfig["primary"];
  /** For a new Bot only: what it does when it opens its first chat. */
  readonly firstChat?: string;
}

function forBot<M extends string>(botId: string, params: Omit<RpcParamsOf<M>, "botId">): RpcParamsOf<M> {
  const addressed: object = { ...params, botId };
  return addressed as RpcParamsOf<M>;
}

export const sameModel = (a: BotDetails["model"], b: BotDetails["model"]): boolean =>
  a?.provider === b?.provider && a?.model === b?.model;

export function useBotRosterActions(ctx: Context | undefined, refresh: () => Promise<void>) {
  const client = useBotRpcService(ctx);
  const rpc = useFeatureRpc(client);
  const preferred = useAppStore(s => s.settings?.defaultBotId ?? "");
  const navigation = useFrontendService("navigationService", ctx);
  // The roster refuses in words meant for the user ("最多可以有 50 个 Bot")
  const mutate = useBotMutation(navigation, { sayWhy: true });

  useEffect(
    () => client && holdSharedSubscription(client, "bot-roster", () => subscribeBotRoster(client, preferred)),
    [client, preferred],
  );

  const open = useCallback((entry: BotRosterEntry) => {
    if (entry.id === activeBotId()) return;
    switchBot(entry);
    rememberBot(entry.id);
    void refresh();
  }, [refresh]);

  const take = useCallback((bots: readonly BotRosterEntry[]) => {
    if (!applyRoster(bots)) return;
    rememberBot(activeBotId());
    void refresh();
  }, [refresh]);

  const create = useCallback(async (params: BotCreateParams): Promise<boolean> => {
    const res = await mutate("新建分身", () => rpc?.call("bot.roster.create", params), (r) => !!r.bot?.id, "bot-create");
    if (!res) return false;
    take(res.bots);
    open(res.bot);
    return true;
  }, [mutate, open, rpc, take]);

  const readDetails = useCallback(async (entry: BotRosterEntry): Promise<BotDetails | null> => {
    // The Bot on screen, once its own snapshot has come; until then the Host has the facts
    const shown = botDataStore.get();
    const snapshot = entry.id === activeBotId() && !isOpening(shown)
      ? shown
      : await rpc?.call("bot.getSnapshot", forBot<"bot.getSnapshot">(entry.id, {})).catch(() => null);
    if (!snapshot) return null;
    return {
      displayName: snapshot.profile.displayName,
      avatarPreset: snapshot.profile.avatarPreset,
      purpose: snapshot.soulContent,
      ...(snapshot.modelConfig.primary ? { model: snapshot.modelConfig.primary } : {}),
    };
  }, [rpc]);

  /** Saves what changed. False if any part was not saved, with the form left open to retry. */
  const edit = useCallback(async (entry: BotRosterEntry, before: BotDetails, after: BotDetails): Promise<boolean> => {
    let saved = true;
    const profile = {
      ...(after.displayName !== before.displayName ? { displayName: after.displayName } : {}),
      ...(after.avatarPreset !== before.avatarPreset ? { avatarPreset: after.avatarPreset } : {}),
    };
    if (Object.keys(profile).length > 0) {
      saved = !!await mutate("保存名称与头像",
        () => rpc?.call("bot.updateProfile", forBot<"bot.updateProfile">(entry.id, profile)), (r) => !!r.profile);
    }
    if (saved && after.purpose !== before.purpose) {
      saved = !!await mutate("保存职责说明",
        () => rpc?.call("bot.soul.save", forBot<"bot.soul.save">(entry.id, { content: after.purpose })),
        (r) => typeof r.content === "string");
    }
    if (saved && !sameModel(after.model, before.model)) {
      saved = !!await mutate("保存模型",
        () => rpc?.call("bot.configure", forBot<"bot.configure">(entry.id, { modelConfig: { primary: after.model ?? null } })),
        (r) => !!r.snapshot);
    }
    if (client) void refreshRoster(client, preferred);
    if (entry.id === activeBotId()) void refresh();
    return saved;
  }, [client, mutate, refresh, rpc, preferred]);

  const setArchived = useCallback(async (entry: BotRosterEntry, archived: boolean): Promise<void> => {
    const res = await mutate(archived ? "归档" : "恢复",
      () => rpc?.call("bot.roster.setArchived", { id: entry.id, archived }), (r) => Array.isArray(r.bots), "bot-archive:" + entry.id);
    if (!res) return;
    take(res.bots);
    navigation?.showToast(
      archived ? `已归档「${entry.displayName}」，它的定时任务已暂停` : `已恢复「${entry.displayName}」，定时任务需要手动重新开启`,
      "info",
    );
  }, [mutate, navigation, rpc, take]);

  const remove = useCallback(async (entry: BotRosterEntry): Promise<void> => {
    const res = await mutate("删除分身",
      () => rpc?.call("bot.roster.delete", { id: entry.id }), (r) => Array.isArray(r.bots), "bot-delete:" + entry.id);
    if (!res) return;
    take(res.bots);
    navigation?.showToast(
      res.keptWorkspace ? `已删除「${entry.displayName}」，文件保留在 ${res.keptWorkspace}` : `已删除「${entry.displayName}」`,
      "info",
    );
  }, [mutate, navigation, rpc, take]);

  return { open, create, readDetails, edit, setArchived, remove };
}
