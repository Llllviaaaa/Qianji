/** Coordinates active Bot connectors. Each provider owns its reads, diagnostics, sends and cursors. */
import type { Mcp } from "@qianji/mcp";
import {
  BOT_CONNECTOR_PLUGIN_IDS, type BotConnectorPluginKey, type BotConnectorsConfig,
  type BotConnectorTestKind, type BotLiveAwarenessSummary, type PendingBotApproval,
} from "@qianji/protocol";
import { takeDeliveryGuard } from "../approval-binding.ts";
import { untilUnmount } from "../bot-features.ts";
import { mergeInboxItems } from "../bot-inbox.ts";
import { buildDefaultAwareness, buildDefaultConnectorsConfig, type PersistedBotState } from "../defaults.ts";
import { ensureBotWorkspaceDefaults } from "../store-actions.ts";
import { isConnectorWriteAllowed } from "../store-proactive.ts";
import type { ConnectorDelta, ConnectorProvider, ConnectorSecrets, MountedConnector, PublishInbox } from "./connector-provider.ts";
import { readConnector, type CredentialReader, type DiagnosticResult } from "./connector-test-runner.ts";
import { NativeConnectors, outboundSource } from "./native.ts";
import { profiles, messageKeys as meetings } from "./legacy-profiles.ts";
import { githubProvider, googleProviders } from "./oauth-providers.ts";
import type { ProcessProbeFn } from "./process-sensor.ts";

export type { ConnectorDelta, ConnectorSecrets } from "./connector-provider.ts";

type Source = BotConnectorPluginKey | "github" | "gmail" | "google_calendar";
type Factory = (probe?: ProcessProbeFn) => ConnectorProvider;
const keys = Object.keys(BOT_CONNECTOR_PLUGIN_IDS) as BotConnectorPluginKey[];

function resetFocus(awareness: BotLiveAwarenessSummary): void {
  if (awareness.busyState !== "quiet-hours") awareness.busyState = "normal";
  awareness.runningWatched = [];
  awareness.activeWindowTitle = undefined;
}

function emptyDelta(awareness: BotLiveAwarenessSummary): ConnectorDelta {
  return {
    newEmails: [], conflicts: [], upcomingMeetings: [], freeBlocks: [], completedProcesses: [],
    newMeetingNotes: [], newTelegramMsgs: [], newGitHubItems: [], newNotionPages: [],
    lateNightReminderNeeded: false, awareness,
  };
}

export class ConnectorHub {
  readonly native: NativeConnectors;
  inbox?: typeof mergeInboxItems;
  private getMcp?: () => Mcp | undefined;
  private readonly providers = new Map<BotConnectorPluginKey, MountedConnector>();
  private readonly github = new WeakMap<AbortSignal, MountedConnector>();
  private readonly google = new WeakMap<AbortSignal, ReturnType<typeof googleProviders>>();
  private normalized?: BotConnectorsConfig;
  private awareness?: BotLiveAwarenessSummary;

  constructor(private readonly probeFn?: ProcessProbeFn, standalone?: Record<BotConnectorPluginKey, Factory>) {
    this.native = new NativeConnectors(!standalone);
    if (standalone) {
      this.inbox = mergeInboxItems;
      for (const key of keys) this.mount(key, this.native.require(key), standalone[key]);
    }
  }

  mount(key: BotConnectorPluginKey, signal: AbortSignal, create: Factory): void {
    signal.throwIfAborted();
    const provider = create(this.probeFn);
    this.native.mount(key, signal);
    this.providers.set(key, { ...provider, signal });
    signal.addEventListener("abort", () => {
      if (this.providers.get(key)?.signal !== signal) return;
      this.providers.delete(key);
      if (key === "processes" && this.awareness) resetFocus(this.awareness);
    }, { once: true });
  }

  setMcpGetter(getter: (() => Mcp | undefined) | undefined): void {
    this.getMcp = getter;
  }

  ensureConfig(st: PersistedBotState): void {
    // A snapshot during a sync must not detach the settings object held by the pending operation.
    if (!st.connectorConfigs || st.connectorConfigs !== this.normalized) {
      this.normalized = ensureBotWorkspaceDefaults(st.connectorConfigs ?? buildDefaultConnectorsConfig());
      st.connectorConfigs = this.normalized;
    }
    this.awareness = st.awareness ??= buildDefaultAwareness();
    if (!this.native.active("processes") || !st.connectorConfigs.processSensor.enabled) resetFocus(this.awareness);
  }

  private provider(source: Source): MountedConnector | undefined {
    if (source === "github") {
      const native = this.native.github;
      if (!native || native.signal.aborted) return;
      const provider = this.github.get(native.signal) ?? githubProvider(native);
      this.github.set(native.signal, provider);
      return provider;
    }
    if (source === "gmail" || source === "google_calendar") {
      const native = this.native.google;
      if (!native || native.signal.aborted) return;
      const providers = this.google.get(native.signal) ?? googleProviders(native, () => this.getMcp?.());
      this.google.set(native.signal, providers);
      return providers[source];
    }
    return this.providers.get(source);
  }

