import {
  BOT_CONNECTOR_PLUGIN_IDS, type BotConnectorAvailability, type BotConnectorPluginKey, type BotConnectorTestKind,
  type BotConnectorsConfig, type BotInboxItem, type BotProactivePatch, type BotSnapshotResult, type PendingBotApproval,
} from "@qianji/protocol";
import { profiles, profileKeys as keys, visibleProfiles, patchOwners } from "./legacy-profiles.ts";
import { accountOwner, oauthProfiles, presetOwner, reservedVault, type OAuthProvider } from "./oauth-profiles.ts";
import type { PersistedBotState } from "../defaults.ts";
import type { NativeGitHub, NativeGoogle } from "../native-connector-plugins.ts";

export { presetOwner };
type Source = NonNullable<PendingBotApproval["connectorSource"]>;
const outboundSources = new Map<PendingBotApproval["kind"], Source>([["github-comment", "github"]]);
for (const key of keys) {
  const action = profiles[key].action;
  if (action) outboundSources.set(action, key);
}
export function outboundSource(kind: PendingBotApproval["kind"], cfg?: BotConnectorsConfig): Source | undefined {
  if (kind === "send-email") return cfg?.email.enabled ? "email" : "gmail";
  return outboundSources.get(kind);
}

/** Provider handles live only for the owning Fiber. Never persist a disabled view over the saved account. */
export class NativeConnectors {
  github?: NativeGitHub;
  google?: NativeGoogle;
  private readonly mounts = new Map<BotConnectorPluginKey, AbortSignal>();
  private readonly observers = new Set<(key: BotConnectorPluginKey, signal: AbortSignal) => void>();
  private readonly standalone = new AbortController();

  constructor(readonly managed = false) {}

  mountOAuth(provider: "github", adapter: NativeGitHub): void;
  mountOAuth(provider: "google", adapter: NativeGoogle): void;
  mountOAuth(provider: OAuthProvider, adapter: NativeGitHub | NativeGoogle): void {
    const { signal } = adapter;
    signal.throwIfAborted();
    if (this[provider]) throw new Error("Duplicate OAuth provider " + provider);
    if ("oauthStore" in adapter) this.google = adapter;
    else this.github = adapter;
    signal.addEventListener("abort", () => {
      if (this[provider]?.signal === signal) this[provider] = undefined;
    }, { once: true });
  }

  allowsAccount(id: string, pluginId?: string): boolean {
    const provider = accountOwner(id);
    if (!provider || !this.managed) return true;
    return Boolean(this[provider] && (!pluginId || pluginId === oauthProfiles[provider].pluginId));
  }
  ownsAccount(id: string) {
    const provider = accountOwner(id);
    return !!provider && !!this[provider];
  }

  mount(key: BotConnectorPluginKey, signal: AbortSignal): void {
    signal.throwIfAborted();
    if (this.mounts.has(key)) throw new Error("Duplicate connector " + key);
    this.mounts.set(key, signal);
    signal.addEventListener("abort", () => this.mounts.delete(key), { once: true });
    for (const listener of this.observers) listener(key, signal);
  }

  /** Observe both possible mount orders of capabilities shared with another plugin. */
  observe(listener: (key: BotConnectorPluginKey, signal: AbortSignal) => void): () => void {
    for (const [key, signal] of this.mounts) listener(key, signal);
    this.observers.add(listener);
    return () => { this.observers.delete(listener); };
  }

  signal(key: BotConnectorPluginKey): AbortSignal | undefined {
    return this.managed ? this.mounts.get(key) : this.standalone.signal;
  }
  active(key: BotConnectorPluginKey): boolean { return this.signal(key) !== undefined; }
  require(key: BotConnectorPluginKey): AbortSignal {
    const signal = this.signal(key);
    if (!signal) throw new Error("插件 " + BOT_CONNECTOR_PLUGIN_IDS[key] + " 未启用");
    return signal;
  }
  availability(): BotConnectorAvailability {
    return Object.fromEntries(keys.map(key => [key, this.active(key)])) as BotConnectorAvailability;
  }

  /** A composite patch must be accepted in full before any password is stored. */
  guardPatch(patch: BotProactivePatch, caller?: AbortSignal, current?: BotConnectorsConfig): AbortSignal {
    const owners = patchOwners(patch).map(key => this.require(key));
    if (caller) owners.push(caller);
    if (this.managed) {
      const providers = new Set<OAuthProvider>();
      if (patch.github) providers.add("github");
      for (const [id, policy] of Object.entries(patch.appPolicies ?? {})) {
        const provider = accountOwner(id);
        if (provider && (policy?.authKind ?? current?.appPolicies?.[id]?.authKind) !== "plugin") providers.add(provider);
      }
      for (const provider of providers) {
        const signal = this[provider]?.signal;
        if (!signal) throw new Error(oauthProfiles[provider].name + " 插件未启用");
        owners.push(signal);
      }
    }
    return AbortSignal.any(owners);
  }

  /** A generic diagnostic may use Google only when the matching local account is not selected. */
  diagnosticSignal(kind: BotConnectorTestKind, cfg: BotConnectorsConfig): AbortSignal | undefined {
    if (kind === "github") return this.github?.signal;
    if (kind === "meetings_im") return undefined;
    if ((kind === "calendar" || kind === "email") && !cfg[kind].enabled && this.google) return this.google.signal;
    return this.signal(kind);
  }

