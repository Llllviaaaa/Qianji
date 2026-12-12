/**
 * Frontend RPC wrapper for the Harness Host's dynamic plugin kernel and
 * workspace trust gate (ADR 0016).
 */
import type {
  PluginChangedNotification,
  PluginClearClientErrorParams,
  PluginClientBundleParams,
  PluginClientBundleResult,
  PluginConfigureParams,
  PluginInfo,
  PluginInstallParams,
  PluginMutationResult,
  PluginMarketItem,
  PluginMarketListResult,
  PluginMarketInstallParams,
  PluginMarketUpdatePreview,
  PluginReloadParams,
  PluginRemoveParams,
  PluginReportClientErrorParams,
  PluginSetScopeParams,
  PluginSwitchParams,
  PluginSwitchPlan,
  PluginToggleParams,
  PluginUpdateParams,
  WorkspaceTrustChangedNotification,
  WorkspaceTrustListResult,
  WorkspaceTrustSetParams,
} from "@qianji/protocol";
import { harnessRuntimes } from "./harnessRuntime";

type Unsubscribe = () => void;

function withWorkspace<P extends { workspace?: string }>(params: P, workspace?: string): P {
  const raw = typeof params.workspace === "string" ? params.workspace : workspace ?? "";
  const trimmed = raw.trim();
  const next: P = { ...params };
  if (trimmed !== "") next.workspace = trimmed;
  else delete next.workspace;
  return next;
}

export const pluginClient = {
  async list(workspace?: string): Promise<PluginInfo[]> {
    const { plugins } = await harnessRuntimes.call(
      "plugin.list",
      withWorkspace({}, workspace),
    );
    return plugins;
  },

  async marketList(workspace?: string): Promise<PluginMarketItem[]> {
    const { items } = await harnessRuntimes.call("plugin.market.list", withWorkspace({}, workspace));
    return items;
  },

  marketCatalog(workspace?: string, refresh = false): Promise<PluginMarketListResult> {
    return harnessRuntimes.call("plugin.market.list", withWorkspace({ workspace, refresh }));
  },

  marketAddSource(url: string, workspace?: string): Promise<PluginMarketListResult> {
    return harnessRuntimes.call("plugin.market.addSource", withWorkspace({ workspace, url }));
  },

  marketRemoveSource(sourceId: string, workspace?: string): Promise<PluginMarketListResult> {
    return harnessRuntimes.call("plugin.market.removeSource", withWorkspace({ workspace, sourceId }));
  },

  marketSelectSource(sourceId: string, workspace?: string): Promise<PluginMarketListResult> {
    return harnessRuntimes.call("plugin.market.selectSource", withWorkspace({ workspace, sourceId }));
  },

  marketInstall(params: PluginMarketInstallParams): Promise<PluginMutationResult> {
    return harnessRuntimes.call("plugin.market.install", withWorkspace(params));
  },

  marketUpdatePreview(params: PluginMarketInstallParams): Promise<PluginMarketUpdatePreview> {
    return harnessRuntimes.call("plugin.market.previewUpdate", withWorkspace(params));
  },

  enable(params: PluginToggleParams): Promise<PluginMutationResult> {
    return harnessRuntimes.call("plugin.enable", withWorkspace(params));
  },

  disable(params: PluginToggleParams): Promise<PluginMutationResult> {
    return harnessRuntimes.call("plugin.disable", withWorkspace(params));
  },

  setScope(params: PluginSetScopeParams): Promise<PluginMutationResult> {
    return harnessRuntimes.call("plugin.setScope", withWorkspace(params));
  },

  planSwitch(params: PluginSwitchParams): Promise<PluginSwitchPlan> {
    return harnessRuntimes.call("plugin.planSwitch", withWorkspace(params));
  },

  applySwitch(params: PluginSwitchParams & { key: string }): Promise<PluginMutationResult> {
    return harnessRuntimes.call("plugin.applySwitch", withWorkspace(params));
  },

  configure(params: PluginConfigureParams): Promise<PluginMutationResult> {
    return harnessRuntimes.call("plugin.configure", withWorkspace(params));
  },

  reload(params: PluginReloadParams = {}): Promise<PluginMutationResult> {
    return harnessRuntimes.call("plugin.reload", withWorkspace(params));
  },

  install(params: PluginInstallParams): Promise<PluginMutationResult> {
    return harnessRuntimes.call("plugin.install", { ...params });
  },

  update(params: PluginUpdateParams = {}): Promise<PluginMutationResult> {
    return harnessRuntimes.call("plugin.update", { ...params });
  },

  remove(params: PluginRemoveParams): Promise<PluginMutationResult> {
    return harnessRuntimes.call("plugin.remove", withWorkspace(params));
  },

  clientBundle(params: PluginClientBundleParams): Promise<PluginClientBundleResult> {
    return harnessRuntimes.call("plugin.clientBundle", withWorkspace(params));
  },

  reportClientError(params: PluginReportClientErrorParams): Promise<PluginMutationResult> {
    return harnessRuntimes.call("plugin.reportClientError", withWorkspace(params));
  },

  clearClientError(params: PluginClearClientErrorParams): Promise<PluginMutationResult> {
    return harnessRuntimes.call("plugin.clearClientError", withWorkspace(params));
  },

  trustList(workspace?: string): Promise<WorkspaceTrustListResult> {
    return harnessRuntimes.call(
      "workspace.trust.list",
      withWorkspace({}, workspace),
    );
  },

  setTrust(params: WorkspaceTrustSetParams): Promise<WorkspaceTrustListResult> {
    return harnessRuntimes.call("workspace.trust.set", {
      workspace: params.workspace,
      trusted: params.trusted,
    });
  },

  onChanged(listener: (payload: PluginChangedNotification) => void): Unsubscribe {
    return harnessRuntimes.onNotification("plugin/changed", listener);
  },

  onTrustChanged(listener: (payload: WorkspaceTrustChangedNotification) => void): Unsubscribe {
    return harnessRuntimes.onNotification("workspace/trustChanged", listener);
  },
};
