// Dynamic plugins and workspace trust (ADR 0016).

/** Which tier a plugin comes from. `workspace` overrides `user`, which overrides `builtin`. */
import type { BotActionPermissionLevel } from "./bot-connectors.ts";

export type ConnectorCategory = "office" | "dev" | "automation";
export type ConnectorAuthMode = "plugin" | "browser" | "mcp-oauth" | "mcp-direct";
export type PluginTier = "builtin" | "user" | "workspace";

/** Runtime mode target (`agent` workbench vs `bot` companion). */
export type PluginTargetMode = "agent" | "bot";

/** Per-mode enablement state within a plugin's declared `targets` ceiling. */
export interface PluginModeScopes {
  agent: boolean;
  bot: boolean;
}

/** Connector metadata contributed by a plugin (`qianji.connectors` or `ctx.connectors`). */
export interface PluginConnectorManifest {
  id: string;
  name: string;
  tagline: string;
  description?: string;
  category?: ConnectorCategory;
  publisher?: string;
  authLabel?: string;
  authMode?: ConnectorAuthMode;
  browserAuthUrl?: string;
  mcpUrl?: string;
  trustedReadOnly?: boolean;
  icon?: string;
  iconBg?: string;
  featured?: boolean;
  starterPrompts?: string[];
  capabilities?: Array<{
    id: string;
    label: string;
    kind: "read" | "write";
    defaultPerm?: BotActionPermissionLevel;
  }>;
}

/** Runtime lifecycle state of a plugin. `pending` means enabled, waiting on required `inject` services. */
export type PluginStatus = "active" | "pending" | "disabled" | "errored" | "untrusted";

/** Browser shared module specifiers externalized by the client bundler and provided by the renderer runtime. */
export const CLIENT_SHARED_EXTERNALS = [
  "react",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
  "react-dom",
  "react-dom/client",
  "cordis",
  "@deepseek-ai/cordis",
  "@deepseek-ai/schemastery",
  "schemastery",
  "@qianji/client",
  "@qianji/client-slots",
  "@qianji/client-store",
  "@qianji/client-primitives",
  "@qianji/protocol",
  "dsh-better-sidebar",
  "dsh-better-sidebar/client",
  "lucide-react",
] as const;

export interface PluginClientError {
  phase: "load" | "render";
  message: string;
  stack?: string;
  etag?: string;
}

/** How an external plugin was installed. */
export type PluginInstallChannel = "local" | "archive" | "git" | "npm";

export type PluginMarketArtifact =
  | { type: "bundle"; url: string; sha256: string }
  | { type: "github"; repository: string; commit: string; path?: string }
  | { type: "npm"; package: string };

export interface PluginMarketSource {
  id: string;
  name: string;
  url: string;
  official: boolean;
  status: "idle" | "ready" | "cached" | "error";
  count: number;
  fetchedAt?: string;
  error?: string;
}

export interface PluginMarketItem {
  id: string;
  name: string;
  description: string;
  author: string;
  sourceUrl: string;
  version: string;
  category: string;
  keywords: string[];
  capabilities: string[];
  compatibility: string;
  targets: PluginTargetMode[];
  kind: "builtin" | "market" | "theme";
  sourceId?: string;
  sourceName?: string;
  revision?: string;
  source?: PluginMarketArtifact;
  usage?: string;
  changelog?: string;
  publishedAt?: string;
  minHostVersion?: string;
  maxHostVersion?: string;
  screenshots?: string[];
  downloadCount?: number;
  icon?: string;
  status: "available" | "installed" | "update" | "blocked" | "builtin";
  installedVersion?: string;
  reason?: string;
}

export interface PluginMarketListResult {
  items: PluginMarketItem[];
  sources: PluginMarketSource[];
  /** "all" includes local entries; "local" skips online directories. */
  activeSourceId: string;
}

export interface PluginMarketListParams extends PluginListParams {
  refresh?: boolean;
}

/** Remote installs bind confirmation to the observed source, entry and exact revision. */
export interface PluginMarketInstallParams {
  id: string;
  sourceId?: string;
  revision?: string;
  version: string;
  workspace?: string;
  /** Required only when replacing an older market version. Bound to both manifest summaries. */
  updateKey?: string;
}

export interface PluginMarketManifestSummary {
  version: string;
  source: string;
  /** Null means no entry. Omission means the actual path is not knowable without installing the package. */
  host?: string | null;
  client?: string | null;
  targets?: PluginTargetMode[];
  inject: string[];
  dependencies: { name: string; kind: "dependencies" | "optionalDependencies" | "peerDependencies"; range: string }[];
}

export interface PluginMarketUpdatePreview {
  current: PluginMarketManifestSummary;
  next: PluginMarketManifestSummary;
  notes: string[];
  key: string;
}

