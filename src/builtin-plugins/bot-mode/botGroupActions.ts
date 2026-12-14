/** Channel group mutations, mixed into `useBotController`. */
import { useCallback } from "react";
import type { useBotRpcService } from "@qianji/client";
import type { useBotMutation } from "./botMutation";

export function useBotGroupActions(
  mutate: ReturnType<typeof useBotMutation>,
  refresh: () => Promise<void>,
  rpcService: ReturnType<typeof useBotRpcService>,
) {
  const createSideGroup = useCallback(
    async (name: string) => {
      const res = await mutate("创建分组", () => rpcService?.call("bot.sideGroup.create", { name }), (r) => !!r.group);
      if (res) await refresh();
    }, [mutate, refresh, rpcService],
  );

  const renameSideGroup = useCallback(
    async (id: string, name: string) => {
      const res = await mutate("重命名分组", () => rpcService?.call("bot.sideGroup.update", { id, name }), (r) => !!r.group);
      if (res) await refresh();
    }, [mutate, refresh, rpcService],
  );

  const deleteSideGroup = useCallback(
    async (id: string) => {
      const res = await mutate("删除分组", () => rpcService?.call("bot.sideGroup.delete", { id }), (r) => r.ok);
      if (res) await refresh();
    }, [mutate, refresh, rpcService],
  );

  return { createSideGroup, renameSideGroup, deleteSideGroup };
}
