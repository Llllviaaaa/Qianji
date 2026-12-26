import { useCallback } from "react";
import type { useFrontendService } from "@qianji/client";
import { BotSwitchedError } from "./botScope";
import { botUiStore, patchBotUi } from "./botUiAtoms";

/**
 * `sayWhy` shows the Host's own reason when it refuses: only for methods whose errors are
 * written for people (the roster's), never ones that can echo command arguments.
 */
export function useBotMutation(
  navigation: ReturnType<typeof useFrontendService<"navigationService">>,
  options: { readonly sayWhy?: boolean } = {},
) {
  const { sayWhy = false } = options;
  return useCallback(async <T>(
    label: string,
    request: () => Promise<T> | undefined,
    confirmed: (result: T) => boolean,
    key?: string,
  ): Promise<T | null> => {
    if (key) {
      const pending = botUiStore.get().pendingActions;
      if (pending.includes(key)) return null;
      patchBotUi({ pendingActions: [...pending, key] });
    }
    let reason = "";
    try {
      const result = await request();
      if (result != null && confirmed(result)) return result;
    } catch (error) {
      if (error instanceof BotSwitchedError) return null;
      // A document may already exist or have been removed even though its index failed.
      // Only show fixed text for these known statuses, never the raw filesystem error.
      if (error instanceof Error && "data" in error) {
        if (error.data === "space-index-create" || error.data === "space-index-delete") {
          const warning = error.data === "space-index-create"
            ? "空间文档已创建，索引保存失败。请先核对文档，不要重复创建。"
            : "空间文档已删除或不存在，索引保存失败。请先核对空间列表，不要重复删除。";
          navigation?.showToast(warning, "error");
          return null;
        }
      }
      // RPC errors can contain private command arguments. Report only the action, unless told otherwise.
      if (sayWhy && error instanceof Error) reason = error.message;
    } finally {
      if (key) patchBotUi({ pendingActions: botUiStore.get().pendingActions.filter((id) => id !== key) });
    }
    navigation?.showToast(reason !== "" ? `未能${label}：${reason}` : `未能确认${label}，请检查连接后重试`, "error");
    return null;
  }, [navigation, sayWhy]);
}
