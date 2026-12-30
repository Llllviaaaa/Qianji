import { featureName, featuresOf } from "./botFeatures";
import { isAccountCard, providerForPlugin } from "./botAccountConnectors";
import { connectorKey, connectorRoute, mountedConnectors } from "./botConnectorPlugins";
import { useBotSnapshot, botDataStore } from "./botUiAtoms";
import { refreshBotSnapshot } from "./botFeatureRpc";
/**
 * Bot Mode `设置 → 分身 → 分身插件` management pane + reusable `BotPluginConfigModal`
 * (`src/builtin-plugins/bot-mode/BotPluginsSettingsPane.tsx`).
 *
 * Implements 2-layer Agent ⇄ Bot scope controls (`qianji.targets` ceiling +
 * independent user `Agent` / `Bot` toggles) and jumps to plugin-contributed Connectors.
 */
import { useState, type FormEvent, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import {
  ArrowUpRight, Blocks, BookMarked, CalendarClock, Folder, Inbox, Lightbulb, Link2, Monitor, Newspaper, Radar,
  RefreshCw, Search, Settings2, Sparkles, Target, UserRound, Users, type LucideIcon,
} from "lucide-react";
import { useBotRpcService, useFrontendService } from "@qianji/client";
import { Dialog, Switch } from "@qianji/client-primitives";
import { sanitizePreviewUrl, type PluginInfo } from "@qianji/protocol";
import { openBotConnector, useBotUiState } from "./botStore";
import { PluginConfigSchemaForm, configProblem, hasPrivateConfig, hasRenderableConfigSchema } from "./PluginConfigFields";
import { useBotPluginList } from "./useBotPluginList";

type FilterTab = "bot-capable" | "bot-active" | "connectors" | "settings";

function hasEditor(plugin: PluginInfo) {
  return (plugin.configSchema !== undefined || plugin.tier !== "builtin") && plugin.canDisable !== false;
}

const commonNames: Record<string, string> = {
  "diagram-viewer": "图表显示 Mermaid PlantUML",
  "web-preview": "网页预览 预览网址 默认网址 本地预览",
  "bot-email": "外部邮箱 邮件 IMAP SMTP QQ 163 Outlook",
  "bot-feishu": "飞书 群机器人 群消息",
  "bot-telegram": "Telegram 聊天 机器人",
  "bot-ics-calendar": "本地日历 订阅",
  "bot-meeting-notes": "会议纪要目录 文件夹",
};

export function BotPluginConfigModal({
  pluginId,
  pluginName,
  configSchema,
  initialConfig,
  ctx,
  hintMessage,
  onSaved,
  onClose,
}: {
  readonly pluginId: string;
  readonly pluginName: string;
  readonly configSchema?: Record<string, unknown>;
  readonly initialConfig?: Record<string, unknown>;
  readonly ctx?: Context;
  readonly hintMessage?: string;
  readonly onSaved?: () => void | Promise<void>;
  readonly onClose: () => void;
}): ReactElement {
  const rpcService = useBotRpcService(ctx);
  const navigationService = useFrontendService("navigationService", ctx);
  const workspace = useFrontendService("workspaceService", ctx);
  const graphical = hasRenderableConfigSchema(configSchema);
  const [values, setValues] = useState<Record<string, unknown>>(initialConfig ?? {});
  const preview = values.defaultPreviewUrl;
  const problem = pluginId === "web-preview" && graphical && typeof preview === "string" && preview && !sanitizePreviewUrl(preview)
    ? "请使用可预览的 http:// 或 https:// 地址。"
    : configProblem(configSchema, values);
  const [rawJson, setRawJson] = useState(() => JSON.stringify(initialConfig ?? {}, null, 2));
  const [revealed, setRevealed] = useState(false);
  const sensitive = !graphical && hasPrivateConfig(configSchema, initialConfig ?? {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  const dirty = graphical ? JSON.stringify(values) !== JSON.stringify(initialConfig ?? {})
    : rawJson !== JSON.stringify(initialConfig ?? {}, null, 2);
  const closeEditor = () => {
    if (busy) return;
    if (discard) setDiscard(false);
    else if (dirty) setDiscard(true);
    else onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!rpcService || problem || busy || discard || !dirty) return;
    setError("");
    setBusy(true);
    try {
      let nextCfg: Record<string, unknown>;
      if (graphical) {
        nextCfg = { ...(initialConfig ?? {}), ...values };
      } else {
        const parsed = JSON.parse(rawJson || "{}") as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("配置必须是 JSON 对象");
        }
        nextCfg = parsed as Record<string, unknown>;
      }
      await rpcService.call("plugin.configure", { id: pluginId, config: nextCfg });
      await onSaved?.();
      navigationService?.showToast(`已保存「${pluginName}」配置`, "info");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败，请检查输入后重试。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {/* Dialog mounts in a portal. Leave its unsaved marker inside the owning settings page. */}
      {dirty && <span hidden data-settings-dirty="true" />}
      <Dialog open containFocus title={pluginName + "设置"} className="qj-config-dialog"
        onOpenChange={open => { if (!open) closeEditor(); }}>
        <form onSubmit={(e) => void handleSubmit(e)} className="qj-conn-modal-body" data-testid="bot-plugin-config-modal"
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
            event.preventDefault();
            event.stopPropagation();
            if (dirty && !busy && !problem && !discard) event.currentTarget.requestSubmit();
          }}>
          <div className="qj-config-dialog-scroll">
            <p className="qj-conn-hint">{hintMessage ?? "仅修改分身中的设置，不影响普通对话。"}</p>
            {graphical && configSchema ? (
              <PluginConfigSchemaForm pluginId={"bot-" + pluginId} schema={configSchema}
                disabled={busy || discard} value={values} showErrors={dirty} onChange={setValues}
                pickDirectory={workspace ? () => workspace.pickFolder({ select: false }) : undefined} />
            ) : (
              <details className="qj-feature-more" onToggle={event => { if (!event.currentTarget.open) setRevealed(false); }}>
                <summary>高级设置</summary>
                {sensitive && !revealed ? (
                  <div className="qj-private-config">
                    <span>原始配置可能含有密钥，打开后会以明文显示。</span>
                    <button type="button" className="secondary-button" onClick={() => setRevealed(true)}>显示原始配置</button>
                  </div>
                ) : (
                  <textarea aria-label="插件配置 JSON" disabled={busy || discard} rows={5}
                    value={rawJson} onChange={e => setRawJson(e.target.value)} className="qj-conn-input mono" />
                )}
              </details>
            )}
          </div>
          {((dirty && problem) || error) && <p className="qj-conn-hint" role="alert">{problem || error}</p>}
          {/* Do not let a clicked "continue" button become a submit button before the browser's default action. */}
          {discard ? <div key="discard" className="qj-conn-modal-foot" role="group" aria-label="还有未保存的更改">
            <span>放弃修改？</span>
            <button type="button" className="qj-soft-btn qj-conn-pill-btn" onClick={() => setDiscard(false)}>继续编辑</button>
            <button type="button" className="qj-soft-btn qj-conn-pill-btn" onClick={onClose}>放弃更改</button>
          </div> : <div key="edit" className="qj-conn-modal-foot">
            <button type="button" className="qj-soft-btn qj-conn-pill-btn" disabled={busy} onClick={closeEditor}>取消</button>
            <button type="submit" aria-keyshortcuts="Control+s Meta+s" aria-disabled={!dirty || undefined} disabled={busy || !!problem || !rpcService} className="qj-primary-pill-btn qj-conn-pill-btn">
              {busy ? "正在保存…" : "保存并生效"}
            </button>
          </div>}
        </form>
      </Dialog>
    </>
  );
}

