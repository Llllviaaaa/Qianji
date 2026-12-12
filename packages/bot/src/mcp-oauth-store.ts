/**
 * OS-Keychain-backed MCP OAuth 2.1 & Bearer credential vault.
 *
 * Persists OAuth token sets (`accessToken`, `refreshToken`, `clientId`, `tokenEndpoint`,
 * `resource`, `expiresAt`) in `Credentials` (`mcp-oauth/<serverId>`) so tokens never
 * enter plaintext `settings.json`, and implements `McpHttpAuthProvider` with single-flight
 * proactive pre-expiry renewal and reactive `401 Unauthorized` refresh retry.
 */
import { createHash } from "node:crypto";
import type { Credentials } from "@qianji/llm";
import type { McpHttpAuthProvider } from "@qianji/mcp";
import { CredentialWrites } from "./credential-writes.ts";
import { refreshMcpOAuthToken, type McpOAuthTokenRecord } from "./connectors/mcp-oauth.ts";

const KEY_PREFIX = "mcp-oauth/";
const EXPIRY_SKEW_MS = 60_000;

// A refresh grant can rotate both tokens together. Carry its identity only across
// a successful OAuth refresh, never across manual account replacement.
const refreshedGrants = new WeakMap<McpOAuthTokenRecord, string>();
export function oauthGrantIdentity(record: McpOAuthTokenRecord): string {
  return refreshedGrants.get(record) ?? createHash("sha256").update(record.refreshToken || record.accessToken).digest("hex");
}

export function mcpOAuthSecretKey(serverId: string): string {
  return `${KEY_PREFIX}${serverId.trim()}`;
}

export class McpOAuthTokenStore implements McpHttpAuthProvider {
  private readonly cache = new Map<string, McpOAuthTokenRecord>();
  private readonly inflightRefresh = new WeakMap<McpOAuthTokenRecord, Promise<McpOAuthTokenRecord | undefined>>();
  private readonly grants = new Map<string, AbortController>();
  private readonly writes = new CredentialWrites();
  private readonly persisted = new WeakSet<McpOAuthTokenRecord>();

