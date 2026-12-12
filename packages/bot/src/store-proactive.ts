/**
 * Proactive companion settings, encrypted connector secrets & reflection helpers
 * for `BotStateStore`.
 */
import { existsSync, readFileSync } from "node:fs";
import { writeFileAtomic } from "@qianji/kernel";
import type { Credentials } from "@qianji/llm";
import type {
  BotConnectorsConfig,
  BotEmailPreset,
  BotProactivePatch,
  PendingBotApproval,
} from "@qianji/protocol";
import type { ConnectorSecrets } from "./connectors/connector-hub.ts";
import type { NativeConnectors } from "./connectors/native.ts";
import { cloudApiBase } from "./connectors/api-base.ts";
import { checkGitHubOAuthTarget } from "./connectors/oauth-profiles.ts";
import { CredentialWrites } from "./credential-writes.ts";
import { resolveEmailPreset } from "./connectors/email-connector.ts";
import {
  buildDefaultConnectorsConfig,
  buildDefaultPacingConfig,
  type PersistedBotState,
} from "./defaults.ts";

export const EMAIL_SECRET_ID = "bot/email-password";
export const TELEGRAM_SECRET_ID = "bot/telegram-token";
export const FEISHU_SECRET_ID = "bot/feishu-webhook";
export const GITHUB_SECRET_ID = "bot/github-token";
export const NOTION_SECRET_ID = "bot/notion-token";
export const SLACK_SECRET_ID = "bot/slack-webhook";
export const WEBHOOK_SECRET_ID = "bot/custom-webhook-token";

export class BotSecretVault {
  private readonly cache = new Map<string, string>();
  private readonly revisions = new Map<string, AbortController>();
  private readonly writes = new CredentialWrites();

  lease(id: string): AbortSignal {
    const controller = this.revisions.get(id) ?? new AbortController();
    this.revisions.set(id, controller);
    return controller.signal;
  }

  constructor(private readonly credentials?: Credentials) {}

  invalidate(id: string): void {
    this.revisions.get(id)?.abort();
    this.revisions.delete(id);
  }

  async set(id: string, value: string | undefined, signal?: AbortSignal): Promise<void> {
    if (value === undefined) return;
    signal?.throwIfAborted();
    this.invalidate(id);
    const credentials = this.credentials;
    this.cache.delete(id);
    if (credentials?.writable) {
      await this.writes.run(id, async () => {
        signal?.throwIfAborted();
        if (value === "") await credentials.delete(id);
        else await credentials.set(id, value);
      });
    } else if (value !== "") this.cache.set(id, value);
  }

  async get(id: string): Promise<string | undefined> {
    const writing = this.writes.pending(id);
    if (writing) await writing;
    const cached = this.cache.get(id);
    if (cached !== undefined) return cached;
    if (this.credentials) {
      const stored = await this.credentials.get(id).catch(() => undefined);
      if (stored !== undefined && stored !== "") return stored;
    }
    return undefined;
  }

  async has(id: string): Promise<boolean> {
    return (await this.get(id)) !== undefined;
  }
}

export type CredentialSource = NonNullable<PendingBotApproval["connectorSource"]> | "google_calendar";
const credentialsBySource: Partial<Record<CredentialSource, readonly [keyof ConnectorSecrets, string]>> = {
  email: ["emailPassword", EMAIL_SECRET_ID], telegram: ["telegramToken", TELEGRAM_SECRET_ID],
  feishu: ["feishuWebhook", FEISHU_SECRET_ID], github: ["githubToken", GITHUB_SECRET_ID],
  notion: ["notionToken", NOTION_SECRET_ID], slack: ["slackWebhook", SLACK_SECRET_ID],
  custom_webhook: ["customWebhookToken", WEBHOOK_SECRET_ID],
};

export function secretId(source: CredentialSource): string | undefined {
  return credentialsBySource[source]?.[1];
}

export function selectConnectorSecret(source: CredentialSource, credentials: ConnectorSecrets): ConnectorSecrets {
  const field = credentialsBySource[source]?.[0];
  return field ? { [field]: credentials[field] } : {};
}

