/** Making, changing and deleting groups, and talking in one. Errors are the Host's own words. */
import { useCallback, useEffect } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { useBotRpcService, useFrontendService, type BotRpcClient } from "@qianji/client";
import type { BotGroupCreateParams, BotGroupImageUpload, BotGroupReply } from "@qianji/protocol";
import { botGroupsStore, botGroupViewStore, groupSeenKey, openGroup, subscribeBotGroups } from "./botGroups";
import { markSessionSeen } from "./botSessionsModel";
import { imageDrafts, saveGroupDraft } from "./botDraftStorage";
import { botUiStore, patchBotUi } from "./botUiAtoms";
import { holdSharedSubscription } from "./sharedSubscription";

export function useBotGroupActions(ctx: Context | undefined) {
  const client = useBotRpcService(ctx);
  const navigation = useFrontendService("navigationService", ctx);

  useEffect(
    () => client && holdSharedSubscription(client, "bot-groups", () => subscribeBotGroups(client)),
    [client],
  );

  const run = useCallback(async <T>(work: (rpc: BotRpcClient) => Promise<T>): Promise<T | null> => {
    if (!client) return null;
    try {
      return await work(client);
    } catch (error) {
      navigation?.showToast(error instanceof Error && error.message !== "" ? error.message : "操作没有完成，请重试", "error");
      return null;
    }
  }, [client, navigation]);

  const showIfOpen = (group: NonNullable<ReturnType<typeof botGroupViewStore.get>>) => {
    if (botUiStore.get().activeGroupId === group.id) botGroupViewStore.set(group);
  };

  return {
    create: useCallback(async (params: BotGroupCreateParams) => {
      const res = await run((rpc) => rpc.call("bot.group.create", params));
      if (!res) return false;
      botGroupsStore.set(res.groups);
      openGroup(res.group.id);
      return true;
    }, [run]),
    update: useCallback(async (id: string, patch: { name?: string; memberIds?: string[]; reply?: BotGroupReply }) => {
      const res = await run((rpc) => rpc.call("bot.group.update", { id, ...patch }));
      if (!res) return false;
      botGroupsStore.set(res.groups);
      const view = await run((rpc) => rpc.call("bot.group.get", { id }));
      if (view) showIfOpen(view.group);
      return true;
    }, [run]),
    remove: useCallback(async (id: string) => {
      const res = await run((rpc) => rpc.call("bot.group.delete", { id }));
      if (!res) return false;
      imageDrafts.delete(id);
      saveGroupDraft(id, "");
      botGroupsStore.set(res.groups);
      return true;
    }, [run]),
    send: useCallback(async (id: string, text: string, images: BotGroupImageUpload[] = []) => {
      const res = await run((rpc) => rpc.call("bot.group.send", { id, text, ...(images.length > 0 ? { images } : {}) }));
      if (!res) return false;
      showIfOpen(res.group);
      // What you said yourself is read
      const ui = botUiStore.get();
      patchBotUi({ sessionView: markSessionSeen(ui.sessionView, { sessionId: groupSeenKey(id), updatedAt: res.group.updatedAt }) });
      return true;
    }, [run]),
    retry: useCallback(async (id: string, messageId: string) => {
      const res = await run((rpc) => rpc.call("bot.group.retry", { id, messageId }));
      if (res) showIfOpen(res.group);
    }, [run]),
    /** A note about something the user tried, such as an image that was skipped. */
    warn: useCallback((message: string) => navigation?.showToast(message, "warning"), [navigation]),
    stop: useCallback(async (id: string) => {
      const res = await run((rpc) => rpc.call("bot.group.stop", { id }));
      if (res) showIfOpen(res.group);
    }, [run]),
  };
}