  canSense(source: string, cfg?: BotConnectorsConfig): boolean {
    if (source === "all") return true;
    if (source === "github") return Boolean(this.github);
    if (source === "meetings_im") return this.active("meeting_notes") || this.active("telegram");
    if (source === "email" || source === "calendar") {
      return this.active(source) || Boolean(this.google && !cfg?.[source].enabled);
    }
    return (source === "notion" || source === "processes") && this.active(source);
  }

  allowsServer(serverId: string): boolean {
    const owner = presetOwner(serverId);
    return !reservedVault(serverId) && (!owner || this[owner] !== undefined);
  }

  unavailable(kind: PendingBotApproval["kind"], cfg?: BotConnectorsConfig, pinned?: Source): string | undefined {
    const source = outboundSource(kind, cfg);
    if (pinned && source !== pinned) return "外发渠道已变更，请重新创建草稿";
    if (source && accountOwner(source) && cfg?.appPolicies?.[source]?.authKind === "plugin") return "请重新连接原账号";
    if (source === "github") return this.github ? undefined : "GitHub 插件未启用";
    if (source === "gmail") return this.google ? undefined : "Google Workspace 插件未启用";
    if (source && !this.active(source)) return "插件 " + BOT_CONNECTOR_PLUGIN_IDS[source] + " 未启用";
    return undefined;
  }

  canUseApproval(item: PendingBotApproval, cfg?: BotConnectorsConfig): boolean {
    return !this.unavailable(item.kind, cfg, item.connectorSource);
  }

  /** Archive rows survive unmounts, but are no longer inputs to an autonomous turn. */
  messageSignal(mail: BotInboxItem): AbortSignal | undefined {
    if (mail.source === "github") return this.github?.signal;
    if (mail.source === "notion" || mail.source === "telegram") return this.signal(mail.source);
    if (mail.source === "meeting") return this.signal("meeting_notes");
    return /^mail-gmail-(oauth|mcp):/.test(mail.id) ? this.google?.signal : this.signal("email");
  }

  private visibleConfig(cfg: BotConnectorsConfig): BotConnectorsConfig {
    const visible = visibleProfiles(cfg, key => this.active(key));
    for (const [id, policy] of Object.entries(visible.appPolicies)) {
      if (policy.authKind === "plugin" && this.ownsAccount(id)) delete visible.appPolicies[id];
    }
    if (!this.github) {
      if (visible.appPolicies.github?.authKind !== "plugin") delete visible.appPolicies.github;
      if (visible.github) visible.github = { ...visible.github, enabled: false };
    }
    if (!this.google) {
      for (const { id } of oauthProfiles.google.cards) if (visible.appPolicies[id]?.authKind !== "plugin") delete visible.appPolicies[id];
    }
    if (cfg.mcpServers) visible.mcpServers = cfg.mcpServers.filter((s) => this.allowsServer(s.id));
    return visible;
  }

  forPrompt(st: PersistedBotState): PersistedBotState {
    return {
      ...st,
      connectorConfigs: st.connectorConfigs && this.visibleConfig(st.connectorConfigs),
      pendingApprovals: st.pendingApprovals.filter((item) => this.canUseApproval(item, st.connectorConfigs)),
      inboxItems: st.inboxItems.filter((mail) => this.messageSignal(mail)),
      awareness: this.visibleAwareness(st),
    };
  }

  private visibleAwareness(st: Pick<PersistedBotState, "awareness" | "connectorConfigs">) {
    if (!st.awareness) return;
    const awareness = { ...st.awareness };
    if (!this.active("processes")) {
      awareness.activeWindowTitle = undefined;
      awareness.runningWatched = [];
      awareness.busyState = "normal";
    }
    const cached = awareness.calendarSource ?? (st.connectorConfigs?.calendar.enabled ? "ics" : "google");
    if (cached === "ics" ? !this.active("calendar") : !this.google) {
      delete awareness.calendarSource;
      awareness.todayEvents = [];
      awareness.conflictCount = 0;
      awareness.nextMeetingLabel = undefined;
    }
    return awareness;
  }

  snapshot(snap: BotSnapshotResult): BotSnapshotResult {
    const plugins = this.availability();
    const connectors = snap.connectors.filter(({ id }) => {
      if (id === "github") return Boolean(this.github);
      if (id === "custom-webhook") return plugins.custom_webhook;
      return !Object.hasOwn(plugins, id) || plugins[id as BotConnectorPluginKey];
    });
    if (this.google) {
      connectors.push({
        id: "google_drive", name: "Google 云端硬盘", description: "搜索和读取已授权的云端文件",
        enabled: snap.connectorConfigs.appPolicies?.google_drive?.connected === true, permission: "read-only",
      });
    }
    return {
      ...snap, connectors, connectorPlugins: plugins, connectorConfigs: this.visibleConfig(snap.connectorConfigs),
      pendingApprovals: snap.pendingApprovals.filter((item) => this.canUseApproval(item, snap.connectorConfigs)),
      awareness: this.visibleAwareness(snap) ?? snap.awareness,
    };
  }
}