export async function readConnectorSecrets(
  vault: BotSecretVault, native: NativeConnectors, source: CredentialSource,
): Promise<ConnectorSecrets> {
  const field = credentialsBySource[source];
  if (!field || source === "gmail" || source === "google_calendar") return {};
  const owner = source === "github" ? native.github?.signal : native.signal(source);
  if (!owner || owner.aborted) return {};
  const [key, id] = field;
  const lease = vault.lease(id);
  const secret = await vault.get(id);
  lease.throwIfAborted();
  return owner.aborted ? {} : { [key]: secret };
}

export async function applyConnectorSecretPatch(
  vault: BotSecretVault, patch: BotProactivePatch, cfg?: BotConnectorsConfig, signal?: AbortSignal,
): Promise<void> {
  const github = patch.github;
  const target = github?.apiBase ?? cfg?.github?.apiBase;
  if (patch.appPolicies?.github?.authKind === "oauth") checkGitHubOAuthTarget(target);
  if (github && github.token === undefined && cfg?.github?.hasToken &&
    cloudApiBase("github", target) !== cloudApiBase("github", cfg.github.apiBase)) {
    throw new Error("GitHub 服务地址已变更，请同时提供新地址的令牌或清除旧令牌");
  }
  if (patch.email || patch.appPolicies?.gmail) vault.invalidate(EMAIL_SECRET_ID);
  const updates: [string, string | undefined][] = [
    [EMAIL_SECRET_ID, patch.email?.password], [TELEGRAM_SECRET_ID, patch.meetingsIm?.telegramToken],
    [FEISHU_SECRET_ID, patch.meetingsIm?.feishuWebhook], [GITHUB_SECRET_ID, patch.github?.token],
    [NOTION_SECRET_ID, patch.notion?.token], [SLACK_SECRET_ID, patch.slack?.webhookUrl],
    [WEBHOOK_SECRET_ID, patch.customWebhook?.bearerToken],
  ];
  for (const [id, value] of updates) if (typeof value === "string") await vault.set(id, value, signal);
}

/** Presence hints are non-secret metadata. A snapshot never opens every connector's vault. */
export function updateSecretFlags(cfg: BotConnectorsConfig | undefined, patch: BotProactivePatch): void {
  if (!cfg) return;
  if (typeof patch.email?.password === "string") cfg.email.hasPassword = !!patch.email.password;
  if (typeof patch.meetingsIm?.telegramToken === "string") cfg.meetingsIm.hasTelegramToken = !!patch.meetingsIm.telegramToken;
  if (typeof patch.meetingsIm?.feishuWebhook === "string") cfg.meetingsIm.hasFeishuWebhook = !!patch.meetingsIm.feishuWebhook;
  if (cfg.github && typeof patch.github?.token === "string") cfg.github.hasToken = !!patch.github.token;
  if (cfg.notion && typeof patch.notion?.token === "string") cfg.notion.hasToken = !!patch.notion.token;
  if (cfg.slack && typeof patch.slack?.webhookUrl === "string") cfg.slack.hasWebhookUrl = !!patch.slack.webhookUrl;
  if (cfg.customWebhook && typeof patch.customWebhook?.bearerToken === "string") cfg.customWebhook.hasBearerToken = !!patch.customWebhook.bearerToken;
}

export function seedPersistedBotSessionIds(stateFile: string, target: Set<string>): void {
  if (!existsSync(stateFile)) return;
  try {
    const raw = JSON.parse(readFileSync(stateFile, "utf8")) as Partial<PersistedBotState>;
    if (typeof raw.mainSessionId === "string" && raw.mainSessionId) target.add(raw.mainSessionId);
    for (const sc of raw.sideThreads ?? []) {
      if (typeof sc?.sessionId === "string" && sc.sessionId) target.add(sc.sessionId);
    }
  } catch {
    // Ignore malformed or missing state file until ensureLoaded repairs it
  }
}

export function readPersistedAppPolicySync(stateFile: string, connectorId: string) {
  if (!existsSync(stateFile)) return;
  try {
    const raw = JSON.parse(readFileSync(stateFile, "utf8")) as Partial<PersistedBotState>;
    return raw.connectorConfigs?.appPolicies?.[connectorId];
  } catch {
    return undefined;
  }
}

