import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { BotConnectorsConfig, PendingBotApproval } from "@qianji/protocol";
import { untilUnmount } from "./bot-features.ts";
import { cloudApiBase } from "./connectors/api-base.ts";
import type { ConnectorSecrets } from "./connectors/connector-provider.ts";
import type { McpOAuthTokenRecord } from "./connectors/mcp-oauth.ts";
import { outboundSource } from "./connectors/native.ts";
import { oauthGrantIdentity } from "./mcp-oauth-store.ts";
import type { PersistedBotState } from "./defaults.ts";
import { secretId, selectConnectorSecret, type BotSecretVault } from "./store-proactive.ts";
import type { BotStateStore } from "./store.ts";

type Source = NonNullable<PendingBotApproval["connectorSource"]>;
type Draft = Omit<PendingBotApproval, "id" | "createdAt" | "expiresAt">;
type Owner = Pick<BotStateStore, "connectorsHub" | "vault" | "getConnectorSecrets"> &
  Partial<Pick<BotStateStore, "persist" | "loadedState">>;
export type SignApproval = (approval: PendingBotApproval) => string;

// The key never enters state.json. Without a persistent credential store, signatures
// intentionally expire when the Host stops. Never auto-sign a draft loaded from disk.
const keyId = "bot/approval-signing-key-v1";
const keys = new WeakMap<BotSecretVault, Promise<string>>();
function signingKey(vault: BotSecretVault, creating: boolean) {
  const existing = keys.get(vault);
  if (existing) return existing;
  const pending = (async () => {
    const stored = await vault.get(keyId);
    if (stored) return stored;
    if (!creating) throw new Error("无法验证旧审批，请拒绝后重新创建草稿");
    const key = randomBytes(32).toString("base64url");
    await vault.set(keyId, key);
    return key;
  })();
  keys.set(vault, pending);
  void pending.catch(() => keys.delete(vault));
  return pending;
}

function route(source: Source, cfg: BotConnectorsConfig) {
  const policy = cfg.appPolicies?.[source];
  const account = [policy?.accountLabel, policy?.authKind, policy?.connected, policy?.connectedAt];
  const { email, meetingsIm: im } = cfg;
  switch (source) {
    case "email":
      return [source, account, email.enabled, email.emailAddress, email.smtpHost, email.smtpPort, email.smtpTls];
    case "gmail":
      return [source, account, cloudApiBase("gmail")];
    case "github":
      return [source, account, cfg.github?.enabled, cloudApiBase("github", cfg.github?.apiBase)];
    case "telegram":
      return [source, account, im.telegramEnabled, im.telegramApiBase, im.telegramChatId];
    case "feishu":
      return [source, account, im.feishuEnabled];
    case "notion":
      return [source, account, cfg.notion?.enabled, cloudApiBase("notion", cfg.notion?.apiBase), cfg.notion?.parentPageId];
    case "slack":
      return [source, account, cfg.slack?.enabled, cfg.slack?.channelLabel];
    case "custom_webhook":
      return [source, account, cfg.customWebhook?.enabled, cfg.customWebhook?.endpointUrl, cfg.customWebhook?.label];
    default:
      throw new Error("该连接器不支持外发");
  }
}

function googleIdentity(record?: McpOAuthTokenRecord) {
  // A normal access-token refresh must keep working for the same refresh grant.
  return record && [record.issuer, record.clientId, record.tokenEndpoint, record.resource, oauthGrantIdentity(record)];
}

function payload(item: PendingBotApproval) {
  return [
    item.id, item.createdAt, item.expiresAt, item.kind, item.connectorSource, item.sessionId,
    item.title, item.commandSignature, item.summary, item.recipient, item.subject, item.draftBody,
  ];
}

function changed(): never {
  throw new Error("外发账号、目的地或草稿已变更，原审批已失效。请拒绝原请求并重新创建草稿。");
}

