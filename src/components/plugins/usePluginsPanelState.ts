import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  McpServerStatus,
  PluginInfo,
  PluginInstallChannel,
  PluginMutationResult,
  SkillInfo,
  WorkspaceTrustListResult,
} from "@qianji/protocol";
import { getClientPluginErrors, subscribeClientPluginErrors } from "../../lib/clientPluginRuntime";
import { describeFeature, featurePageId, featureSearch } from "../../builtin-plugins/core-settings/featureCatalog";
import { describeError } from "../../lib/errors";
import { pluginOutcome, reconnectOutcome } from "./pluginOutcomes";
import { mcpClient } from "../../lib/mcpClient";
import { pluginClient } from "../../lib/pluginClient";
import { queryKeys } from "../../lib/queries";
import { skillClient } from "../../lib/skillClient";
import type { AppSettings } from "../../types";
import {
  canCheckUpdate,
  CORE_EXTENSION_ORDER,
  CORE_EXTENSION_SET,
  isBundledFeaturePlugin,
  sortBundledExtensions,
  type Notice,
  type PluginFilter,
} from "./pluginHelpers";

const NO_PLUGINS: PluginInfo[] = [];
const NO_MCP_STATUS: McpServerStatus[] = [];
const NO_SKILLS: SkillInfo[] = [];

