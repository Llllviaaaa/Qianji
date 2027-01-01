import { SettingsTools } from "../settings/SettingsTools";
import { useSyncExternalStore } from "react";
import { ArrowRight, X } from "lucide-react";
import { useFrontendService, useWorkspaceState } from "@qianji/client";
import { clientSlotsRegistry, SlotFactoryHost } from "@qianji/client-slots";
import type { PluginInfo } from "@qianji/protocol";
import { listSidebarPages } from "../../builtin-plugins/core-sidebar/sidebarPins";
import { describeFeature, featurePageId, forBotOnly, isCoreFeature } from "../../builtin-plugins/core-settings/featureCatalog";
import { describeError } from "../../lib/errors";
import { requestOpenSettings } from "../../lib/shellBridge";
import { isTauriDesktop } from "../../lib/tauriRuntime";
import type { AppSettings } from "../../types";
import type { UpdatePreference } from "./FeatureControls";
import { PermissionPreferences } from "./PermissionPreferences";
import { BotExtensionSettings } from "./BotExtensionSettings";
import { CoreCapabilityDrawer } from "./CoreCapabilityDrawer";
import { hasRenderableConfigSchema } from "./PluginConfigSchemaForm";
import { PluginCardDrawer } from "./PluginCardDrawer";
import { usePluginSwitch } from "./PluginSwitch";
import { WorkspaceTrustBanner } from "./WorkspaceTrustBanner";
import { usePluginsPanelState } from "./usePluginsPanelState";
import { statusState } from "./pluginHelpers";

interface Props {
  page: string;
  cwd: string;
  form: AppSettings;
  update: UpdatePreference;
  onClose?: () => void;
}

export function FeatureSettingsPage(props: Props) {
  const state = usePluginsPanelState(props.cwd, props.form, undefined, props.page);
  const query = state.pluginsQuery;
  if (query.isPending) return <div className="plugins-empty" role="status">正在读取设置…</div>;
  if (!query.data) return (
    <div className="plugin-inline-alert error" role="alert">
      无法读取设置。{describeError(query.error)}
      <button type="button" className="secondary-button" onClick={() => void query.refetch()}>重试</button>
    </div>
  );
  const plugin = query.data.find(item => featurePageId(item) === props.page);
  if (!plugin || !describeFeature(plugin)) return (
    <div className="qj-feature-missing" role="status">
      <p>这项功能在当前项目中不可用。请检查插件是否已安装，或项目是否受信任。</p>
      <button type="button" className="secondary-button" onClick={() => requestOpenSettings("plugins")}>查看插件</button>
    </div>
  );
  if (forBotOnly(plugin)) return <BotExtensionSettings id={plugin.id} />;
  return <FeatureBody {...props} state={state} plugin={plugin} />;
}

