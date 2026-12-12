import { cloudApiBase } from "./api-base.ts";

/** Public account IDs and MCP presets share a single owner even while a plugin is disabled. */
export const oauthProfiles = {
  github: {
    pluginId: "bot-github", name: "GitHub", publisher: "GitHub", category: "dev", authLabel: "GitHub 官方 OAuth",
    mcpUrl: "https://api.githubcopilot.com/mcp/",
    description: "连接 GitHub，追踪仓库、议题和拉取请求，经批准后发表评论。",
    cards: [{ id: "github", name: "GitHub", tagline: "跟踪仓库、议题和拉取请求", vault: "preset-mcp-github" }],
  },
  google: {
    pluginId: "bot-google-workspace", name: "Google Workspace", publisher: "Google", category: "office", authLabel: "Google 官方 OAuth 2.0",
    description: "按账户授权使用 Gmail、Google 日历和云端硬盘。",
    cards: [
      { id: "gmail", name: "Gmail", tagline: "检索邮件并起草回复", vault: "google-oauth/gmail" },
      { id: "calendar", name: "Google 日历", tagline: "读取日程并检查会议冲突", vault: "google-oauth/calendar" },
      { id: "google_drive", name: "Google 云端硬盘", tagline: "查找并读取已授权的文件", vault: "google-oauth/google_drive" },
    ],
  },
} as const;
export type OAuthProvider = keyof typeof oauthProfiles;
export type GoogleConnectorId = typeof oauthProfiles.google.cards[number]["id"];

const owners = new Map<string, OAuthProvider>();
const keys = new Map<string, string>();
for (const provider of Object.keys(oauthProfiles) as OAuthProvider[]) {
  for (const card of oauthProfiles[provider].cards) {
    owners.set(card.id, provider);
    keys.set(card.id, card.vault);
  }
}

export function accountOwner(id: string) { return owners.get(id); }
export function nativeVaultKey(id: string) { return keys.get(id); }
export function reservedVault(id: string) {
  return oauthProfiles.google.cards.some(card => card.vault === id.trim());
}
export function validPresetTarget(serverId: string, url: string) {
  if (reservedVault(serverId)) return false;
  if (presetOwner(serverId) !== "github") return true;
  try {
    const parsed = new URL(url);
    const target = new URL(oauthProfiles.github.mcpUrl);
    return parsed.origin === target.origin && !parsed.username && !parsed.password &&
      (parsed.pathname === "/mcp" || parsed.pathname.startsWith(target.pathname));
  } catch { return false; }
}
export function checkGitHubOAuthTarget(apiBase?: string) {
  if (cloudApiBase("github", apiBase) !== cloudApiBase("github")) {
    throw new Error("GitHub 已配置自定义服务地址，请使用该服务的独立令牌，或先移除自定义地址再使用官方授权");
  }
}
export function presetOwner(serverId: string): OAuthProvider | undefined {
  const id = serverId.trim();
  if (!id.startsWith("preset-mcp-")) return;
  return accountOwner(id.slice("preset-mcp-".length));
}
export function isOAuthPlugin(pluginId: string) {
  return Object.values(oauthProfiles).some(profile => profile.pluginId === pluginId);
}

// A third-party registration with the same ID does not own the dedicated OAuth RPCs.
const nativeMounts = new WeakSet<AbortSignal>();
export function markOAuthMount(signal: AbortSignal) { nativeMounts.add(signal); }
export function isOAuthMount(signal: AbortSignal) { return nativeMounts.has(signal); }
