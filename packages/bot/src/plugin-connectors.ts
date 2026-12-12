/**
 * Pure in-memory `ctx.connectors` Cordis service (`HostConnectorsService`)
 * allowing Host plugins to register dynamic Connectors with custom `connect`,
 * `disconnect`, `status`, and Heartbeat `patrol` lifecycle hooks.
 */
import { bindCallerEffect, getCurrentMountingPluginId } from "@qianji/kernel";
import type { ConnectorAuthMode, ConnectorCategory } from "@qianji/protocol";
import { Context, Service } from "@deepseek-ai/cordis";
import type { PluginConnectorManifest } from "@qianji/protocol";
import { isOAuthMount } from "./connectors/oauth-profiles.ts";

export interface HostConnectorPatrolDelta {
  title: string;
  summary: string;
  seedPrompt?: string;
}

export interface HostConnectorRegistration {
  id: string;
  /** A dedicated settings entry replaces the generic account card. */
  dedicatedSettings?: boolean;
  /** Mount subscriptions and background adapters for exactly this registration. */
  mount?: (signal: AbortSignal) => void;
  pluginId?: string;
  name?: string;
  tagline?: string;
  description?: string;
  category?: ConnectorCategory;
  publisher?: string;
  authLabel?: string;
  nativeOAuth?: "github" | "google";
  authMode?: ConnectorAuthMode;
  browserAuthUrl?: string;
  mcpUrl?: string;
  trustedReadOnly?: boolean;
  icon?: string;
  iconBg?: string;
  featured?: boolean;
  starterPrompts?: string[];
  connect?: (ctx: { config: Record<string, unknown>; forceInteractive?: boolean }) => Promise<{
    connected?: boolean;
    accountLabel?: string;
    requireConfigModal?: boolean;
    message?: string;
  }>;
  disconnect?: () => Promise<void> | void;
  status?: (signal?: AbortSignal) =>
    | Promise<{ connected: boolean; accountLabel?: string; error?: string }>
    | { connected: boolean; accountLabel?: string; error?: string };
  patrol?: (signal?: AbortSignal) => Promise<HostConnectorPatrolDelta[]>;
}

export interface StoredHostConnector extends HostConnectorRegistration {
  readonly pluginId: string;
  readonly signal: AbortSignal;
}

declare module "@deepseek-ai/cordis" {
  interface Context {
    connectors: HostConnectorsService;
  }
}

export class HostConnectorsService extends Service {
  private readonly entries = new Map<string, StoredHostConnector>();
  private readonly listeners = new Set<() => void>();

  constructor(ctx: Context) {
    super(ctx, "connectors");
  }

  register(registration: HostConnectorRegistration): () => void {
    const id = registration.id.trim();
    if (!id) throw new Error("Connector id must be non-empty");
    const pluginId = registration.pluginId?.trim() || getCurrentMountingPluginId() || "external";
    if (this.entries.has(id)) throw new Error("Connector is already registered: " + id);
    const owner = new AbortController();
    const stored: StoredHostConnector = { ...registration, id, pluginId, signal: owner.signal };
    try { registration.mount?.(owner.signal); }
    catch (error) { owner.abort(); throw error; }
    if (stored.nativeOAuth && !isOAuthMount(owner.signal)) delete stored.nativeOAuth;
    this.entries.set(id, stored);
    this.notify();
    return bindCallerEffect(
      this.ctx,
      () => {
        if (this.entries.get(id) === stored) {
          this.entries.delete(id);
          owner.abort();
          this.notify();
        }
      },
      `connectors.register:${id}`,
    );
  }

  get(connectorId: string): StoredHostConnector | undefined {
    return this.entries.get(connectorId);
  }

  list(): StoredHostConnector[] {
    return [...this.entries.values()];
  }

  listByPlugin(pluginId: string): StoredHostConnector[] {
    return [...this.entries.values()].filter((c) => c.pluginId === pluginId);
  }

  toManifest(entry: StoredHostConnector, fallbackPublisher: string): PluginConnectorManifest {
    return {
      id: entry.id,
      name: entry.name?.trim() || entry.id,
      tagline: entry.tagline?.trim() || `${entry.name?.trim() || entry.id} 插件连接器`,
      ...(entry.description ? { description: entry.description } : {}),
      category: entry.category ?? "automation",
      publisher: entry.publisher?.trim() || fallbackPublisher,
      ...(entry.authLabel ? { authLabel: entry.authLabel } : {}),
      ...(entry.authMode ? { authMode: entry.authMode } : {}),
      ...(entry.browserAuthUrl ? { browserAuthUrl: entry.browserAuthUrl } : {}),
      ...(entry.mcpUrl ? { mcpUrl: entry.mcpUrl } : {}),
      ...(entry.trustedReadOnly !== undefined ? { trustedReadOnly: entry.trustedReadOnly } : {}),
      ...(entry.icon ? { icon: entry.icon } : {}),
      ...(entry.iconBg ? { iconBg: entry.iconBg } : {}),
      ...(entry.featured !== undefined ? { featured: entry.featured } : {}),
      ...(entry.starterPrompts ? { starterPrompts: entry.starterPrompts } : {}),
    };
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // Ignore listener errors.
      }
    }
  }
}
