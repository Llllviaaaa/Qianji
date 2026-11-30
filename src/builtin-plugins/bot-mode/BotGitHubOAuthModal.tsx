/**
 * GitHub OAuth Modal (`BotGitHubOAuthModal.tsx`).
 *
 * Handles both:
 * 1. Secretless Browser Device Flow verification display (`deviceFlow !== null`)
 * 2. One-time GitHub OAuth App credential setup (`open === true`) when no built-in
 *    `QIANJI_GITHUB_OAUTH_CLIENT_ID` is baked into a local source build yet.
 */
import { useEffect, useState, type FormEvent, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { Check, Copy, ExternalLink, Eye, EyeOff, Trash2, X } from "lucide-react";
import { useBotRpcService, useFrontendService } from "@qianji/client";
import type { BotSnapshotResult, McpServerConfig } from "@qianji/protocol";
import { ConnectorBrandIcon } from "./BotConnectorLogos";
import {
  GitHubCredentialSetupGuide,
  type GitHubOAuthStatusPayload,
} from "./BotGitHubOAuthConfigCard";
import { botDataStore } from "./botStore";

export interface GitHubDeviceFlowState {
  readonly flowId: string;
  readonly userCode: string;
  readonly verificationUri: string;
  readonly expiresIn: number;
  readonly interval: number;
}

export function BotGitHubOAuthModal({
  open,
  deviceFlow,
  ctx,
  onConnected,
  onDeviceFlowStarted,
  onCancelDeviceFlow,
  onClose,
}: {
  readonly open: boolean;
  readonly deviceFlow: GitHubDeviceFlowState | null;
  readonly ctx?: Context;
  readonly onConnected?: (serverConfig?: McpServerConfig) => Promise<void> | void;
  readonly onDeviceFlowStarted?: (flow: GitHubDeviceFlowState) => void;
  readonly onCancelDeviceFlow?: () => void;
  readonly onClose: () => void;
}): ReactElement | null {
  const rpcService = useBotRpcService(ctx);
  const navigationService = useFrontendService("navigationService", ctx);

  const [status, setStatus] = useState<GitHubOAuthStatusPayload | null>(null);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [busyMode, setBusyMode] = useState<"save" | "connect" | "clear" | null>(null);

  const visible = open || deviceFlow !== null;

  useEffect(() => {
    if (!open || !rpcService) return undefined;
    let cancelled = false;
    rpcService
      .call<GitHubOAuthStatusPayload>("bot.connector.githubOAuthStatus", {})
      .then((res) => {
        if (cancelled || !res) return;
        setStatus(res);
        setClientId(res.clientId || "");
        setClientSecret("");
        setShowSecret(false);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, rpcService]);

  useEffect(() => {
    if (!visible || typeof window === "undefined") return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        if (deviceFlow) onCancelDeviceFlow?.();
        else onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [deviceFlow, onCancelDeviceFlow, onClose, visible]);

  if (!visible) return null;

  if (deviceFlow) {
    const copyCode = () => {
      void navigator.clipboard
        ?.writeText(deviceFlow.userCode)
        .then(() => {
          setCopiedCode(true);
          navigationService?.showToast("已复制 GitHub 授权验证码", "info");
        })
        .catch(() => undefined);
    };

    return (
      <div
        className="qj-bot-modal-backdrop"
        data-escape-layer=""
        onClick={() => onCancelDeviceFlow?.()}
        style={{ zIndex: 380 }}
      >
        <div
          className="qj-bot-dialog qj-gcred-modal"
          data-testid="github-device-flow-modal"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="qj-muse-modal-head">
            <div className="qj-gcred-modal-head-copy">
              <ConnectorBrandIcon id="github" size={34} />
              <div>
                <div className="qj-muse-modal-title">在浏览器中完成 GitHub 登录授权</div>
                <div className="qj-muse-modal-sub">
                  已自动为你打开 GitHub 官方授权页，粘贴下方验证码并点击 Authorize 即可自动连接。
                </div>
              </div>
            </div>
            <button
              type="button"
              aria-label="取消授权"
              className="qj-muse-modal-close"
              onClick={() => onCancelDeviceFlow?.()}
            >
              <X size={16} />
            </button>
          </div>

          <div className="qj-gcred-form" style={{ alignItems: "stretch" }}>
            <div
              className="qj-gcred-ledger"
              style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 16px" }}
            >
              <div>
                <div className="qj-gcred-ledger-key" style={{ marginBottom: 4 }}>一次性授权验证码</div>
                <div
                  data-testid="github-device-user-code"
                  className="mono"
                  style={{ fontSize: 22, fontWeight: 700, letterSpacing: "0.14em" }}
                >
                  {deviceFlow.userCode}
                </div>
              </div>
              <button type="button" className="qj-soft-btn qj-conn-pill-btn" onClick={copyCode}>
                {copiedCode ? <Check size={13} /> : <Copy size={13} />}
                <span>{copiedCode ? "已复制" : "复制验证码"}</span>
              </button>
            </div>

            <div className="qj-conn-hint" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span>正在等待浏览器确认授权…</span>
              <a
                href={deviceFlow.verificationUri}
                target="_blank"
                rel="noreferrer"
                className="qj-gcred-ext-link"
              >
                <span>重新打开 GitHub 授权页</span>
                <ExternalLink size={12} />
              </a>
            </div>

            <div className="qj-gcred-foot" style={{ justifyContent: "flex-end" }}>
              <button
                type="button"
                className="qj-soft-btn qj-conn-pill-btn"
                onClick={() => onCancelDeviceFlow?.()}
              >
                取消
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const isBusy = busyMode !== null;

  const handleSaveOnly = async () => {
    if (!rpcService) return;
    const cleanId = clientId.trim();
    if (!cleanId) {
      navigationService?.showToast("请填写 GitHub OAuth Client ID", "warning");
      return;
    }
    setBusyMode("save");
    try {
      const next = await rpcService.call<GitHubOAuthStatusPayload & { ok: boolean }>(
        "bot.connector.githubOAuthConfigSave",
        {
          clientId: cleanId,
          ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
        },
      );
      setStatus(next);
      setClientSecret("");
      navigationService?.showToast("GitHub OAuth 应用凭据已保存", "info");
      onClose();
    } catch (err) {
      navigationService?.showToast(err instanceof Error ? err.message : "保存 GitHub 凭据失败", "warning");
    } finally {
      setBusyMode(null);
    }
  };

  const handleSaveAndConnect = async (e: FormEvent) => {
    e.preventDefault();
    if (!rpcService) return;
    const cleanId = clientId.trim();
    if (!cleanId) {
      navigationService?.showToast("请填写 GitHub OAuth Client ID", "warning");
      return;
    }
    setBusyMode("connect");
    try {
      const res = await rpcService.call<{
        status: string;
        accountLabel?: string;
        serverConfig?: McpServerConfig;
        snapshot?: BotSnapshotResult;
        flowId?: string;
        userCode?: string;
        verificationUri?: string;
        expiresIn?: number;
        interval?: number;
      }>("bot.connector.githubOAuthConnect", {
        forceInteractive: true,
        clientId: cleanId,
        ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
      });
      if (res.status === "connected") {
        if (res.snapshot) botDataStore.set(res.snapshot);
        await onConnected?.(res.serverConfig);
        navigationService?.showToast(
          `已登录授权并连接 GitHub${res.accountLabel ? `（${res.accountLabel}）` : ""}`,
          "info",
        );
        onClose();
      } else if (res.status === "device_flow" && res.flowId && res.userCode && res.verificationUri) {
        onClose();
        onDeviceFlowStarted?.({
          flowId: res.flowId,
          userCode: res.userCode,
          verificationUri: res.verificationUri,
          expiresIn: res.expiresIn ?? 900,
          interval: res.interval ?? 5,
        });
      }
    } catch (err) {
      navigationService?.showToast(err instanceof Error ? err.message : "GitHub 账号授权未完成", "warning");
    } finally {
      setBusyMode(null);
    }
  };

  const handleClear = async () => {
    if (!rpcService) return;
    setBusyMode("clear");
    try {
      const next = await rpcService.call<GitHubOAuthStatusPayload & { ok: boolean }>(
        "bot.connector.githubOAuthConfigClear",
        {},
      );
      setStatus(next);
      setClientId(next.clientId || "");
      setClientSecret("");
      navigationService?.showToast("已清除本地保存的 GitHub OAuth 凭据", "info");
    } catch (err) {
      navigationService?.showToast(err instanceof Error ? err.message : "清除凭据失败", "warning");
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <div className="qj-bot-modal-backdrop" data-escape-layer="" onClick={onClose} style={{ zIndex: 380 }}>
      <div
        className="qj-bot-dialog qj-gcred-modal"
        data-testid="github-oauth-creds-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="qj-muse-modal-head">
          <div className="qj-gcred-modal-head-copy">
            <ConnectorBrandIcon id="github" size={34} />
            <div>
              <div className="qj-muse-modal-title">GitHub OAuth 应用凭据</div>
              <div className="qj-muse-modal-sub">
                仅首次在未内置凭据的本地构建中需填写一次；发布打包写入环境变量后，所有下载用户点一下即可直接网页登录。
              </div>
            </div>
          </div>
          <button type="button" aria-label="关闭弹窗" className="qj-muse-modal-close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form onSubmit={(e) => void handleSaveAndConnect(e)} className="qj-gcred-form">
          <label className="qj-gcred-field">
            <span className="qj-gcred-field-label">GitHub OAuth Client ID</span>
            <input
              type="text"
              required
              aria-label="GitHub OAuth Client ID"
              placeholder="Ov23li..."
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              className="qj-conn-input mono"
            />
          </label>

          <label className="qj-gcred-field">
            <span className="qj-gcred-field-label">GitHub OAuth Client Secret（可选）</span>
            <div className="qj-gcred-secret-wrap">
              <input
                type={showSecret ? "text" : "password"}
                aria-label="GitHub OAuth Client Secret"
                placeholder={
                  status?.hasClientSecret
                    ? "留空保持当前已加密保存的密钥不变"
                    : "留空使用免密钥 Device Flow；填入启用一键回环跳转"
                }
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                className="qj-conn-input mono qj-gcred-secret-input"
              />
              <button
                type="button"
                aria-label={showSecret ? "隐藏 Client Secret" : "显示 Client Secret"}
                className="qj-gcred-eye-btn"
                onClick={() => setShowSecret((v) => !v)}
              >
                {showSecret ? <EyeOff size={13.5} /> : <Eye size={13.5} />}
              </button>
            </div>
          </label>

          <GitHubCredentialSetupGuide open={guideOpen} onToggle={() => setGuideOpen((v) => !v)} />

          <div className="qj-gcred-foot">
            <div className="qj-gcred-foot-left">
              {status?.hasKeychainOverride && (
                <button
                  type="button"
                  disabled={isBusy}
                  className="qj-gcred-text-danger"
                  onClick={() => void handleClear()}
                >
                  <Trash2 size={12.5} />
                  <span>{busyMode === "clear" ? "正在清除…" : "清除凭据"}</span>
                </button>
              )}
            </div>
            <div className="qj-gcred-foot-actions">
              <button
                type="button"
                disabled={isBusy}
                className="qj-soft-btn qj-conn-pill-btn"
                onClick={() => void handleSaveOnly()}
              >
                {busyMode === "save" ? "正在保存…" : "仅保存凭据"}
              </button>
              <button type="submit" disabled={isBusy} className="qj-primary-pill-btn qj-conn-pill-btn">
                {busyMode === "connect" ? "正在打开 GitHub 登录…" : "保存并连接 GitHub"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