function FeatureBody({ cwd, plugin, state, form, update, onClose }: Props & {
  plugin: PluginInfo;
  state: ReturnType<typeof usePluginsPanelState>;
}) {
  const feature = describeFeature(plugin);
  const core = isCoreFeature(plugin);
  const graphical = hasRenderableConfigSchema(plugin.configSchema);
  const switching = usePluginSwitch({
    plugin, onNotify: state.setNotice, onRunTask: task => state.actionMutation.mutate(task), onSyncAppSetting: update,
  });
  const busy = switching.pending || state.actionMutation.isPending || state.trustMutation.isPending;
  const error = plugin.error || plugin.clientError?.message || state.clientErrors[plugin.id];
  const status = statusState(plugin, error);
  const label = feature?.label ?? plugin.name;
  const notice = state.notice;
  const relatedLink = plugin.tier === "builtin"
    ? <RelatedFeature plugin={plugin} plugins={state.pluginsQuery.data ?? []} />
    : plugin.enabled && <ExtensionPages id={plugin.id} />;
  const schedule = core && plugin.id === "schedule" && plugin.enabled;
  const toggle = core && plugin.id === "sandbox" ? "启用 Windows 命令沙箱"
    : core && plugin.id === "prompt-context" ? "启用技能和项目上下文"
    : core && plugin.id === "memory" ? "启用记忆功能"
    : core && plugin.id === "hooks" ? "启用脚本插件" : (/^[a-z]/i.test(label) ? "启用 " : "启用") + label;
  const help = core && plugin.id === "sandbox" ? "额外限制进程和环境变量。下方的文件与命令规则可单独设置。"
    : core && plugin.id === "prompt-context" ? "同时管理项目说明、路径规则和对话中的技能命令。"
    : core && plugin.id === "memory" ? "关闭后暂停使用所有记忆，保留已保存的内容。"
    : core ? "更改开关后自动保存。"
    : graphical ? "开关立即生效。下方的选项需点击「保存更改」。"
    : "开关立即生效。插件未提供单独的设置表单。";
  const headerToggle = (!core && plugin.id !== "permission") || (core && plugin.id === "memory");
  const showAtEnd = core && ["mcp", "prompt-context"].includes(plugin.id) && plugin.enabled;
  const EnableLocation = headerToggle ? SettingsTools : "div";
  const enableSwitch = plugin.canDisable !== false && !(core && plugin.id === "hooks" && plugin.enabled) && (
        <EnableLocation>
        <div className="qj-feature-enable" title={help}>
          {!headerToggle && <div>
            {schedule ? <h2>定时任务</h2> : <strong>{toggle}</strong>}
            {!schedule && <small>{plugin.enabled ? help : "已停用。可以先调整选项，重新启用后生效。"}</small>}
          </div>}
          <button type="button" role="switch" aria-label={toggle} aria-description={help} aria-checked={plugin.enabled}
            disabled={busy || state.pluginsQuery.isRefetchError || plugin.status === "untrusted"}
            className={"settings-switch" + (plugin.enabled ? " on" : "")}
            onClick={() => switching.request(!plugin.enabled)}><span /></button>
        </div>
        </EnableLocation>
      );
  const settingsForm = <PluginCardDrawer plugin={plugin} cwd={cwd} busy={busy} stale={state.pluginsQuery.isRefetchError} advancedOnly={core || !graphical} />;
  const options = plugin.id === "permission" && plugin.tier === "builtin";
  return (
    <article className="qj-feature" data-feature-id={plugin.id} aria-label={label + "设置"}>
      {plugin.id === "permission" && plugin.tier === "builtin" && <PermissionPreferences form={form} update={update} />}

      {!showAtEnd && !options && enableSwitch}
      {!plugin.enabled && headerToggle && <p className="qj-paused-hint" role="status">已停用。调整选项并保存后，重新启用即可生效。</p>}
      {state.pluginsQuery.isRefetchError && (
        <div className="plugin-inline-alert error" role="alert">
          <span>刷新失败，已保留当前内容。请重试后再保存。</span>
          <button type="button" className="secondary-button" disabled={state.pluginsQuery.isFetching}
            onClick={() => void state.pluginsQuery.refetch()}>重试</button>
        </div>
      )}
      {switching.dialog}
      {(error || plugin.status === "pending" || plugin.status === "errored") && (
        <div className="plugin-inline-alert error" role="alert">
          <span>{status.label}。{error ?? plugin.missingInject?.join("、")}</span>
          <button type="button" className="secondary-button" onClick={() => requestOpenSettings("plugins")}>
            检查插件
          </button>
        </div>
      )}
      {notice && (
        <div className={"plugins-notice " + notice.kind} role={notice.kind === "error" ? "alert" : "status"}>
          <span>{notice.text}</span>
          <button type="button" className="icon-button" aria-label="关闭提示" onClick={() => state.setNotice(null)}>
            <X size={14} />
          </button>
        </div>
      )}
      {core && <CoreCapabilityDrawer trustBanner={<WorkspaceTrustBanner state={state} />} plugin={plugin} cwd={cwd} isTauri={isTauriDesktop()}
          form={form} onSyncAppSetting={update} skills={state.skills}
          mcpStatuses={state.mcpStatuses} mcpReconnecting={state.mcpReconnectMutation.isPending}
          onReconnectMcp={id => state.mcpReconnectMutation.mutate(id)}
          onMcpServersUpdated={state.scheduleMcpRefresh}
          onNotify={state.setNotice} onCloseSettings={onClose} />}
      {showAtEnd && enableSwitch}
      {!graphical && relatedLink}
      {options ? <details className="qj-feature-more qj-permission-options">
        <summary>审批选项</summary>
        {enableSwitch}
        {settingsForm}
      </details> : settingsForm}
      {graphical && relatedLink}
      {plugin.tier === "builtin" && plugin.enabled && <OpenWorkspaceFeature id={plugin.id} />}
    </article>
  );
}

