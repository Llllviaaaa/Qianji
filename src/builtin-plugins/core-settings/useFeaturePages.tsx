import { useEffect, useMemo } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { useFrontendService, useHostRpcQuery } from "@qianji/client";
import type { PluginListResult } from "@qianji/protocol";
import { pluginSettings, type SettingsNavEntry } from "./settingsEntries";

export function useFeaturePages(
  ctx: Context | undefined, cwd: string, contributed: readonly SettingsNavEntry[], open: boolean,
) {
  const rpc = useFrontendService("rpcService", ctx);
  const { data, refetch, loading } = useHostRpcQuery<PluginListResult>(
    "plugin.list", cwd ? { workspace: cwd } : {}, { enabled: open && !!rpc },
  );
  useEffect(() => {
    if (!open || !rpc) return;
    const changed = () => { void refetch(); };
    const off = [
      rpc.onNotification("plugin/changed", changed),
      // Installing a Bot-only extension changes the shared list but only the Bot reports a runtime change.
      rpc.bot.onNotification("plugin/changed", changed),
      rpc.onNotification("workspace/trustChanged", changed),
      rpc.onReconnect(changed),
    ];
    return () => off.forEach(dispose => dispose());
  }, [open, rpc, refetch]);

  const entries = useMemo(() => pluginSettings(data?.plugins, contributed), [data, contributed]);
  return { entries, loading: loading && !data };
}