export interface PluginInstallOrigin {
  channel: PluginInstallChannel | "market";
  sourceId?: string;
  sourceName?: string;
  revision?: string;
  sourceSpec?: string;
  kind?: "market" | "theme";
  /** Original path, package specifier, or repository URL. */
  spec: string;
  installedAt: string;
  updatedAt?: string;
}

export interface PluginInfo {
  /** Catalog metadata read only from a Host-provided bundled plugin directory. */
  bundledListing?: Pick<PluginMarketItem, "author" | "category" | "keywords" | "capabilities" | "compatibility"> & {
    order?: number;
  };
  /** Stable identifier (for example `plan`, `mcp`, or `@scope/my-plugin`). */
  id: string;
  /** Human-readable title. */
  name: string;
  version: string;
  description?: string;
  tier: PluginTier;
  status: PluginStatus;
  enabled: boolean;
  /** False when a built-in host transport gateway plugin cannot be disabled while the RPC host is running. */
  canDisable?: boolean;
  /** True when a user or workspace plugin replaces a built-in plugin with the same `id`. */
  overridesBuiltin: boolean;
  /** True when this plugin entry can be removed (for example an external plugin or user override). */
  removable: boolean;
  /** True when the plugin declares a host entry. */
  hasHost: boolean;
  /** True when the plugin declares a client UI bundle. */
  hasClient: boolean;
  /** True when a disk-backed plugin provides a companion `skills/` directory. */
  hasSkills?: boolean;
  /** Relative URL path on the Host WebServer (`/plugins/<encodedId>/client.js`) when `hasClient` is true. */
  clientPath?: string;
  /** Content revision hash of the client bundle, when `hasClient` is true; changes trigger UI HMR. */
  clientEtag?: string;
  /** Absolute directory path for disk-backed (`builtin`, `user`, and `workspace`) plugins. */
  dir?: string;
  /** Workspace root when `tier === "workspace"`. */
  workspace?: string;
  /** File-watch hot reload enabled (external plugins only). */
  watch: boolean;
  /** Installation provenance for `user` plugins installed through the manager. */
  origin?: PluginInstallOrigin;
  /** Current plugin configuration object. */
  config?: Record<string, unknown>;
  /** Optional JSON Schema describing `config` for settings UI rendering. */
  configSchema?: Record<string, unknown>;
  /** Declared Cordis service dependencies (`inject`). */
  inject?: string[];
  /** Declared Cordis service capabilities provided (`provides`). */
  provides?: string[];
  /** Resolved plugin prerequisites in this Host. Optional capabilities never trigger automatic steps. */
  dependencies?: PluginDependency[];
  /** Required service names still missing when `status === "pending"`. */
  missingInject?: string[];
  /** Last load or HMR error message when `status === "errored"` or a reload rolled back. */
  error?: string;
  /** Latest client-side load or render error reported by the renderer, if any. */
  clientError?: PluginClientError;
  /** Declared compatible host modes (`agent`, `bot`, or both). */
  targets?: PluginTargetMode[];
  /** Effective per-mode enablement state within `targets`. */
  scopes?: PluginModeScopes;
  /** Connectors contributed by this plugin (`qianji.connectors` / `ctx.connectors`). */
  connectors?: PluginConnectorManifest[];
}

export interface PluginSetScopeParams {
  id: string;
  mode: PluginTargetMode;
  enabled: boolean;
  workspace?: string;
}

export interface PluginDependency {
  id: string;
  reason: string;
  required: boolean;
}

export interface PluginSwitchParams extends PluginListParams {
  mode: PluginTargetMode;
  changes: { id: string; enabled: boolean }[];
}

export interface PluginSwitchStep {
  id: string;
  name: string;
  version: string;
  tier: PluginTier;
  enabled: boolean;
  automatic: boolean;
  reason: string;
}

export interface PluginSwitchPlan {
  /** Single-use receipt bound to the current Host, workspace, input and preview. */
  key: string;
  mode: PluginTargetMode;
  steps: PluginSwitchStep[];
  impacts: { id: string; name: string; reason: string }[];
  blockers: string[];
  warnings: string[];
}

export interface PluginListParams {
  /** Optional active workspace path so `<workspace>/.qianji/plugins` entries are included. */
  workspace?: string;
}

export interface PluginListResult {
  plugins: PluginInfo[];
}

export interface PluginToggleParams {
  id: string;
  workspace?: string;
  watch?: boolean;
}

export interface PluginConfigureParams {
  id: string;
  config: Record<string, unknown>;
  watch?: boolean;
  workspace?: string;
}

export interface PluginReloadParams {
  /** Reload one plugin by `id`, or rescan and reload all plugins when omitted. */
  id?: string;
  workspace?: string;
}

