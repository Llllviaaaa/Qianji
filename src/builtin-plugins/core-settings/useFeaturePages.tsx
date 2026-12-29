import { useEffect, useMemo } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { useFrontendService, useHostRpcQuery } from "@qianji/client";
import type { PluginListResult } from "@qianji/protocol";
import { describeFeature, featureSearch, featurePageId, features } from "./featureCatalog";
import type { SettingsNavEntry } from "./CoreSettingsNav";

export function useFeaturePages(
  ctx: Context | undefined, cwd: string, contributed: readonly SettingsNavEntry[], open: boolean,
) {
  const rpc = useFrontendService("rpcService", ctx);
  const { data, refetch } = useHostRpcQuery<PluginListResult>(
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

  return useMemo(() => {
    const owners = new Set(contributed.map(item => item.contributedBy));
    const ids = new Set(contributed.map(item => item.id));
    const entries: SettingsNavEntry[] = [];
    const add = (id: string, item: typeof features[number], search: Pick<SettingsNavEntry, "keywords" | "fields">) => {
      if (ids.has(id) || owners.has(item.id)) return;
      ids.add(id);
      entries.push({
        id, label: item.label, heading: item.label, subtitle: item.subtitle, group: item.group,
        icon: <item.icon size={16} strokeWidth={1.8} />, wide: false, contributedBy: item.id, ...search,
      });
    };
    const plugins = data?.plugins;
    for (const feature of features) {
      const plugin = plugins?.find(p => p.id === feature.id && p.tier === "builtin");
      if (!plugins) {
        add(featurePageId({ id: feature.id, tier: "builtin" }), feature, { keywords: feature.keywords });
      } else if (plugin && describeFeature(plugin)) {
        add(featurePageId(plugin), feature, featureSearch(plugin, feature));
      }
    }
    for (const plugin of plugins ?? []) {
      const feature = describeFeature(plugin);
      if (feature) add(featurePageId(plugin), feature, featureSearch(plugin, feature));
    }
    return entries;
  }, [data, contributed]);
}
