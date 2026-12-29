import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { agent } from "../../lib/agent";
import { describeError } from "../../lib/errors";
import { harnessProviders, type ProviderSummary } from "../../lib/harnessProviders";
import { buildModelCatalog, groupProviders, modelKey } from "../../lib/modelProviders";
import { queryKeys } from "../../lib/queries";
import { modelThinkingKey, withModelCustomThinkingLevels } from "../../lib/thinkingLevels";
import { BUILTIN_PROVIDER_PRESETS, type BuiltinProviderPreset } from "../ProviderBrandIcon";
import { useAppStore } from "../../store";
import type { AppSettings, ModelProviderConfig, ModelProviderInput } from "../../types";
import {
  checkProviderWithElapsed,
  type AccordionEntry,
  type CheckState,
  type Notice,
  type Update,
} from "./modelPageHelpers";
import { isTauriDesktop } from "../../lib/tauriRuntime";
import { providerProblem } from "./providerFeedback";

const NO_PROVIDERS: ProviderSummary[] = [];
const NO_CONFIGS: ModelProviderConfig[] = [];

export function useModelsPageState(form: AppSettings, update: Update) {
  const hasHost =
    typeof window !== "undefined" &&
    (isTauriDesktop() || Boolean(new URLSearchParams(window.location.search).get("host")));
  const reloadProviderCatalog = useAppStore((state) => state.reloadProviderCatalog);
  const catalogQuery = useQuery({
    queryKey: queryKeys.modelCatalog(),
    queryFn: harnessProviders.catalog,
    enabled: hasHost,
  });

  const loading = catalogQuery.isFetching;
  const loadError = catalogQuery.isError ? describeError(catalogQuery.error) : "";
  const snapshot = catalogQuery.isError ? undefined : catalogQuery.data;
  const providers = snapshot?.providers ?? NO_PROVIDERS;
  const configs = snapshot?.configs ?? NO_CONFIGS;

  const [query, setQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null | undefined>(undefined);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [check, setCheck] = useState<CheckState | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [firstProviderId, setFirstProviderId] = useState<string | null>(null);
  const [editor, setEditor] = useState<ModelProviderInput | null>(null);

  const refresh = () => {
    setCheck(null);
    setNotice(null);
    return catalogQuery.refetch().then(result => result.isSuccess);
  };

  const presetMap = useMemo(() => new Map(BUILTIN_PROVIDER_PRESETS.map((p) => [p.id, p])), []);
  const modelsJsonIds = useMemo(() => new Set(configs.map((config) => config.id)), [configs]);
  const existingProviderIds = useMemo(() => new Set(providers.map((p) => p.id)), [providers]);
  const catalog = useMemo(() => {
    const presetFallbacks: ProviderSummary[] = BUILTIN_PROVIDER_PRESETS.map((preset) => ({
      id: preset.id,
      name: preset.name,
      configured: false,
      keySource: "none",
      baseUrl: preset.baseUrl,
      models: preset.models.map((m) => ({
        id: m.id,
        name: m.name,
        reasoning: m.reasoning,
        ...(m.thinkingLevel ? { thinkingLevel: m.thinkingLevel } : {}),
        input: [...m.input],
        contextWindow: m.contextWindow ?? null,
        maxTokens: m.maxTokens ?? null,
        cost: m.cost ? { input: m.cost.input, output: m.cost.output } : null,
      })),
    }));
    return buildModelCatalog([...presetFallbacks, ...providers]);
  }, [providers]);
  const groups = useMemo(() => groupProviders(providers, query), [providers, query]);

  const availablePresets = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return BUILTIN_PROVIDER_PRESETS.filter((preset) => {
      if (existingProviderIds.has(preset.id)) return false;
      if (!needle) return true;
      return (
        preset.name.toLowerCase().includes(needle) ||
        preset.id.toLowerCase().includes(needle) ||
        preset.subtitle.toLowerCase().includes(needle) ||
        preset.models.some((m) => m.id.toLowerCase().includes(needle) || m.name.toLowerCase().includes(needle))
      );
    });
  }, [existingProviderIds, query]);

  const entries = useMemo<AccordionEntry[]>(() => {
    const list: AccordionEntry[] = [];
    for (const group of groups) {
      for (const provider of group.providers) {
        list.push({
          kind: "provider",
          id: provider.id,
          provider,
          presetMeta: presetMap.get(provider.id),
        });
      }
    }
    for (const preset of availablePresets) {
      list.push({ kind: "preset", id: preset.id, preset });
    }
    return list;
  }, [availablePresets, groups, presetMap]);

  const activeExpandedId = expandedId === undefined ? (entries[0]?.id ?? null) : expandedId;
  const connectedCount = useMemo(() => providers.filter((p) => p.configured).length, [providers]);
  const hidden = useMemo(() => new Set(form.hiddenModels ?? []), [form.hiddenModels]);
  // A saved provider may still be missing a model. Wait for the refreshed catalog,
  // including a manual retry after a failed refresh, before offering the way back.
  const firstProvider = !loading && check?.status !== "error" && notice?.kind !== "error"
    ? providers.find(provider => provider.id === firstProviderId && provider.models.some(
      model => !hidden.has(modelKey(provider.id, model.id)),
    ))
    : undefined;

  const afterConfigChange = async (text: string, nextSelected?: string) => {
    setFirstProviderId(providers.length === 0 && configs.length === 0 && nextSelected ? nextSelected : null);
    const refreshed = await refresh();
    if (nextSelected) {
      setExpandedId(nextSelected);
      setQuery("");
    }
    if (refreshed) {
      setNotice({ kind: "success", text: nextSelected ? `${text}。请点「测试连接」核对模型列表。` : text });
    } else {
      setNotice({ kind: "error", text: `${text}，但目录刷新失败。请刷新目录，无需重复保存。` });
    }
    void reloadProviderCatalog();
  };

  const connect = async (provider: ProviderSummary, apiKey: string) => {
    if (connecting !== null) return false;
    setConnecting(provider.id);
    setNotice(null);
    setCheck(null);
    try {
      await harnessProviders.setKey(provider.id, apiKey, configs.find(item => item.id === provider.id));
      await afterConfigChange(`已保存 ${provider.name} 的密钥`, provider.id);
      return true;
    } catch (error) {
      setCheck({ providerId: provider.id, status: "error", message: `密钥保存失败。${providerProblem(describeError(error), "draft")}` });
      return false;
    } finally {
      setConnecting(null);
    }
  };

  const activatePreset = async (
    preset: BuiltinProviderPreset,
    apiKey: string,
    baseUrl: string,
    selectedIds?: ReadonlySet<string>,
  ) => {
    if (connecting !== null) return;
    setConnecting(preset.id);
    setNotice(null);
    try {
      const chosen = preset.models.filter((m) => !selectedIds || selectedIds.has(m.id));
      const modelsToSave = (chosen.length > 0 ? chosen : preset.models).map((m) => ({ ...m, input: [...m.input] }));
      const draft: ModelProviderInput = {
        originalId: null,
        id: preset.id,
        name: preset.name,
        baseUrl: baseUrl.trim() || preset.baseUrl,
        api: preset.api,
        apiKey: apiKey.trim(),
        keepExistingApiKey: false,
        authHeader: false,
        models: modelsToSave,
      };
      await agent.saveModelProvider(draft);
      await afterConfigChange(`已保存 ${preset.name}`, preset.id);
    } catch (error) {
      setNotice({ kind: "error", text: `保存 ${preset.name} 失败。${providerProblem(describeError(error), "draft")}` });
    } finally {
      setConnecting(null);
    }
  };

  const disconnect = async (provider: ProviderSummary) => {
    if (connecting !== null) return;
    setConnecting(provider.id);
    setNotice(null);
    setCheck(null);
    try {
      await harnessProviders.setKey(provider.id, "", configs.find(item => item.id === provider.id));
      await afterConfigChange(`已移除 ${provider.name} 的密钥`);
    } catch (error) {
      setNotice({ kind: "error", text: `未能移除密钥。${providerProblem(describeError(error), "draft")}` });
    } finally {
      setConnecting(null);
    }
  };

  const runCheck = async (provider: ProviderSummary) => {
    const pending: CheckState = { providerId: provider.id, status: "checking", message: "" };
    setNotice(null);
    setCheck(pending);
    const result = await checkProviderWithElapsed(provider);
    // A later edit, provider switch or second check invalidates the earlier response.
    setCheck(current => current === pending ? result : current);
  };

  const setModelsVisible = (provider: ProviderSummary, modelIds: readonly string[], visible: boolean) => {
    const next = new Set(hidden);
    for (const id of modelIds) {
      if (visible) next.delete(modelKey(provider.id, id));
      else next.add(modelKey(provider.id, id));
    }
    update("hiddenModels", [...next].sort());
  };

  const setModelThinking = useCallback(
    (providerId: string, modelId: string, level: string) => {
      const key = modelThinkingKey(providerId, modelId);
      update("modelThinkingLevels", {
        ...(form.modelThinkingLevels ?? {}),
        [key]: level,
      });
      if (form.provider === providerId && form.model === modelId) {
        update("thinkingLevel", level);
      }
    },
    [form.model, form.modelThinkingLevels, form.provider, update],
  );

  const setModelCustomLevels = useCallback(
    (providerId: string, modelId: string, nextLevels: readonly string[], nextSelectedLevel?: string) => {
      const patched = withModelCustomThinkingLevels(form, providerId, modelId, nextLevels);
      update("modelCustomThinkingLevels", patched.modelCustomThinkingLevels);
      if (patched.customThinkingLevels !== form.customThinkingLevels) {
        update("customThinkingLevels", patched.customThinkingLevels);
      }
      if (nextSelectedLevel !== undefined) {
        const key = modelThinkingKey(providerId, modelId);
        update("modelThinkingLevels", {
          ...(form.modelThinkingLevels ?? {}),
          [key]: nextSelectedLevel,
        });
        if (form.provider === providerId && form.model === modelId) {
          update("thinkingLevel", nextSelectedLevel);
        }
      }
    },
    [form, update],
  );

  const deleteCustom = async (provider: ProviderSummary) => {
    if (!window.confirm(`从 providers.json 删除提供商“${provider.name}”及其模型？`)) return;
    try {
      await agent.deleteModelProvider(provider.id);
      setExpandedId(null);
      await afterConfigChange(`已移除 ${provider.name}`);
    } catch (error) {
      setNotice({ kind: "error", text: `删除失败：${describeError(error)}` });
    }
  };

  return {
    hasHost,
    providers,
    configs,
    loading,
    loadError,
    refresh,
    query,
    setQuery,
    setExpandedId,
    connecting,
    check,
    setCheck,
    notice,
    firstProvider,
    dismissNotice: () => {
      setFirstProviderId(null);
      setNotice(null);
    },
    editor,
    setEditor,
    modelsJsonIds,
    catalog,
    entries,
    activeExpandedId,
    connectedCount,
    hidden,
    connect,
    activatePreset,
    disconnect,
    runCheck,
    setModelsVisible,
    setModelThinking,
    setModelCustomLevels,
    afterConfigChange,
    deleteCustom,
  };
}