  constructor(
    private readonly getCredentials: () => Credentials | undefined,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** Bind a caller to the current account, across automatic token refresh but not reconnection. */
  lease(serverId: string): AbortSignal {
    const id = serverId.trim();
    const lease = this.grants.get(id) ?? new AbortController();
    this.grants.set(id, lease);
    return lease.signal;
  }

  invalidate(serverId: string): void {
    const id = serverId.trim();
    const record = this.cache.get(id);
    if (record) {
      this.inflightRefresh.delete(record);
      if (this.persisted.has(record)) this.cache.delete(id);
    }
    const lease = this.grants.get(id);
    this.grants.delete(id);
    lease?.abort();
  }

  async save(serverId: string, record: McpOAuthTokenRecord): Promise<void> {
    const id = serverId.trim();
    if (!id) return;
    this.invalidate(id);
    await this.persist(id, { ...record });
  }

  private async persist(id: string, record: McpOAuthTokenRecord, grantId?: string): Promise<void> {
    if (grantId) refreshedGrants.set(record, grantId);
    const lease = this.lease(id);
    const creds = this.getCredentials();
    if (creds?.writable) {
      await this.writes.run(id, () => creds.set(mcpOAuthSecretKey(id), JSON.stringify({ ...record, grantId })));
      this.persisted.add(record);
    }
    if (!lease.aborted) this.cache.set(id, record);
  }

  async saveStaticBearer(serverId: string, accessToken: string, issuer = "static-bearer"): Promise<void> {
    await this.save(serverId, {
      accessToken: accessToken.trim(),
      tokenType: "Bearer",
      issuer,
      tokenEndpoint: "",
      clientId: "",
    });
  }

  async load(serverId: string): Promise<McpOAuthTokenRecord | undefined> {
    const id = serverId.trim();
    if (!id) return undefined;
    const lease = this.lease(id);
    const writing = this.writes.pending(id);
    if (writing) await writing;
    if (lease.aborted) return undefined;
    const cached = this.cache.get(id);
    if (cached) return cached;
    const creds = this.getCredentials();
    if (!creds) return undefined;
    const raw = await creds.get(mcpOAuthSecretKey(id)).catch(() => undefined);
    if (!raw || lease.aborted) return undefined;
    try {
      const parsed = JSON.parse(raw) as Partial<McpOAuthTokenRecord> & { grantId?: string };
      if (typeof parsed.accessToken !== "string" || !parsed.accessToken) return undefined;
      const record: McpOAuthTokenRecord = {
        accessToken: parsed.accessToken,
        ...(typeof parsed.refreshToken === "string" && parsed.refreshToken ? { refreshToken: parsed.refreshToken } : {}),
        tokenType: typeof parsed.tokenType === "string" && parsed.tokenType ? parsed.tokenType : "Bearer",
        ...(typeof parsed.scope === "string" ? { scope: parsed.scope } : {}),
        issuer: typeof parsed.issuer === "string" ? parsed.issuer : "",
        tokenEndpoint: typeof parsed.tokenEndpoint === "string" ? parsed.tokenEndpoint : "",
        clientId: typeof parsed.clientId === "string" ? parsed.clientId : "",
        ...(typeof parsed.clientSecret === "string" && parsed.clientSecret ? { clientSecret: parsed.clientSecret } : {}),
        ...(typeof parsed.resource === "string" && parsed.resource ? { resource: parsed.resource } : {}),
        ...(typeof parsed.expiresAt === "number" ? { expiresAt: parsed.expiresAt } : {}),
      };
      if (typeof parsed.grantId === "string" && /^[a-f0-9]{64}$/.test(parsed.grantId)) {
        refreshedGrants.set(record, parsed.grantId);
      }
      const newer = this.cache.get(id);
      if (newer) return newer;
      this.persisted.add(record);
      this.cache.set(id, record);
      return record;
    } catch {
      return undefined;
    }
  }

  async delete(serverId: string): Promise<void> {
    const id = serverId.trim();
    if (!id) return;
    this.invalidate(id);
    this.cache.delete(id);
    const creds = this.getCredentials();
    if (creds?.writable) {
      await this.writes.run(id, async () => { await creds.delete(mcpOAuthSecretKey(id)); });
    }
  }

  private async refreshSingleFlight(serverId: string, current: McpOAuthTokenRecord): Promise<McpOAuthTokenRecord | undefined> {
    const existing = this.inflightRefresh.get(current);
    if (existing) return existing;
    const lease = this.lease(serverId);
    const task = (async () => {
      try {
        const next = await refreshMcpOAuthToken(current, this.fetchImpl, lease);
        if (lease.aborted || this.cache.get(serverId) !== current) return undefined;
        const grant = serverId === "google-oauth/gmail" ? oauthGrantIdentity(current) : undefined;
        await this.persist(serverId, next, grant);
        return this.cache.get(serverId) === next ? next : undefined;
      } catch {
        return undefined;
      } finally {
        if (!lease.aborted) this.inflightRefresh.delete(current);
      }
    })();
    this.inflightRefresh.set(current, task);
    return task;
  }

  async headers(serverId: string, _url: string): Promise<Record<string, string> | undefined> {
    const lease = this.lease(serverId);
    let record = await this.load(serverId);
    if (lease.aborted || !record) return undefined;
    if (
      record.expiresAt !== undefined &&
      record.refreshToken &&
      record.tokenEndpoint &&
      record.expiresAt - Date.now() <= EXPIRY_SKEW_MS
    ) {
      const refreshed = await this.refreshSingleFlight(serverId, record);
      if (refreshed) record = refreshed;
    }
    if (lease.aborted) return undefined;
    return {
      Authorization: `${record.tokenType || "Bearer"} ${record.accessToken}`,
    };
  }

  async onUnauthorized(serverId: string, _url: string): Promise<Record<string, string> | undefined> {
    const lease = this.lease(serverId);
    const record = await this.load(serverId);
    if (lease.aborted || !record?.refreshToken || !record.tokenEndpoint) return undefined;
    const refreshed = await this.refreshSingleFlight(serverId, record);
    if (!refreshed || lease.aborted) return undefined;
    return {
      Authorization: `${refreshed.tokenType || "Bearer"} ${refreshed.accessToken}`,
    };
  }
}