export function isConnectorWriteAllowed(
  st: PersistedBotState,
  kind: NonNullable<PendingBotApproval["kind"]>,
): boolean {
  const cfg = st.connectorConfigs ?? buildDefaultConnectorsConfig();
  const policyBlocks = (id: string) => cfg.appPolicies?.[id]?.policy === "strict-read-only";
  switch (kind) {
    case "send-email":
      return cfg.email.permission !== "read-only" && !policyBlocks("gmail") && !policyBlocks("outlook");
    case "send-telegram":
      return (cfg.meetingsIm.telegramPermission ?? cfg.meetingsIm.permission) !== "read-only" && !policyBlocks("telegram");
    case "send-feishu":
      return (cfg.meetingsIm.feishuPermission ?? cfg.meetingsIm.permission) !== "read-only" && !policyBlocks("feishu");
    case "send-slack":
      return cfg.slack?.permission !== "read-only" && !policyBlocks("slack");
    case "github-comment":
      return cfg.github?.permission !== "read-only" && !policyBlocks("github");
    case "notion-page":
      return cfg.notion?.permission !== "read-only" && !policyBlocks("notion");
    case "trigger-webhook":
      return cfg.customWebhook?.permission !== "read-only" && !policyBlocks("custom_webhook");
    case "connector-tool":
      return false;
    case "shell":
      return true;
  }
}

export function applyBotProactivePatch(st: PersistedBotState, patch: BotProactivePatch): void {
  const defaults = buildDefaultConnectorsConfig();
  if (!st.pacing) st.pacing = buildDefaultPacingConfig();
  if (!st.connectorConfigs) st.connectorConfigs = defaults;
  if (!st.modelConfig) st.modelConfig = {};

  if (typeof patch.workspaceDir === "string") {
    const trimmed = patch.workspaceDir.trim();
    st.customWorkspaceDir = trimmed !== "" ? trimmed : undefined;
  }

  if (patch.modelConfig) {
    const nextPrimary =
      patch.modelConfig.primary === null ||
      (patch.modelConfig.primary !== undefined && (!patch.modelConfig.primary.provider || !patch.modelConfig.primary.model))
        ? undefined
        : patch.modelConfig.primary !== undefined
          ? patch.modelConfig.primary
          : st.modelConfig.primary;
    const nextPatrol =
      patch.modelConfig.patrol === null ||
      (patch.modelConfig.patrol !== undefined && (!patch.modelConfig.patrol.provider || !patch.modelConfig.patrol.model))
        ? undefined
        : patch.modelConfig.patrol !== undefined
          ? patch.modelConfig.patrol
          : st.modelConfig.patrol;
    st.modelConfig = {
      ...(nextPrimary ? { primary: nextPrimary } : {}),
      ...(nextPatrol ? { patrol: nextPatrol } : {}),
    };
  }

  if (patch.pacing) {
    st.pacing = {
      ...st.pacing,
      ...patch.pacing,
      heartbeatIntervalMinutes: Math.max(1, patch.pacing.heartbeatIntervalMinutes ?? st.pacing.heartbeatIntervalMinutes),
    };
  }

  if (patch.email) {
    const { password: _pw, ...emailRest } = patch.email;
    const prevPreset = st.connectorConfigs.email.preset;
    const nextPreset: BotEmailPreset = emailRest.preset ?? prevPreset;
    const presetDefaults = emailRest.preset && emailRest.preset !== prevPreset && emailRest.preset !== "custom"
      ? resolveEmailPreset(nextPreset)
      : {};
    st.connectorConfigs.email = {
      ...st.connectorConfigs.email,
      ...presetDefaults,
      ...emailRest,
      preset: nextPreset,
    };
  }

  if (patch.calendar) {
    st.connectorConfigs.calendar = {
      ...st.connectorConfigs.calendar,
      ...patch.calendar,
      leadMinutes: Math.max(1, patch.calendar.leadMinutes ?? st.connectorConfigs.calendar.leadMinutes),
    };
    const calItem = st.connectors.find((c) => c.id === "calendar");
    if (calItem) calItem.enabled = st.connectorConfigs.calendar.enabled;
  }

  if (patch.processSensor) {
    st.connectorConfigs.processSensor = {
      ...st.connectorConfigs.processSensor,
      ...patch.processSensor,
      watchedProcesses: (patch.processSensor.watchedProcesses ?? st.connectorConfigs.processSensor.watchedProcesses)
        .map((s) => s.trim())
        .filter(Boolean),
    };
  }

  if (patch.meetingsIm) {
    const { telegramToken: _t, feishuWebhook: _f, ...rest } = patch.meetingsIm;
    st.connectorConfigs.meetingsIm = {
      ...st.connectorConfigs.meetingsIm,
      ...rest,
    };
  }

  if (patch.github) {
    const { token: _t, ...rest } = patch.github;
    const cur = st.connectorConfigs.github ?? defaults.github ?? { enabled: false, permission: "read-only", watchedRepos: [] };
    st.connectorConfigs.github = {
      ...cur,
      ...rest,
      watchedRepos: (rest.watchedRepos ?? cur.watchedRepos).map((r) => r.trim()).filter(Boolean),
    };
  }

  if (patch.notion) {
    const { token: _t, ...rest } = patch.notion;
    const cur = st.connectorConfigs.notion ?? defaults.notion ?? { enabled: false, permission: "read-only", parentPageId: "" };
    st.connectorConfigs.notion = { ...cur, ...rest };
  }

  if (patch.slack) {
    const { webhookUrl: _w, ...rest } = patch.slack;
    const cur = st.connectorConfigs.slack ?? defaults.slack ?? { enabled: false, permission: "ask-write", channelLabel: "" };
    st.connectorConfigs.slack = { ...cur, ...rest };
  }

  if (patch.customWebhook) {
    const { bearerToken: _b, ...rest } = patch.customWebhook;
    const cur = st.connectorConfigs.customWebhook ?? defaults.customWebhook ?? { enabled: false, permission: "ask-write", label: "Zapier / 自定义 Webhook", endpointUrl: "" };
    st.connectorConfigs.customWebhook = { ...cur, ...rest };
  }

  if (patch.appPolicies) {
    const curMap = { ...(st.connectorConfigs.appPolicies ?? {}) };
    for (const [id, entry] of Object.entries(patch.appPolicies)) {
      if (entry === null) {
        delete curMap[id];
        continue;
      }
      const previous = curMap[id];
      // A different plugin or destination must not inherit previous per-tool grants.
      const reset = (entry.pluginBinding !== undefined && entry.pluginBinding !== previous?.pluginBinding) ||
        (entry.authKind !== undefined && previous?.authKind !== entry.authKind) ||
        (entry.authKind === "oauth" && entry.accountLabel !== undefined && entry.accountLabel !== previous?.accountLabel);
      const prev = (!reset && previous) || { policy: "low-risk-auto" };
      curMap[id] = {
        ...prev,
        ...entry,
        ...(entry.actionPermissions
          ? { actionPermissions: { ...(prev.actionPermissions ?? {}), ...entry.actionPermissions } }
          : prev.actionPermissions
            ? { actionPermissions: prev.actionPermissions }
            : {}),
      };
    }
    st.connectorConfigs.appPolicies = curMap;
  }

  if (Array.isArray(patch.mcpServers)) {
    st.connectorConfigs.mcpServers = patch.mcpServers.map((s) => ({ ...s }));
  }
}