function matches(actual: string, expected: string) {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function binding(
  store: Owner, st: PersistedBotState, entry: Draft, source: Source, creating: boolean, parent?: AbortSignal,
) {
  const { native } = store.connectorsHub;
  const unavailable = native.unavailable(entry.kind, st.connectorConfigs, entry.connectorSource);
  if (unavailable) throw new Error(unavailable);
  const google = source === "gmail" ? native.google : undefined;
  const owner = source === "gmail" ? google?.signal : source === "github" ? native.github?.signal : native.require(source);
  if (!owner || !st.connectorConfigs) throw new Error("外发插件未启用");
  const id = secretId(source);
  const signals = [owner];
  if (parent) signals.push(parent);
  if (id) signals.push(store.vault.lease(id));
  const signal = AbortSignal.any(signals);
  signal.throwIfAborted();
  const original = JSON.stringify(route(source, st.connectorConfigs));
  const [key, credentials, record] = await untilUnmount(signal, Promise.all([
    signingKey(store.vault, creating),
    id ? store.getConnectorSecrets(source) : {},
    google?.oauthStore.load(google.googleOAuthVaultServerId("gmail")),
  ]));
  const secrets = selectConnectorSecret(source, credentials);
  const grant = JSON.stringify(googleIdentity(record));
  function current() {
    signal.throwIfAborted();
    const cfg = st.connectorConfigs;
    if (!cfg || outboundSource(entry.kind, cfg) !== source || JSON.stringify(route(source, cfg)) !== original) changed();
  }
  current();
  const sign: SignApproval = (item) => {
    current();
    const mac = createHmac("sha256", key)
      .update(JSON.stringify([original, secrets, grant, payload(item)]))
      .digest("base64url");
    return "v1." + mac;
  };
  return { sign, signal, secrets, grant };
}

export async function bindConnectorSource(
  store: Owner, st: PersistedBotState, input: Draft, parent?: AbortSignal,
): Promise<{ entry: Draft; sign?: SignApproval }> {
  const source = outboundSource(input.kind, st.connectorConfigs);
  if (!source) return { entry: input };
  const entry = { ...input, connectorSource: source };
  const { sign } = await binding(store, st, input, source, true, parent);
  return { entry, sign };
}

type Guard = {
  signal: AbortSignal;
  verify: (account?: McpOAuthTokenRecord, dispatch?: boolean) => void;
  begin: () => void;
};
// Bind a single handoff to the exact pending object and credential set. A direct call
// into the hub cannot authorize a delivery by supplying a fabricated draft.
const authorized = new WeakMap<ConnectorSecrets, { item: PendingBotApproval; state: PersistedBotState; guard: Guard }>();

export function takeDeliveryGuard(item: PendingBotApproval, state: PersistedBotState, secrets: ConnectorSecrets): Guard {
  const proof = authorized.get(secrets);
  if (!proof || proof.item !== item || proof.state !== state) throw new Error("外发审批未经验证，请重新创建草稿");
  authorized.delete(secrets);
  proof.guard.verify();
  // Gmail still needs to validate the account bound to its final HTTP request.
  if (item.connectorSource !== "gmail") proof.guard.begin();
  return proof.guard;
}

export async function executeConnectorApproval(store: Owner, st: PersistedBotState, item: PendingBotApproval) {
  const source = outboundSource(item.kind, st.connectorConfigs);
  if (!source || !item.connectorSource || typeof item.connectorBinding !== "string") {
    throw new Error("旧草稿未记录可验证的账号与目的地，请拒绝后重新创建");
  }
  if (item.expiresAt <= Date.now()) throw new Error("外发审批已过期，请重新创建");
  const { sign, signal, secrets, grant } = await binding(store, st, item, source, false);
  let started = false;
  const guard: Guard = {
    signal,
    // The hub takes this guard only after checking its provider and policy. A
    // lost receipt must not make the same approval reusable after a restart.
    begin() {
      if (started) return;
      if (item.deliveryStartedAt !== undefined) throw new Error("外发结果尚未确认，请先核对记录");
      item.deliveryStartedAt = Date.now();
      try {
        store.persist?.();
        started = true;
      } catch (error) {
        delete item.deliveryStartedAt;
        throw error;
      }
    },
    verify(account, dispatch) {
      if (("loadedState" in store && store.loadedState !== st) || !st.pendingApprovals.includes(item) || item.expiresAt <= Date.now() ||
        typeof item.connectorBinding !== "string" || !matches(item.connectorBinding, sign(item))) changed();
      if (account && JSON.stringify(googleIdentity(account)) !== grant) changed();
      if (dispatch) guard.begin();
    },
  };
  guard.verify();
  authorized.set(secrets, { item, state: st, guard });
  try {
    return await store.connectorsHub.executeApprovedOutbound(item, st, secrets);
  } finally {
    authorized.delete(secrets);
  }
}
