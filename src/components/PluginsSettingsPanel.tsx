import { FolderPlus } from "lucide-react";
import { SettingsTools } from "./settings/SettingsTools";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { PluginInfo } from "@qianji/protocol";
import { Blocks, Store, X } from "lucide-react";
import { clientSlotsRegistry } from "@qianji/client-slots";
import { WorkspaceTrustBanner } from "./plugins/WorkspaceTrustBanner";
import { requestOpenSettings } from "../lib/shellBridge";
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
import { contributedSettings } from "../builtin-plugins/core-settings/settingsEntries";
import { CommonPlugins, PluginSettingsDirectory, settingsDirectory } from "./plugins/PluginSettingsDirectory";
import { BuiltinPluginsDisclosure } from "./plugins/BuiltinPluginsDisclosure";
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
  const settingsPages = useMemo(() => {
    void slotsVersion;
    return contributedSettings(clientSlotsRegistry.getEntries("settings.pages"));
  }, [slotsVersion]);

  useEffect(() => {
    if (!initialExpandPluginId || state.pluginsQuery.isPending) return;
    const card = panelRef.current?.querySelector<HTMLElement>(`[data-plugin-id="${initialExpandPluginId}"]`);
    card?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [initialExpandPluginId, state.pluginsQuery.isPending]);

  const directory = useMemo(() => settingsDirectory(state.pluginsQuery.data ?? [], settingsPages, state.search),
    [state.pluginsQuery.data, settingsPages, state.search]);
  const isSearching = state.search.trim() !== "";
  const builtinCount = state.bundledList.length + state.systemList.length;
  const builtinOpen = isSearching || state.systemExpanded || state.filter === "enabled" || state.filter === "disabled";
  // A link to one built-in plugin unfolds the list it sits in.
  const linkedBuiltin = [...state.bundledList, ...state.systemList].some((item) => item.id === initialExpandPluginId);
  useSyncOnChange([linkedBuiltin], () => {
    if (linkedBuiltin) state.setSystemExpanded(true);
  });
  const currentTrust = state.trustQuery.data?.current;
  const showTrustCard = state.filter !== "settings" && currentTrust !== undefined && (
    currentTrust.hasProjectPlugins || currentTrust.hasProjectConfig || currentTrust.trusted ||
    state.filter === "workspace"
  );
  const busy = state.actionMutation.isPending || state.trustMutation.isPending;

  const filterTabs: ReadonlyArray<{ id: PluginFilter; label: string; count: number }> = [
    { id: "all", label: "全部状态", count: state.counts.all },
    { id: "enabled", label: "已启用", count: state.counts.enabled },
    { id: "disabled", label: "已停用", count: state.counts.disabled },
    { id: "settings", label: "可设置", count: directory.reduce((n, group) => n + group.items.length, 0) },
    { id: "user", label: "用户级", count: state.counts.user },
    { id: "workspace", label: "项目级", count: state.counts.workspace },
  ];
  const visibleGroups = [
    state.installedList.length > 0 ? { id: "installed", title: "已安装扩展", items: state.installedList } : null,
    state.coreList.length > 0 ? { id: "core", title: "核心智能体能力", items: state.coreList } : null,
  ].filter((g): g is { id: string; title: string; items: PluginInfo[] } => g !== null);
  const showGroupHeadings = visibleGroups.length > 1 || (state.filter === "all" && builtinCount > 0);

  const renderCard = (plugin: PluginInfo, compactSystem = false) => {
    const dedicatedPage = settingsPages.find(page => page.contributedBy === plugin.id)?.id;
    return (
      <PluginCard
        key={`${plugin.tier}:${plugin.id}`}
        plugin={plugin}
        compactSystem={compactSystem}
        dedicatedPage={dedicatedPage}
        cwd={cwd}
        isTauri={isTauri}
        busy={busy}
        clientError={state.clientErrors[plugin.id]}
        form={effectiveForm}
        onSyncAppSetting={handleSyncAppSetting}
        mcpStatuses={state.mcpStatuses}
        mcpReconnecting={state.mcpReconnectMutation.isPending}
        onReconnectMcp={(serverId) => state.mcpReconnectMutation.mutate(serverId)}
        skills={state.skills}
        onNotify={state.setNotice}
        confirmRemove={state.confirmRemoveId === plugin.id}
        onSetConfirmRemove={state.setConfirmRemoveId}
        onRunTask={(task) => state.actionMutation.mutate(task)}
      />
    );
  };

  const directoryOpen = !market && state.filter === "settings";
  const changeFilter = (next: PluginFilter) => {
    state.setFilter(next);
    panelRef.current?.closest(".settings-page-scroll")?.scrollTo({ top: 0 });
  };
  return (
    <div ref={panelRef} className="plugins-panel" data-directory={directoryOpen || undefined}>
      {!directoryOpen && <SettingsTools>
        <button type="button" className="secondary-button qj-plugin-install" disabled={busy}
          onClick={() => { state.setNotice(null); state.setInstallChannel("local"); }}>
          <FolderPlus size={16} />安装本地插件
        </button>
      </SettingsTools>}
      {!directoryOpen && <nav className="plugin-market-nav" aria-label="插件中心">
        {hub && <h1>插件</h1>}
        <button type="button" aria-pressed={!market} onClick={() => changeView(false)}>
          <Blocks size={16} />已安装
        </button>
        <button type="button" aria-pressed={market} onClick={() => changeView(true)}>
          <Store size={16} />插件市场
        </button>
      </nav>}
      <div className="plugins-panel-body">
      {!market && <PluginsHeaderBar
        cwd={cwd}
        busy={busy}
        search={state.search}
        onChangeSearch={state.setSearch}
        filter={state.filter}
        onChangeFilter={changeFilter}
        filterTabs={filterTabs}
        total={state.total}
        onSkills={state.pluginsQuery.data?.some(item => item.id === "prompt-context") ? () => {
          requestOpenSettings("skills");
        } : undefined}
        updatableCount={state.updatableCount}
        onRunTask={(task) => state.actionMutation.mutate(task)}
      />}

          {/* A notice exiting in the old tab must not shift controls in the new tab mid-click. */}
          <AnimatePresence key={market ? "market" : "management"} initial={false}>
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
          {showTrustCard && <WorkspaceTrustBanner state={state} />}

          {state.pluginsQuery.isPending ? (
            <div className="plugins-empty">正在读取插件列表…</div>
          ) : state.pluginsQuery.isError ? (
            <div className="plugin-inline-alert error">
              <span>读取插件列表失败：{describeError(state.pluginsQuery.error)}</span>
              <button type="button" className="plugin-ghost-btn" onClick={() => void state.pluginsQuery.refetch()}>重试</button>
            </div>
          ) : state.filter === "settings" ? (
            <PluginSettingsDirectory groups={directory} reset={() => { state.setFilter("all"); state.setSearch(""); }} />
          ) : state.installedList.length === 0 && state.coreList.length === 0 && builtinCount === 0 ? (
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
              {state.filter === "all" && !isSearching && !initialExpandPluginId && (
                <CommonPlugins groups={directory} showAll={() => changeFilter("settings")}
                  switches={botMode ? undefined : {
                    busy, onNotify: state.setNotice, onSyncAppSetting: handleSyncAppSetting,
                    onRunTask: task => state.actionMutation.mutate(task),
                  }} />
              )}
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
              <BuiltinPluginsDisclosure
                features={state.bundledList}
                system={state.systemList}
                open={builtinOpen}
                onToggle={() => state.setSystemExpanded((value) => !value)}
                renderCard={renderCard}
              />
            </div>
          )}

          </>}
      </div>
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