export function rememberPreferenceEntry(
  st: PersistedBotState,
  memoryFile: string,
  preference: string,
): boolean {
  const clean = preference.trim().replace(/^[-*]\s+/, "");
  if (clean === "") return false;
  if (st.learnedPreferences.some((p) => p.toLowerCase() === clean.toLowerCase())) {
    return false;
  }
  st.learnedPreferences = [clean, ...st.learnedPreferences].slice(0, 20);
  try {
    const existing = existsSync(memoryFile) ? readFileSync(memoryFile, "utf8") : "# MEMORY.md\n";
    if (!existing.includes(clean)) {
      const next = `${existing.trimEnd()}\n- ${clean}\n`;
      writeFileAtomic(memoryFile, next, { mode: 0o600 });
    }
  } catch {
    // Keep memory state even if disk write fails.
  }
  return true;
}

export function mutateWatchedProcessList(
  st: PersistedBotState,
  processName: string,
  remove = false,
): string[] {
  if (!st.connectorConfigs) st.connectorConfigs = buildDefaultConnectorsConfig();
  const clean = processName.trim();
  if (clean === "") return st.connectorConfigs.processSensor.watchedProcesses;
  const current = st.connectorConfigs.processSensor.watchedProcesses;
  if (remove) {
    st.connectorConfigs.processSensor.watchedProcesses = current.filter(
      (p) => p.toLowerCase() !== clean.toLowerCase(),
    );
  } else if (!current.some((p) => p.toLowerCase() === clean.toLowerCase())) {
    st.connectorConfigs.processSensor.watchedProcesses = [...current, clean];
  }
  return st.connectorConfigs.processSensor.watchedProcesses;
}