const featureIcons: Record<NonNullable<ReturnType<typeof featureName>>, LucideIcon> = {
  inbox: Inbox, liveView: Monitor, soul: UserRound, files: Folder, patrol: Radar,
  feed: Newspaper, ideas: Lightbulb, goals: Target, spaces: Users, memory: BookMarked,
  schedule: CalendarClock, reflection: Sparkles,
};

const CORE_INFRA_IDS = new Set([
  "web-server", "rpc-gateway", "secret-store", "providers", "llm-openai-compat",
  "llm-openai-responses", "llm-anthropic", "llm-gemini", "pricing", "session-jsonl",
  "session-search-fts", "tool-fs", "tool-bash", "tool-output", "tool-guards", "sandbox",
  "sessions-rpc", "commands-rpc", "ui-rpc", "diagnostics", "llm-rpc", "provider-admin",
  "config-rpc", "bot-mode",
]);

export function BotPluginsSettingsPane({ ctx }: { readonly ctx?: Context }): ReactElement {
  const snapshot = useBotSnapshot();
  const flags = featuresOf(snapshot);
  const mounted = mountedConnectors(snapshot);
  const { pluginConnectors } = useBotUiState();
  const rpcService = useBotRpcService(ctx);
  const navigationService = useFrontendService("navigationService", ctx);
  const { plugins, failed, load, accept } = useBotPluginList(ctx);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<FilterTab>("bot-capable");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingPlugin, setEditingPlugin] = useState<PluginInfo | null>(null);

  const toggleBotEnabled = async (p: PluginInfo, next: boolean) => {
    if (!rpcService) return;
    setBusyId(p.id);
    try {
      const result = await rpcService.call("plugin.setScope", { id: p.id, mode: "bot", enabled: next });
      const feature = featureName(p.id);
      const adapter = connectorKey(p.id);
      const plugin = result.plugins?.find(info => info.id === p.id) ?? result.plugin;
      const applied = plugin && plugin.enabled && plugin.scopes?.bot === true;
      if (Array.isArray(result.plugins)) accept(result.plugins);
      if (feature || adapter) await refreshBotSnapshot(rpcService);
      if (!plugin || applied !== next || (feature && featuresOf(botDataStore.get())[feature] !== next)
        || (adapter && mountedConnectors(botDataStore.get())[adapter] !== next)) {
        navigationService?.showToast("插件状态尚未生效，请检查插件错误或连接后重试", "warning");
        return;
      }
      navigationService?.showToast(
        `已${next ? "启用" : "停用"}分身插件「${p.name}」`,
        "info",
      );
    } catch (err) {
      navigationService?.showToast(err instanceof Error ? err.message : "更新插件作用域失败", "warning");
    } finally {
      setBusyId(null);
    }
  };

  const userFacing = (plugins ?? []).filter((p) => !CORE_INFRA_IDS.has(p.id));
  const connectorsOf = (p: PluginInfo) => pluginConnectors
    .filter(item => item.pluginId === p.id && item.pluginEnabled && item.pluginBotEnabled &&
      (!item.nativeOAuth || isAccountCard(item, snapshot)))
    .map((item) => item.connector);
  const needle = search.trim().toLowerCase();
  const filtered = userFacing.filter((p) => {
    const targets = p.targets ?? ["agent", "bot"];
    if (!targets.includes("bot")) return false;
    if (needle && ![p.id, p.name, p.description, commonNames[p.id], ...(p.connectors ?? []).map(item => item.name)]
      .join(" ").toLowerCase().includes(needle)) return false;
    if (tab === "settings") {
      if (hasEditor(p)) return true;
      const adapter = connectorKey(p.id);
      if (adapter) return p.enabled && p.scopes?.bot && mounted[adapter] &&
        p.status === "active" && (adapter !== "processes" || flags.patrol);
      return p.enabled && p.scopes?.bot && p.status === "active" && connectorsOf(p).length > 0;
    }
    if (tab === "bot-active") return p.enabled && p.scopes?.bot === true;
    if (tab === "connectors") {
      return (p.connectors?.length ?? 0) > 0 || connectorsOf(p).length > 0 ||
        !!connectorKey(p.id) || (p.tier === "builtin" && !!providerForPlugin(p.id));
    }
    return true;
  });

  return (
    <div className="qj-conn-dir-wrap" data-testid="bot-plugins-settings-pane">
      <label className="plugins-search-box qj-bot-plugin-search">
        <Search size={15} aria-hidden="true" />
        <input type="search" value={search} aria-label="搜索分身插件" placeholder="搜索分身插件或连接器"
          onChange={event => setSearch(event.target.value)}
          onKeyDown={event => {
            if (event.key !== "Escape" || !search || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            setSearch("");
          }} />
      </label>
      <div className="qj-conn-filter-row">
        <div className="qj-connector-cat-pills" role="tablist" aria-label="插件筛选">
          {([
            ["bot-capable", "全部插件"],
            ["settings", "可设置"],
            ["bot-active", "已在分身启用"],
            ["connectors", "含连接器插件"],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`qj-connector-cat-pill${tab === id ? " active" : ""}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {(!rpcService || failed) && <div className="plugin-inline-alert error" role="alert">
        暂时无法读取分身插件。请检查连接后重试。
        <button type="button" className="secondary-button" disabled={!rpcService} onClick={() => void load()}>重试</button>
      </div>}
      <div className="qj-conn-list">
        {filtered.map((p) => {
          const targets = p.targets ?? ["agent", "bot"];
          const supportsAgent = targets.includes("agent");
          const supportsBot = targets.includes("bot");
          const feature = featureName(p.id);
          const adapter = connectorKey(p.id);
          const Icon = feature ? featureIcons[feature] : adapter ? Link2 : Blocks;
          const botOn = p.enabled && p.scopes?.bot === true;
          const connectors = botOn && p.status === "active" ? connectorsOf(p) : [];
          const ready = adapter && botOn && mounted[adapter] && p.status === "active";
          const needsPatrol = adapter === "processes" && !flags.patrol;

          return (
            <div key={p.id} data-bot-plugin={p.id} className="qj-conn-section-card qj-bot-plugin-row">
              <div className="qj-bot-plugin-heading">
                <div style={{ display: "flex", gap: 10, minWidth: 0 }}>
                  <span className="qj-conn-icon-tile" aria-hidden="true">
                    <Icon size={18} strokeWidth={1.8} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="qj-conn-row-title-line">
                      <span className="qj-conn-row-name">{p.name}</span>
                      {supportsAgent && <span className="qj-conn-row-perm">也可用于对话</span>}
                      {p.tier !== "builtin" && <span className="qj-conn-meta-pill">{p.tier === "workspace" ? "工作区插件" : "外部插件"}</span>}
                    </div>
                    {botOn && ((feature && !flags[feature]) || (adapter && !ready)) && (
                      <div className="qj-conn-row-sub" role="status">插件暂不可用，请检查运行状态或重新启用</div>
                    )}
                    {ready && needsPatrol && <div className="qj-conn-row-sub" role="status">启用巡检后可设置进程感知</div>}
                    {p.description && <div className="qj-conn-row-sub" style={{ whiteSpace: "normal" }}>{p.description}</div>}
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
                  {supportsBot && p.canDisable !== false && (
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                      <span>在分身启用</span>
                      <Switch
                        checked={botOn}
                        disabled={busyId !== null || !rpcService || failed}
                        aria-label={`在分身启用 ${p.name}`}
                        onCheckedChange={(checked) => void toggleBotEnabled(p, checked)}
                      />
                    </label>
                  )}
                </div>
              </div>

              {(connectors.length > 0 || (ready && !needsPatrol) || p.tier !== "builtin" || p.configSchema) && (
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {adapter && ready && !needsPatrol && (
                      <button type="button" className="qj-soft-btn qj-conn-pill-btn" onClick={() => openBotConnector(connectorRoute(adapter), "plugins")}>
                        连接设置 <ArrowUpRight size={12} />
                      </button>
                    )}
                    {connectors.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="qj-soft-btn qj-conn-pill-btn"
                        onClick={() => openBotConnector(c.id, "plugins")}
                      >
                        <span>连接器：{c.name}</span>
                        <ArrowUpRight size={12} />
                      </button>
                    ))}
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    {hasEditor(p) && (
                      <button type="button" className="qj-soft-btn qj-conn-pill-btn" onClick={() => setEditingPlugin(p)}>
                        <Settings2 size={12} />
                        <span>设置</span>
                      </button>
                    )}
                    {p.tier !== "builtin" && (
                      <button
                        type="button"
                        className="qj-soft-btn qj-conn-pill-btn"
                        onClick={() => void rpcService?.call("plugin.reload", { id: p.id }).then(() => load())}
                      >
                        <RefreshCw size={12} />
                        <span>重新加载</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {rpcService && !failed && filtered.length === 0 && (
          <div className="qj-soft-empty" role="status">
            {!plugins ? "正在读取分身插件…" : needle ? "没有匹配的分身插件，试试其他关键词。" : "此分类下暂时没有插件。"}
            {plugins && (needle || tab !== "bot-capable") && (
              <button type="button" className="qj-bset-text-link" onClick={() => {
                setSearch("");
                setTab("bot-capable");
              }}>查看全部插件</button>
            )}
          </div>
        )}
      </div>

      {editingPlugin && (
        <BotPluginConfigModal
          pluginId={editingPlugin.id}
          pluginName={editingPlugin.name}
          configSchema={editingPlugin.configSchema}
          initialConfig={editingPlugin.config}
          ctx={ctx}
          onSaved={load}
          onClose={() => setEditingPlugin(null)}
        />
      )}
    </div>
  );
}
