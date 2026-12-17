import { useCallback } from "react";
import type { useFrontendService } from "@qianji/client";
import { BotSwitchedError } from "./botScope";
import { botUiStore, patchBotUi } from "./botUiAtoms";

export function useBotMutation(navigation: ReturnType<typeof useFrontendService<"navigationService">>) {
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
    try {
      const result = await request();
      if (result != null && confirmed(result)) return result;
    } catch (error) {
      if (error instanceof BotSwitchedError) return null;
      // RPC errors can contain private command arguments. Report only the action.
    } finally {
      if (key) patchBotUi({ pendingActions: botUiStore.get().pendingActions.filter((id) => id !== key) });
    }
    navigation?.showToast(`未能确认${label}，请检查连接后重试`, "error");
    return null;
  }, [navigation]);
}