export interface PluginInstallParams {
  channel: PluginInstallChannel;
  /** Local folder/archive path, Git URL (`github:owner/repo` / `https://...`), or npm package spec (`pkg@version`). */
  spec: string;
  /** For `local` channel: link the directory in place (default `true`, enables `watch`) instead of copying it into `<dataDir>/plugins`. */
  link?: boolean;
  /** Enable file watching after install (defaults to `true` for linked `local` plugins, `false` otherwise). */
  watch?: boolean;
}

export interface PluginUpdateParams {
  /** Update one installed `user` plugin by `id`, or all updatable `git`/`npm` plugins when omitted. */
  id?: string;
}

export interface PluginRemoveParams {
  id: string;
  workspace?: string;
}

export interface PluginMutationResult {
  plugin?: PluginInfo;
  plugins: PluginInfo[];
}

export interface PluginClientBundleParams {
  id: string;
  workspace?: string;
  ifNoneMatch?: string;
}

export interface PluginClientBundleResult {
  notModified: boolean;
  etag: string;
  code?: string;
}

export interface PluginReportClientErrorParams {
  id: string;
  phase: "load" | "render";
  message: string;
  stack?: string;
  etag?: string;
  workspace?: string;
}

export interface PluginClearClientErrorParams {
  id: string;
  workspace?: string;
}

/** Notification `plugin/changed`. */
export interface PluginChangedNotification {
  reason: "installed" | "updated" | "removed" | "toggled" | "configured" | "reloaded" | "hmr" | "trust" | "clientError";
  changedIds: string[];
  plugins: PluginInfo[];
}

export interface WorkspaceTrustEntry {
  path: string;
  trustedAt: string;
}

export interface WorkspaceTrustStatusParams {
  workspace?: string;
}

export interface WorkspaceTrustListResult {
  trusted: WorkspaceTrustEntry[];
  /** Present when `workspace` was passed: trust state and whether `.qianji/plugins` or `.qianji/harness.json` exists. */
  current?: {
    workspace: string;
    trusted: boolean;
    hasProjectPlugins: boolean;
    hasProjectConfig: boolean;
    pluginIds: string[];
  };
}

export interface WorkspaceTrustSetParams {
  workspace: string;
  trusted: boolean;
}

/** Notification `workspace/trustChanged`. */
export interface WorkspaceTrustChangedNotification {
  workspace: string;
  trusted: boolean;
  trustedList: WorkspaceTrustEntry[];
}

/** Declared shapes of the plugin and workspace-trust methods. */
export interface PluginRpcMethodMap {
  "plugin.list": { params: PluginListParams; result: PluginListResult };
  "plugin.market.list": { params: PluginMarketListParams; result: PluginMarketListResult };
  "plugin.market.addSource": { params: PluginListParams & { url: string }; result: PluginMarketListResult };
  "plugin.market.removeSource": { params: PluginListParams & { sourceId: string }; result: PluginMarketListResult };
  "plugin.market.selectSource": { params: PluginListParams & { sourceId: string }; result: PluginMarketListResult };
  "plugin.market.install": { params: PluginMarketInstallParams; result: PluginMutationResult };
  "plugin.market.previewUpdate": { params: PluginMarketInstallParams; result: PluginMarketUpdatePreview };
  "plugin.enable": { params: PluginToggleParams; result: PluginMutationResult };
  "plugin.disable": { params: PluginToggleParams; result: PluginMutationResult };
  "plugin.configure": { params: PluginConfigureParams; result: PluginMutationResult };
  "plugin.reload": { params: PluginReloadParams; result: PluginMutationResult };
  "plugin.install": { params: PluginInstallParams; result: PluginMutationResult };
  "plugin.update": { params: PluginUpdateParams; result: PluginMutationResult };
  "plugin.remove": { params: PluginRemoveParams; result: PluginMutationResult };
  "plugin.setScope": { params: PluginSetScopeParams; result: PluginMutationResult };
  "plugin.planSwitch": { params: PluginSwitchParams; result: PluginSwitchPlan };
  "plugin.applySwitch": { params: PluginSwitchParams & { key: string }; result: PluginMutationResult };
  "plugin.clientBundle": { params: PluginClientBundleParams; result: PluginClientBundleResult };
  "plugin.reportClientError": { params: PluginReportClientErrorParams; result: PluginMutationResult };
  "plugin.clearClientError": { params: PluginClearClientErrorParams; result: PluginMutationResult };
  "workspace.trust.list": { params: WorkspaceTrustStatusParams; result: WorkspaceTrustListResult };
  "workspace.trust.set": { params: WorkspaceTrustSetParams; result: WorkspaceTrustListResult };
}
