import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { PluginInfo } from "@qianji/protocol";
import { Blocks, Boxes, ChevronDown, ShieldAlert, ShieldCheck, Store, X } from "lucide-react";
import { clientSlotsRegistry } from "@qianji/client-slots";
import { describeError } from "../lib/errors";
import { useAppStore } from "../store";
import { useSyncOnChange } from "../hooks/useSyncOnChange";
import type { AppSettings } from "../types";
import { InstallPluginDialog } from "./plugins/InstallPluginDialog";
import { PluginCard } from "./plugins/PluginCard";
import { useMarketDetailRequest } from "../lib/pluginMarketNavigation";
import { initialMarketView } from "./plugins/pluginMarket";
import { PluginMarketPanel } from "./plugins/PluginMarketPanel";
import type { PluginFilter } from "./plugins/pluginHelpers";
import { PluginsEmptyHub } from "./plugins/PluginsEmptyHub";
import { PluginsHeaderBar } from "./plugins/PluginsHeaderBar";
import { usePluginsPanelState } from "./plugins/usePluginsPanelState";
import { DEFAULTS } from "./settings/settingsPrimitives";
import { isTauriDesktop } from "../lib/tauriRuntime";

export interface PluginsSettingsPanelProps {
  cwd: string;
  hub?: boolean;
  form?: AppSettings;
  onSyncAppSetting?: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
  initialExpandPluginId?: string;
  onDismissHub?: () => void;
}