export function usePluginsPanelState(cwd: string, form?: AppSettings, initialExpandPluginId?: string, page?: string) {
  const queryClient = useQueryClient();
  const clientErrors = useSyncExternalStore(subscribeClientPluginErrors, getClientPluginErrors, getClientPluginErrors);

  const [filter, setFilter] = useState<PluginFilter>("all");
  const [search, setSearch] = useState("");
  const [systemExpanded, setSystemExpanded] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [installChannel, setInstallChannel] = useState<PluginInstallChannel | null>(null);
  const [prevExpandId, setPrevExpandId] = useState(initialExpandPluginId);
  if (prevExpandId !== initialExpandPluginId) {
    setPrevExpandId(initialExpandPluginId);
    if (initialExpandPluginId !== undefined) {
      setFilter("all");
      setSearch("");
    }
  }
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const pluginsQuery = useQuery({
    queryKey: queryKeys.plugins(cwd),
    queryFn: () => pluginClient.list(cwd),
  });
  const trustQuery = useQuery({
    queryKey: queryKeys.workspaceTrust(cwd),
    queryFn: () => pluginClient.trustList(cwd),
    enabled: cwd.trim() !== "" && (!page || page === featurePageId({ id: "memory", tier: "builtin" })),
  });
  const skillsQuery = useQuery({
    queryKey: queryKeys.skills(cwd),
    queryFn: () => skillClient.list(cwd),
    enabled: !page || page === "skills",
  });
  const skills = skillsQuery.data ?? NO_SKILLS;

  const plugins = pluginsQuery.data ?? NO_PLUGINS;
  const mcpPluginEnabled = useMemo(() => {
    const item = plugins.find((p) => p.id === "mcp" && p.tier === "builtin");
    return item ? item.enabled : (form?.mcpEnabled ?? true);
  }, [form?.mcpEnabled, plugins]);

  const mcpStatusQuery = useQuery({
    queryKey: queryKeys.mcpStatus(),
    queryFn: () => mcpClient.status(),
    enabled: mcpPluginEnabled && (!page || page === "mcp"),
    refetchInterval: page === "mcp" ? 5_000 : false,
  });
  const mcpStatuses = mcpStatusQuery.data ?? NO_MCP_STATUS;

  const mcpReconnectMutation = useMutation({
    mutationFn: (serverId?: string) => mcpClient.reconnect(serverId),
    onSuccess: (servers, serverId) => {
      queryClient.setQueryData(queryKeys.mcpStatus(), servers);
      setNotice(reconnectOutcome(servers, serverId));
    },
    onError: (error) => setNotice({ kind: "error", text: describeError(error) }),
  });

  useEffect(() => {
    const stopChanged = pluginClient.onChanged(() => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.plugins(cwd) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.skills(cwd) });
    });
    const stopTrust = pluginClient.onTrustChanged(() => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceTrust(cwd) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.plugins(cwd) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.skills(cwd) });
    });
    return () => {
      stopChanged();
      stopTrust();
    };
  }, [cwd, queryClient]);

  const applyMutationResult = (result: PluginMutationResult, successText: string) => {
    if (cwd.trim() === "") {
      queryClient.setQueryData(queryKeys.plugins(cwd), result.plugins);
    } else {
      void queryClient.invalidateQueries({ queryKey: queryKeys.plugins(cwd) });
    }
    setNotice(pluginOutcome(result.plugin, successText));
  };

  const actionMutation = useMutation({
    mutationFn: async (task: { run: () => Promise<PluginMutationResult>; label: string }) => ({
      result: await task.run(),
      label: task.label,
    }),
    onSuccess: ({ result, label }) => applyMutationResult(result, label),
    onError: (error) => setNotice({ kind: "error", text: describeError(error) }),
  });

  const trustMutation = useMutation({
    mutationFn: (trusted: boolean) => pluginClient.setTrust({ workspace: cwd, trusted }),
    onSuccess: (result: WorkspaceTrustListResult, trusted) => {
      queryClient.setQueryData(queryKeys.workspaceTrust(cwd), result);
      void queryClient.invalidateQueries({ queryKey: queryKeys.plugins(cwd) });
      setNotice({
        kind: "success",
        text: trusted ? "已信任当前工作区，请查看下方项目插件状态。" : "已撤销工作区信任，项目插件已停止加载。",
      });
    },
    onError: (error) => setNotice({ kind: "error", text: describeError(error) }),
  });

  const matching = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return plugins;
    const terms = needle.split(/\s+/);
    return plugins.filter(item => {
      const feature = describeFeature(item);
      const text = [
        item.id, item.name, item.description, item.origin?.spec, feature?.label, feature?.subtitle,
        feature && featureSearch(item, feature).keywords, item.id === "prompt-context" ? "/skill" : "",
      ].join(" ").toLowerCase();
      return terms.every(term => text.includes(term));
    });
  }, [plugins, search]);

  const counts = useMemo(() => {
    const userCount = matching.filter((item) => item.tier === "user").length;
    const wsCount = matching.filter((item) => item.tier === "workspace").length;
    return {
      all: matching.length,
      enabled: matching.filter(item => item.enabled).length,
      disabled: matching.filter(item => !item.enabled).length,
      user: userCount,
      workspace: wsCount,
    };
  }, [matching]);

  const updatableCount = useMemo(() => plugins.filter((item) => canCheckUpdate(item)).length, [plugins]);

  const { installedList, bundledList, coreList, systemList } = useMemo(() => {
    const installed: PluginInfo[] = [];
    const bundled: PluginInfo[] = [];
    const core: PluginInfo[] = [];
    const system: PluginInfo[] = [];
    for (const item of matching) {
      if (filter === "enabled" || filter === "disabled") {
        if (item.enabled !== (filter === "enabled")) continue;
      } else if (filter !== "all" && item.tier !== filter) continue;
      if (item.tier === "user" || item.tier === "workspace") installed.push(item);
      else if (CORE_EXTENSION_SET.has(item.id)) core.push(item);
      else if (isBundledFeaturePlugin(item)) bundled.push(item);
      else system.push(item);
    }
    core.sort((a, b) => CORE_EXTENSION_ORDER.indexOf(a.id) - CORE_EXTENSION_ORDER.indexOf(b.id));
    return { installedList: installed, bundledList: sortBundledExtensions(bundled), coreList: core, systemList: system };
  }, [filter, matching]);

  const scheduleMcpRefresh = () => {
    window.setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.mcpStatus() });
    }, 650);
  };

  return {
    clientErrors,
    filter,
    setFilter,
    search,
    setSearch,
    systemExpanded,
    setSystemExpanded,
    notice,
    setNotice,
    installChannel,
    setInstallChannel,
    confirmRemoveId,
    setConfirmRemoveId,
    pluginsQuery,
    trustQuery,
    skills,
    mcpStatuses,
    mcpReconnectMutation,
    applyMutationResult,
    actionMutation,
    trustMutation,
    counts,
    total: plugins.length,
    updatableCount,
    installedList,
    bundledList,
    coreList,
    systemList,
    scheduleMcpRefresh,
  };
}