  // Resolve against stored settings, never the filtered UI view. Removing a provider
  // must not select a different account for a scheduled sync or a pending reply.
  private selected(source: Source, cfg: BotConnectorsConfig): Source {
    if (source === "email" && !cfg.email.enabled) return "gmail";
    if (source === "calendar" && !cfg.calendar.enabled) return "google_calendar";
    return source;
  }

  private publisher(st: PersistedBotState, delta: ConnectorDelta): PublishInbox {
    const inbox = this.inbox;
    return (items) => {
      (delta.observedMessages ??= []).push(...items);
      inbox?.(st, items);
    };
  }

  async collectDelta(
    st: PersistedBotState, secrets: CredentialReader, nowMs = Date.now(), signal?: AbortSignal,
    only?: BotConnectorTestKind | "gmail" | "google_calendar",
  ): Promise<ConnectorDelta> {
    signal?.throwIfAborted();
    this.ensureConfig(st);
    const cfg = st.connectorConfigs ?? buildDefaultConnectorsConfig();
    const delta = emptyDelta(st.awareness ?? buildDefaultAwareness());
    const publish = this.publisher(st, delta);
    const sources: readonly Source[] = !only ? [...keys, "github"] : only === "meetings_im" ? meetings : [only];
    const request = { cfg, secrets, nowMs, diagnostic: false, automatic: !only };
    const pending = sources.map(async (source) => {
      const selected = this.selected(source, cfg);
      const provider = this.provider(selected);
      if (!provider?.enabled?.(cfg)) return;
      const commit = await readConnector(selected, provider, request, signal);
      return () => {
        if (this.selected(source, cfg) === selected && provider.enabled?.(cfg)) commit(delta, publish);
      };
    });
    const results = await Promise.all(pending);
    signal?.throwIfAborted();
    if (cfg === st.connectorConfigs && delta.awareness === st.awareness) {
      for (const commit of results) commit?.();
    }
    return delta;
  }

  async testConnector(
    kind: BotConnectorTestKind | "gmail" | "google_calendar", st: PersistedBotState, secrets: CredentialReader, owner?: AbortSignal,
    signal: AbortSignal | undefined = owner,
  ): Promise<DiagnosticResult> {
    signal?.throwIfAborted();
    this.ensureConfig(st);
    const cfg = st.connectorConfigs ?? buildDefaultConnectorsConfig();
    const request = { cfg, secrets, nowMs: Date.now(), diagnostic: true };
    const delta = emptyDelta(st.awareness ?? buildDefaultAwareness());
    const publish = this.publisher(st, delta);
    const sources: Source[] = kind === "meetings_im" ? meetings.filter((key) => {
      if (!this.providers.has(key)) return false;
      return profiles[key].summary(cfg).enabled;
    }) : [owner ? kind : this.selected(kind, cfg)];
    if (!sources.length) return { ok: false, message: "未启用会议纪要或消息渠道，请检查对应插件和配置" };
    const pending = sources.map(async (source) => {
      const provider = this.provider(source);
      if (!provider || (owner && provider.signal !== owner)) {
        const name = source === "github" ? "GitHub" : source === "gmail" || source === "google_calendar"
          ? "Google Workspace" : BOT_CONNECTOR_PLUGIN_IDS[source];
        return () => ({ ok: false, message: name + " 插件未启用" });
      }
      return readConnector(source, provider, request, signal);
    });
    const commits = await Promise.all(pending);
    signal?.throwIfAborted();
    if (cfg !== st.connectorConfigs || (!owner && kind !== "meetings_im" && this.selected(kind, cfg) !== sources[0])) {
      return { ok: false, message: "连接器配置已变更，请重新测试" };
    }
    const results = commits.flatMap((commit) => commit(delta, publish) ?? []);
    if (!results.length) return { ok: false, message: "插件未启用或配置已变更，请重新测试" };
    return { ok: results.every((result) => result.ok), message: results.map((item) => item.message).join(" · ") };
  }

  async executeApprovedOutbound(
    approval: PendingBotApproval, st: PersistedBotState, secrets: ConnectorSecrets,
  ): Promise<string> {
    this.ensureConfig(st);
    const cfg = st.connectorConfigs ?? buildDefaultConnectorsConfig();
    const source = outboundSource(approval.kind, cfg);
    if (!source || !approval.kind) throw new Error("未识别的连接器批准项");
    if (this.native.managed && approval.kind === "send-email" && !approval.connectorSource) {
      throw new Error("邮件来源未确认，请重新创建草稿");
    }
    const unavailable = this.native.unavailable(approval.kind, cfg, approval.connectorSource);
    if (unavailable) throw new Error(unavailable);
    if (!isConnectorWriteAllowed(st, approval.kind)) {
      throw new Error("该连接器当前处于「仅只读 (read-only)」权限模式，已拒绝外发操作");
    }
    const provider = this.provider(source);
    if (!provider?.send) throw new Error("外发插件未启用");
    const { signal, verify } = takeDeliveryGuard(approval, st, secrets);
    signal.throwIfAborted();
    const result = await untilUnmount(signal, provider.send({
      cfg, secrets, signal, nowMs: Date.now(), diagnostic: false, verifyAccount: verify,
    }, approval));
    signal.throwIfAborted();
    return result;
  }
}
