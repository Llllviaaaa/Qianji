// Saving and clearing the GitHub OAuth app credentials, for the settings card and the connect modal.
import type { useBotRpcService } from "@qianji/client";
import type { GitHubOAuthConfigStatus } from "@qianji/protocol";

type Rpc = NonNullable<ReturnType<typeof useBotRpcService>>;
type Toasts = { showToast(message: string, tone: "info" | "warning"): unknown } | null | undefined;

/** The new status, or `null` after telling the user why nothing was saved. */
export async function saveGitHubCredentials(
  rpc: Rpc,
  toasts: Toasts,
  clientId: string,
  clientSecret: string,
): Promise<GitHubOAuthConfigStatus | null> {
  if (!clientId.trim()) {
    toasts?.showToast("请填写 GitHub OAuth Client ID", "warning");
    return null;
  }
  try {
    const next = await rpc.call<GitHubOAuthConfigStatus>("bot.connector.githubOAuthConfigSave", {
      clientId: clientId.trim(),
      ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
    });
    toasts?.showToast("GitHub OAuth 应用凭据已保存", "info");
    return next;
  } catch (err) {
    toasts?.showToast(err instanceof Error ? err.message : "保存 GitHub 凭据失败", "warning");
    return null;
  }
}

/** The new status, or `null` after telling the user why nothing was cleared. */
export async function clearGitHubCredentials(rpc: Rpc, toasts: Toasts): Promise<GitHubOAuthConfigStatus | null> {
  try {
    const next = await rpc.call<GitHubOAuthConfigStatus>("bot.connector.githubOAuthConfigClear", {});
    toasts?.showToast("已清除本地保存的 GitHub OAuth 凭据", "info");
    return next;
  } catch (err) {
    toasts?.showToast(err instanceof Error ? err.message : "清除凭据失败", "warning");
    return null;
  }
}
