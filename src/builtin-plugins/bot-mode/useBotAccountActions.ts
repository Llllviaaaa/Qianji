import type { Context } from "@deepseek-ai/cordis";
import { useBotRpcService, useFrontendService } from "@qianji/client";
import type { GitHubDeviceFlowStartResult, McpServerConfig } from "@qianji/protocol";
import { useLayoutEffect, useRef, useState } from "react";
import type { ConnectorCatalogEntry } from "./botConnectorCatalog";
import { useFeatureRpc } from "./botFeatureRpc";
import { applyBotActionSnapshot, botFeatureEpoch } from "./botUiAtoms";

type Credentials = { clientId: string; clientSecret?: string };
type Current = () => boolean;

/** One owner per mounted account view, including cancellation between OAuth and the MCP follow-up. */
export function useBotAccountActions(ctx: Context | undefined, entry: ConnectorCatalogEntry | undefined,
  save: (server: McpServerConfig, current: Current) => Promise<boolean>,
  remove: (id: string, current: Current) => Promise<boolean>,
  refresh: () => Promise<void>) {
  const rpc = useFeatureRpc(useBotRpcService(ctx));
  const navigation = useFrontendService("navigationService", ctx);
  const [googleCredentialsOpen, setGoogleCredentialsOpen] = useState(false);
  const [githubModalOpen, setGithubModalOpen] = useState(false);
  const [githubDeviceFlow, setGithubDeviceFlow] = useState<GitHubDeviceFlowStartResult | null>(null);
  const [busy, setBusy] = useState(false);
  const operation = useRef(0);
  const owner = entry?.authMode === "google-oauth" ? "google" : entry?.authMode === "github-mcp" ? "github" : undefined;
  useLayoutEffect(() => () => { operation.current++; }, [owner, entry?.id, rpc]);

  function begin() {
    const token = ++operation.current;
    const epoch = owner && botFeatureEpoch(owner);
    setBusy(true);
    return () => !!owner && operation.current === token && botFeatureEpoch(owner) === epoch;
  }

  const cancel = () => {
    operation.current++;
    setGithubDeviceFlow(null);
    setGithubModalOpen(false);
    setGoogleCredentialsOpen(false);
    setBusy(false);
  };

  const connectGoogle = async (forceInteractive: boolean, credentials?: Credentials) => {
    if (!rpc || !entry || owner !== "google" || busy) return;
    const current = begin();
    try {
      const res = await rpc.call("bot.connector.googleOAuthConnect", {
        connectorId: entry.id, forceInteractive, ...credentials,
      });
      if (!current()) return;
      if (res.status === "needs_app_credentials") {
        setGoogleCredentialsOpen(true);
        return;
      }
      setGoogleCredentialsOpen(false);
      if (res.snapshot) applyBotActionSnapshot(res.snapshot);
      await refresh();
      if (current()) navigation?.showToast("已连接「" + entry.name + "」", "info");
    } catch {
      if (current()) navigation?.showToast("Google 授权未完成，请检查 OAuth 应用凭据后重试", "warning");
    } finally {
      if (current()) setBusy(false);
    }
  };

  const connectGitHub = async (forceInteractive: boolean, credentials?: Credentials) => {
    if (!rpc || owner !== "github" || busy) return;
    const current = begin();
    try {
      const result = await rpc.call("bot.connector.githubOAuthConnect", { forceInteractive, ...credentials });
      if (!current()) return;
      if (result.status === "needs_app_credentials") {
        setGithubModalOpen(true);
        return;
      }
      setGithubModalOpen(false);
      let res;
      if (result.status === "device_flow") {
        const { flowId, userCode, verificationUri, expiresIn, interval } = result;
        if (!flowId || !userCode || !verificationUri) throw new Error("GitHub 验证信息不完整");
        setGithubDeviceFlow({ flowId, userCode, verificationUri, expiresIn: expiresIn ?? 900, interval: interval ?? 5 });
        res = await rpc.call("bot.connector.githubDeviceFlowPoll", { flowId });
        if (!current()) return;
      } else {
        res = result;
      }
      if (res.snapshot) applyBotActionSnapshot(res.snapshot);
      if (res.serverConfig && !await save(res.serverConfig, current)) return;
      if (current()) navigation?.showToast("已授权并连接 GitHub", "info");
    } catch {
      if (current()) navigation?.showToast("GitHub 账号授权未完成，请检查凭据或重试", "warning");
    } finally {
      if (current()) {
        setGithubDeviceFlow(null);
        setBusy(false);
      }
    }
  };

  const disconnectAccount = async () => {
    if (!rpc || !owner || !entry || busy) return;
    const current = begin();
    try {
      const result = owner === "google"
        ? await rpc.call("bot.connector.googleOAuthDisconnect", { connectorId: entry.id })
        : await rpc.call("bot.connector.githubOAuthDisconnect", {});
      if (!current()) return;
      if (!result.ok) throw new Error("断开未确认");
      if (result.snapshot) applyBotActionSnapshot(result.snapshot);
      if (owner === "github" && entry.mcpPreset && !await remove(entry.mcpPreset.serverId, current)) return;
      await refresh();
      if (current()) navigation?.showToast("已断开「" + entry.name + "」", "info");
    } catch {
      if (current()) navigation?.showToast("未能确认断开连接，请检查账号状态", "warning");
    } finally {
      if (current()) setBusy(false);
    }
  };

  return {
    accountBusy: busy, connectGoogle, connectGitHub, disconnectAccount, cancel,
    googleCredentialsOpen, setGoogleCredentialsOpen, githubModalOpen, setGithubModalOpen, githubDeviceFlow,
  };
}
