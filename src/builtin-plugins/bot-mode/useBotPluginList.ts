import { useCallback, useEffect, useRef, useState } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { useBotRpcService } from "@qianji/client";
import type { PluginInfo } from "@qianji/protocol";

/** The Bot and Agent discover the same user directories, but persist separate configurations. */
export function useBotPluginList(ctx?: Context) {
  const rpc = useBotRpcService(ctx);
  const [plugins, setPlugins] = useState<readonly PluginInfo[] | null>(null);
  const [failed, setFailed] = useState(false);
  const epoch = useRef(0);
  const accept = useCallback((items: readonly PluginInfo[]) => {
    epoch.current++;
    setPlugins(items);
    setFailed(false);
  }, []);
  const load = useCallback(async (signal?: AbortSignal) => {
    if (!rpc) return;
    const ticket = ++epoch.current;
    try {
      const result = await rpc.call("plugin.list", {});
      if (ticket === epoch.current && !signal?.aborted) accept(result.plugins);
    } catch {
      if (ticket === epoch.current && !signal?.aborted) setFailed(true);
    }
  }, [rpc, accept]);

  useEffect(() => {
    if (!rpc) return;
    const controller = new AbortController();
    const refresh = () => { void load(controller.signal); };
    const off = rpc.onNotification("plugin/changed", refresh);
    const reconnect = rpc.onReconnect(refresh);
    refresh();
    return () => { controller.abort(); off(); reconnect(); };
  }, [load, rpc]);

  return { rpc, plugins, failed, load, accept };
}
