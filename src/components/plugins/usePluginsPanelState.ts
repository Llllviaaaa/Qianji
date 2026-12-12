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
import { describeError } from "../../lib/errors";
import { pluginOutcome, reconnectOutcome } from "./pluginOutcomes";
import { mcpClient } from "../../lib/mcpClient";
import { pluginClient } from "../../lib/pluginClient";
import { queryKeys } from "../../lib/queries";
import { skillClient } from "../../lib/skillClient";
import type { AppSettings } from "../../types";
import {
  canCheckUpdate,
  cleanDisplayName,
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

export function usePluginsPanelState(cwd: string, form?: AppSettings, initialExpandPluginId?: string) {
  const queryClient = useQueryClient();
  const clientErrors = useSyncExternalStore(subscribeClientPluginErrors, getClientPluginErrors, getClientPluginErrors);

  const [filter, setFilter] = useState<PluginFilter>("all");
  const [search, setSearch] = useState("");
  const [systemExpanded, setSystemExpanded] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [installChannel, setInstallChannel] = useState<PluginInstallChannel | null>(null);
  const [editingConfigId, setEditingConfigId] = useState<string | null>(initialExpandPluginId ?? null);
  const [hydratedConfigId, setHydratedConfigId] = useState<string | null>(null);
  const [prevExpandId, setPrevExpandId] = useState(initialExpandPluginId);
  if (prevExpandId !== initialExpandPluginId) {
    setPrevExpandId(initialExpandPluginId);
    if (initialExpandPluginId !== undefined) {
      setEditingConfigId(initialExpandPluginId);
      setHydratedConfigId(null);
      setFilter("all");
      setSearch("");
    }
  }
  const [configDraft, setConfigDraft] = useState("");
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const pluginsQuery = useQuery({
    queryKey: queryKeys.plugins(cwd),
    queryFn: () => pluginClient.list(cwd),
  });
  const trustQuery = useQuery({
    queryKey: queryKeys.workspaceTrust(cwd),
    queryFn: () => pluginClient.trustList(cwd),
    enabled: cwd.trim() !== "",
  });
  const skillsQuery = useQuery({
    queryKey: queryKeys.skills(cwd),
    queryFn: () => skillClient.list(cwd),
  });
  const skills = skillsQuery.data ?? NO_SKILLS;

  const plugins = pluginsQuery.data ?? NO_PLUGINS;
  if (editingConfigId === null) {
    if (hydratedConfigId !== null) setHydratedConfigId(null);
  } else if (hydratedConfigId !== editingConfigId) {
    const targetPlugin = plugins.find((item) => item.id === editingConfigId);
    if (targetPlugin !== undefined) {
      setHydratedConfigId(editingConfigId);
      setConfigDraft(JSON.stringify(targetPlugin.config ?? {}, null, 2));
    }
  }
  const mcpPluginEnabled = useMemo(() => {
    const item = plugins.find((p) => p.id === "mcp" && p.tier === "builtin");
    return item ? item.enabled : (form?.mcpEnabled ?? true);
  }, [form?.mcpEnabled, plugins]);

  const mcpStatusQuery = useQuery({
    queryKey: queryKeys.mcpStatus(),
    queryFn: () => mcpClient.status(),
    enabled: mcpPluginEnabled,
    refetchInterval: editingConfigId === "mcp" ? 5_000 : false,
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
    return plugins.filter(item => {
      const extra = item.id === "prompt-context" ? "技能管理 skills /skill" : "";
      return [item.id, item.name, item.description, item.origin?.spec, extra].join(" ").toLowerCase().includes(needle);
    });
  }, [plugins, search]);

  const counts = useMemo(() => {
    const bundledCount = matching.filter((item) => isBundledFeaturePlugin(item)).length;
    const coreCount = matching.filter((item) => item.tier === "builtin" && CORE_EXTENSION_SET.has(item.id)).length;
    const userCount = matching.filter((item) => item.tier === "user").length;
    const wsCount = matching.filter((item) => item.tier === "workspace").length;
    return {
      all: matching.length,
      bundled: bundledCount,
      builtin: coreCount,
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
      if (filter === "bundled" && !isBundledFeaturePlugin(item)) continue;
      else if (filter === "builtin" && (item.tier !== "builtin" || !CORE_EXTENSION_SET.has(item.id))) continue;
      else if ((filter === "user" || filter === "workspace") && item.tier !== filter) continue;
      if (item.tier === "user" || item.tier === "workspace") installed.push(item);
      else if (CORE_EXTENSION_SET.has(item.id)) core.push(item);
      else if (isBundledFeaturePlugin(item)) bundled.push(item);
      else system.push(item);
    }
    core.sort((a, b) => CORE_EXTENSION_ORDER.indexOf(a.id) - CORE_EXTENSION_ORDER.indexOf(b.id));
    return { installedList: installed, bundledList: sortBundledExtensions(bundled), coreList: core, systemList: system };
  }, [filter, matching]);

  const openConfigEditor = (plugin: PluginInfo) => {
    if (editingConfigId === plugin.id) {
      setEditingConfigId(null);
      setHydratedConfigId(null);
      return;
    }
    setEditingConfigId(plugin.id);
    setHydratedConfigId(plugin.id);
    setConfigDraft(JSON.stringify(plugin.config ?? {}, null, 2));
  };

  const saveConfig = (plugin: PluginInfo) => {
    let parsed: Record<string, unknown>;
    try {
      const value: unknown = configDraft.trim() === "" ? {} : JSON.parse(configDraft);
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        setNotice({ kind: "error", text: "插件配置必须是 JSON 对象（例如 {\"key\": \"value\"}）。" });
        return;
      }
      parsed = value as Record<string, unknown>;
    } catch (error) {
      setNotice({ kind: "error", text: `JSON 格式错误：${describeError(error)}` });
      return;
    }
    const ws = plugin.tier === "workspace" ? (plugin.workspace ?? cwd) : undefined;
    actionMutation.mutate({
      run: () => pluginClient.configure({
        id: plugin.id,
        config: parsed,
        ...(ws === undefined ? {} : { workspace: ws }),
      }),
      label: `已保存插件 "${cleanDisplayName(plugin)}" 的配置。`,
    });
  };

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
    editingConfigId,
    setEditingConfigId,
    configDraft,
    setConfigDraft,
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
    openConfigEditor,
    saveConfig,
    scheduleMcpRefresh,
  };
}