export function PluginsSettingsPanel({
  cwd,
  hub,
  form,
  onSyncAppSetting,
  initialExpandPluginId,
  onDismissHub,
}: PluginsSettingsPanelProps) {
  const isTauri = isTauriDesktop();
  const panelRef = useRef<HTMLDivElement>(null);
  const storeSettings = useAppStore((s) => s.settings);
  const effectiveForm = useMemo<AppSettings>(
    () => ({ ...DEFAULTS, ...storeSettings, ...form, language: "zh-CN" }),
    [form, storeSettings],
  );
  const handleSyncAppSetting = useCallback(
    <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
      if (onSyncAppSetting) {
        onSyncAppSetting(key, value);
        return;
      }
      const current = useAppStore.getState().settings;
      void useAppStore.getState().saveSettings({ ...DEFAULTS, ...current, [key]: value, language: "zh-CN" });
    },
    [onSyncAppSetting],
  );

  const state = usePluginsPanelState(cwd, effectiveForm, initialExpandPluginId);
  const botMode = effectiveForm.uiShellMode === "bot";
  const request = useMarketDetailRequest();
  const [market, setMarket] = useState(botMode);
  const [marketView, setMarketView] = useState(initialMarketView);
  useSyncOnChange([request?.nonce], () => {
    if (request) setMarket(true);
  });
  useSyncOnChange([initialExpandPluginId], () => {
    if (initialExpandPluginId) setMarket(false);
  });
  const changeView = (next: boolean) => {
    state.setNotice(null);
    state.setConfirmRemoveId(null);
    setMarket(next);
  };
  const manage = (id: string) => {
    changeView(false);
    state.setFilter("all");
    state.setSearch(id);
    requestAnimationFrame(() => {
      const card = panelRef.current?.querySelector<HTMLElement>(`[data-plugin-id="${CSS.escape(id)}"]`);
      card?.scrollIntoView({ block: "nearest" });
      card?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
    });
  };
  const slotsVersion = useSyncExternalStore(
    clientSlotsRegistry.subscribe,
    clientSlotsRegistry.getVersion,
    clientSlotsRegistry.getVersion,
  );
  const dedicatedSettingsPluginIds = useMemo(() => {
    void slotsVersion;
    const ids = new Set<string>();
    // A `settings.pages` entry that names itself in the Settings rail is the plugin's own page.
    for (const entry of clientSlotsRegistry.getEntries("settings.pages")) {
      if (entry.meta?.label !== undefined) ids.add(entry.pluginId);
    }
    return ids;
  }, [slotsVersion]);

  useEffect(() => {
    if (!initialExpandPluginId || state.pluginsQuery.isPending) return;
    const card = panelRef.current?.querySelector<HTMLElement>(`[data-plugin-id="${initialExpandPluginId}"]`);
    card?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [initialExpandPluginId, state.pluginsQuery.isPending]);

  const isSearching = state.search.trim() !== "";
  const effectiveSystemOpen = isSearching || state.systemExpanded;
  const currentTrust = state.trustQuery.data?.current;
  const showTrustCard = currentTrust !== undefined && (
    currentTrust.hasProjectPlugins || currentTrust.hasProjectConfig || currentTrust.trusted
  );
  const busy = state.actionMutation.isPending || state.trustMutation.isPending;

  const filterTabs: ReadonlyArray<{ id: PluginFilter; label: string; count: number }> = [
    { id: "all", label: "全部", count: state.counts.all },
    { id: "bundled", label: "官方插件", count: state.counts.bundled },
    { id: "builtin", label: "核心能力", count: state.counts.builtin },
    { id: "user", label: "已安装", count: state.counts.user },
    { id: "workspace", label: "项目级", count: state.counts.workspace },
  ];
  const visibleGroups = [
    state.installedList.length > 0 ? { id: "installed", title: "已安装扩展", items: state.installedList } : null,
    state.bundledList.length > 0 ? { id: "bundled", title: "官方功能插件", items: state.bundledList } : null,
    state.coreList.length > 0 ? { id: "core", title: "核心智能体能力", items: state.coreList } : null,
  ].filter((g): g is { id: string; title: string; items: PluginInfo[] } => g !== null);
  const showGroupHeadings = visibleGroups.length > 1 || (state.filter === "all" && state.bundledList.length > 0);

  const renderCard = (plugin: PluginInfo, compactSystem = false) => {
    const hasDedicatedSettingsPage = dedicatedSettingsPluginIds.has(plugin.id);
    return (
      <PluginCard
        key={`${plugin.tier}:${plugin.id}`}
        plugin={plugin}
        compactSystem={compactSystem}
        hasDedicatedSettingsPage={hasDedicatedSettingsPage}
        cwd={cwd}
        isTauri={isTauri}
        busy={busy}
        clientError={state.clientErrors[plugin.id]}
        form={effectiveForm}
        onSyncAppSetting={handleSyncAppSetting}
        mcpStatuses={state.mcpStatuses}
        mcpReconnecting={state.mcpReconnectMutation.isPending}
        onReconnectMcp={(serverId) => state.mcpReconnectMutation.mutate(serverId)}
        onMcpServersUpdated={state.scheduleMcpRefresh}
        skills={state.skills}
        onNotify={state.setNotice}
        isEditing={!hasDedicatedSettingsPage && state.editingConfigId === plugin.id}
        onToggleEdit={state.openConfigEditor}
        configDraft={state.configDraft}
        onChangeConfigDraft={state.setConfigDraft}
        onCloseDrawer={() => state.setEditingConfigId(null)}
        onSaveConfig={state.saveConfig}
        confirmRemove={state.confirmRemoveId === plugin.id}
        onSetConfirmRemove={state.setConfirmRemoveId}
        onRunTask={(task) => state.actionMutation.mutate(task)}
        onCloseSettings={onDismissHub}
      />
    );
  };

  return (
    <div ref={panelRef} className="plugins-panel">
      <nav className="plugin-market-nav" aria-label="插件中心">
        {hub && <h1>扩展插件</h1>}
        <button type="button" aria-pressed={!market} onClick={() => changeView(false)}>
          <Blocks size={16} />插件管理
        </button>
        <button type="button" aria-pressed={market} onClick={() => changeView(true)}>
          <Store size={16} />插件市场
        </button>
      </nav>
      {!market && <PluginsHeaderBar
        cwd={cwd}
        busy={busy}
        search={state.search}
        onChangeSearch={state.setSearch}
        filter={state.filter}
        onChangeFilter={state.setFilter}
        filterTabs={filterTabs}
        total={state.total}
        onSkills={state.pluginsQuery.data?.some(item => item.id === "prompt-context") ? () => {
          state.setSearch("技能管理");
          state.setFilter("all");
          state.setEditingConfigId("prompt-context");
          requestAnimationFrame(() => panelRef.current?.querySelector<HTMLInputElement>(
            '[aria-label="搜索 Agent 技能"]',
          )?.focus());
        } : undefined}
        updatableCount={state.updatableCount}
        onOpenInstall={(ch) => {
          state.setNotice(null);
          state.setInstallChannel(ch);
        }}
        onRunTask={(task) => state.actionMutation.mutate(task)}
      />}

          <AnimatePresence initial={false}>
            {state.notice !== null && (
              <motion.div
                className={`plugins-notice ${state.notice.kind}`}
                role="status"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.14 }}
              >
                <span>{state.notice.text}</span>
                <button type="button" className="icon-button" aria-label="关闭提示" onClick={() => state.setNotice(null)}>
                  <X size={13} />
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {market ? (
            <PluginMarketPanel view={marketView} setView={setMarketView} request={request} key={cwd} cwd={cwd} botMode={botMode}
              plugins={state.pluginsQuery.data} clientErrors={state.clientErrors}
              onManage={manage} onInstallOther={() => state.setInstallChannel("local")}
              onResult={state.applyMutationResult} onDismiss={onDismissHub}
              onSyncAppSetting={handleSyncAppSetting} />
          ) : <>
          {showTrustCard && currentTrust !== undefined && (
            <div className={`plugins-trust-banner${currentTrust.trusted ? " trusted" : ""}`}>
              <div className="plugins-trust-body">
                <strong>
                  {currentTrust.trusted ? "工作区已信任（允许加载 .qianji/plugins 项目扩展）" : "工作区尚未信任（已拦截 .qianji/plugins 项目扩展）"}
                </strong>
                <p>
                  <code>{currentTrust.workspace}</code>
                  {currentTrust.pluginIds.length > 0 && ` · 包含：${currentTrust.pluginIds.join("、")}`}
                </p>
              </div>
              <div>
                {currentTrust.trusted ? (
                  <button type="button" className="secondary-button" disabled={busy} onClick={() => state.trustMutation.mutate(false)}>
                    <ShieldAlert size={13} />
                    <span>撤销信任</span>
                  </button>
                ) : (
                  <button type="button" className="primary-button" disabled={busy} onClick={() => state.trustMutation.mutate(true)}>
                    <ShieldCheck size={13} />
                    <span>信任并启用项目插件</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {state.pluginsQuery.isPending ? (
            <div className="plugins-empty">正在读取插件列表…</div>
          ) : state.pluginsQuery.isError ? (
            <div className="plugin-inline-alert error">
              <span>读取插件列表失败：{describeError(state.pluginsQuery.error)}</span>
              <button type="button" className="plugin-ghost-btn" onClick={() => void state.pluginsQuery.refetch()}>重试</button>
            </div>
          ) : state.installedList.length === 0 && state.bundledList.length === 0 && state.coreList.length === 0 && state.systemList.length === 0 ? (
            <PluginsEmptyHub
              cwd={cwd}
              isTauri={isTauri}
              busy={busy}
              isSearching={isSearching}
              filter={state.filter}
              onOpenInstall={(ch) => {
                state.setNotice(null);
                state.setInstallChannel(ch);
              }}
              onRunTask={(task) => state.actionMutation.mutate(task)}
            />
          ) : (
            <div className="plugins-groups">
              {visibleGroups.map((group) => (
                <section key={group.id} className="plugins-group">
                  {showGroupHeadings && (
                    <h2 className="plugins-group-heading">
                      <span>{group.title}</span>
                      <em>{group.items.length}</em>
                    </h2>
                  )}
                  <div className="plugins-bento-grid">{group.items.map((item) => renderCard(item))}</div>
                </section>
              ))}
              {state.systemList.length > 0 && (
                <section className="plugins-group">
                  <button
                    type="button"
                    className="plugins-disclosure-btn"
                    aria-expanded={effectiveSystemOpen}
                    onClick={() => state.setSystemExpanded((v) => !v)}
                  >
                    <span>
                      <Boxes size={13.5} />
                      <span>底层运行时与协议模块（{state.systemList.length} 项）</span>
                    </span>
                    <ChevronDown size={14} className={effectiveSystemOpen ? "open" : ""} />
                  </button>
                  <AnimatePresence initial={false}>
                    {effectiveSystemOpen && (
                      <motion.div
                        className="plugins-bento-grid is-system"
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.14 }}
                      >
                        {state.systemList.map((item) => renderCard(item, true))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </section>
              )}
            </div>
          )}

          </>}
      <AnimatePresence>
        {state.installChannel !== null && (
          <InstallPluginDialog
            isTauri={isTauri}
            initialChannel={state.installChannel}
            onClose={() => state.setInstallChannel(null)}
            onInstalled={(result, label) => {
              state.setInstallChannel(null);
              state.applyMutationResult(result, label);
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