function OpenWorkspaceFeature({ id }: { id: string }) {
  const navigation = useFrontendService("navigationService");
  const workbench = useFrontendService("workbenchService");
  const destination = id === "web-preview"
    ? { pane: "preview", title: "打开网页预览", description: "在右侧输入网址，或打开保存的常用地址。" }
    : id === "side-chat" ? { pane: "side-chat", title: "打开侧边对话", description: "在当前任务旁边单独讨论问题。" }
    : id === "code-review" ? { pane: "review", title: "查看项目改动", description: "查看工作区的文件差异，按行添加批注。" } : null;
  if (!destination || !navigation || !workbench) return null;
  return <button type="button" className="qj-feature-link" onClick={() => navigation.closeSettings(() => {
    navigation.setShellMode("agent");
    navigation.setHubView(null);
    if (destination.pane === "review") workbench.openReview();
    else workbench.openPane(destination.pane);
  })}>
    <span><strong>{destination.title}</strong><small>{destination.description}</small></span>
    <ArrowRight size={16} aria-hidden="true" />
  </button>;
}

function ExtensionPages({ id }: { id: string }) {
  const navigation = useFrontendService("navigationService");
  useSyncExternalStore(clientSlotsRegistry.subscribe, clientSlotsRegistry.getVersion, clientSlotsRegistry.getVersion);
  const pages = listSidebarPages(clientSlotsRegistry).filter(page => page.pluginId === id);
  if (!navigation || !pages.length) return null;
  return pages.map(page => (
    <button key={page.id} type="button" className="qj-feature-link" onClick={() => navigation.openPluginPage(page.id)}>
      <span><strong>打开{page.label}</strong><small>前往插件页面，查看功能和使用选项。</small></span>
      <ArrowRight size={16} aria-hidden="true" />
    </button>
  ));
}

const related: Record<string, { id: string; description: string }> = {
  "intelligent-ui": { id: "diagram-viewer", description: "设置哪些图表代码可以直接显示为图片。" },
  "diagram-viewer": { id: "intelligent-ui", description: "允许千机在回复中生成可交互的图表和表单。" },
  plan: { id: "goal-tracker", description: "设置多轮任务何时停止，例如达到轮数上限或连续受阻。" },
  "goal-tracker": { id: "plan", description: "在对话里查看每一步的进展。" },
  checkpoints: { id: "smart-rewind", description: "选择撤销消息时要不要同时恢复文件。" },
  "smart-rewind": { id: "checkpoints", description: "自动保存可供恢复的代码版本。" },
};

function RelatedFeature({ plugin, plugins }: { plugin: PluginInfo; plugins: readonly PluginInfo[] }) {
  if (plugin.id === "schedule") return plugin.enabled ? <ScheduledPreferences /> : null;
  const target = related[plugin.id];
  const other = target && plugins.find(item => item.tier === "builtin" && item.id === target.id);
  const details = other && describeFeature(other);
  if (!other || !details) return null;
  return (
    <button type="button" className="qj-feature-link" onClick={() => requestOpenSettings(featurePageId(other))}>
      <span><strong>{details.label}</strong><small>{target.description}</small></span>
      <ArrowRight size={16} aria-hidden="true" />
    </button>
  );
}

function ScheduledPreferences() {
  const navigation = useFrontendService("navigationService");
  const workspace = useWorkspaceState();
  const open = () => navigation?.navigate({ kind: "hub", view: "scheduled" });
  return <SlotFactoryHost factoryKey="host.hub.scheduled" occurrenceKey="preferences-schedule"
    fallback={<button type="button" className="qj-feature-link" onClick={open}>管理定时任务</button>}
    props={{
      cwd: workspace?.cwd ?? "",
      workspaces: workspace?.workspaceOptions ?? [],
      onExpand: open,
      onOpenSession: (cwd: string, file: string) => navigation?.navigate({ kind: "session", cwd, file }),
      onError: (message: string) => navigation?.showToast(message, "error"),
    }}
  />;
}
