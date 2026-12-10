/**
 * GitHub Official OAuth Credential Center (`BotGitHubOAuthConfigCard.tsx`).
 *
 * Allows inspecting, configuring, or clearing the GitHub OAuth App Client ID
 * (and optional Client Secret for 1-click loopback redirect vs. secretless Device Flow).
 */
import type { GitHubOAuthConfigSource } from "@qianji/protocol";
import { useEffect, useState, type FormEvent, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { ChevronDown, ExternalLink, Eye, EyeOff, Lock, Pencil, Trash2 } from "lucide-react";
import { useBotRpcService, useFrontendService } from "@qianji/client";
import { ConnectorBrandIcon } from "./BotConnectorLogos";

export interface GitHubOAuthStatusPayload {
  readonly configured: boolean;
  readonly source: GitHubOAuthConfigSource;
  readonly clientId: string;
  readonly hasClientSecret: boolean;
  readonly usesBroker: boolean;
  readonly hasKeychainOverride: boolean;
}

const SOURCE_LABELS: Readonly<Record<GitHubOAuthStatusPayload["source"], string>> = {
  keychain: "系统保险箱",
  env: "本地环境变量",
  builtin: "安装包内置",
  none: "尚未配置",
};

export function maskGitHubClientId(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= 24) return trimmed;
  return `${trimmed.slice(0, 10)}…${trimmed.slice(-10)}`;
}

export function GitHubCredentialSetupGuide({
  open,
  onToggle,
}: {
  readonly open: boolean;
  readonly onToggle: () => void;
}): ReactElement {
  return (
    <div className="qj-gcred-guide">
      <button
        type="button"
        className="qj-gcred-guide-toggle"
        aria-expanded={open}
        onClick={onToggle}
      >
        <span>如何免费创建 GitHub OAuth App（20 秒零费用）？</span>
        <ChevronDown size={13} className={`qj-gcred-guide-caret${open ? " open" : ""}`} />
      </button>
      {open && (
        <div className="qj-gcred-guide-body">
          <ol className="qj-gcred-steps">
            <li>
              打开{" "}
              <a
                href="https://github.com/settings/applications/new"
                target="_blank"
                rel="noreferrer"
                className="qj-gcred-ext-link"
              >
                GitHub OAuth Apps
                <ExternalLink size={11} />
              </a>{" "}
              新建 OAuth App，Callback URL 填写 <code>http://127.0.0.1:47188/oauth/callback</code>。
            </li>
            <li>
              <strong>免密钥模式（推荐开源分发）</strong>：勾选 <strong>Enable Device Flow</strong>，仅需复制 Client ID 填入（或写入构建环境 <code>QIANJI_GITHUB_OAUTH_CLIENT_ID</code>）。
            </li>
            <li>
              <strong>零验证码直跳模式</strong>：额外生成并填入 Client Secret，即可实现与 Notion 一致的一键跳转回环授权。
            </li>
          </ol>
        </div>
      )}
    </div>
  );
}

export function BotGitHubOAuthConfigCard({ ctx }: { readonly ctx?: Context }): ReactElement {
  const rpcService = useBotRpcService(ctx);
  const navigationService = useFrontendService("navigationService", ctx);

  const [status, setStatus] = useState<GitHubOAuthStatusPayload | null>(null);
  const [editing, setEditing] = useState(false);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!rpcService) return undefined;
    let cancelled = false;
    rpcService
      .call<GitHubOAuthStatusPayload>("bot.connector.githubOAuthStatus", {})
      .then((res) => {
        if (cancelled || !res) return;
        setStatus(res);
        setClientId(res.clientId || "");
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [rpcService]);

  const configured = Boolean(status?.configured);
  const showEditor = editing || (status !== null && !configured);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!rpcService) return;
    const cleanId = clientId.trim();
    if (!cleanId) {
      navigationService?.showToast("请填写 GitHub OAuth Client ID", "warning");
      return;
    }
    setBusy(true);
    try {
      const next = await rpcService.call<GitHubOAuthStatusPayload & { ok: boolean }>(
        "bot.connector.githubOAuthConfigSave",
        {
          clientId: cleanId,
          ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
        },
      );
      setStatus(next);
      setClientId(next.clientId || cleanId);
      setClientSecret("");
      setShowSecret(false);
      setEditing(false);
      setConfirmClear(false);
      navigationService?.showToast("GitHub OAuth 应用凭据已保存", "info");
    } catch (err) {
      navigationService?.showToast(err instanceof Error ? err.message : "保存 GitHub 凭据失败", "warning");
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    if (!rpcService) return;
    setBusy(true);
    try {
      const next = await rpcService.call<GitHubOAuthStatusPayload & { ok: boolean }>(
        "bot.connector.githubOAuthConfigClear",
        {},
      );
      setStatus(next);
      setClientId(next.clientId || "");
      setClientSecret("");
      setConfirmClear(false);
      setEditing(false);
      navigationService?.showToast("已清除本地保存的 GitHub OAuth 凭据", "info");
    } catch (err) {
      navigationService?.showToast(err instanceof Error ? err.message : "清除凭据失败", "warning");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="qj-bset-card qj-gcred-card" data-testid="github-oauth-config-card">
      <div className="qj-gcred-head">
        <div className="qj-gcred-head-left">
          <ConnectorBrandIcon id="github" size={34} />
          <div className="qj-gcred-head-copy">
            <div className="qj-gcred-title">GitHub OAuth 应用凭据</div>
            <div className="qj-gcred-sub">
              打包时通过环境变量内置或在此保存一次后，所有用户点击「连接」即可直接打开浏览器完成 GitHub 登录授权。
            </div>
          </div>
        </div>
        <div className="qj-gcred-status" data-active={configured ? "true" : "false"}>
          <span className="qj-bset-status-dot" data-tone={configured ? "success" : "muted"} />
          <span>{configured ? "已配置" : "待配置"}</span>
        </div>
      </div>

      {!showEditor ? (
        <div className="qj-gcred-body">
          <div className="qj-gcred-ledger">
            <div className="qj-gcred-ledger-row">
              <span className="qj-gcred-ledger-key">Client ID</span>
              <span className="qj-gcred-ledger-val mono" title={status?.clientId || ""}>
                {status?.clientId ? maskGitHubClientId(status.clientId) : status?.usesBroker ? "由授权网关托管" : "未设置"}
              </span>
            </div>
            <div className="qj-gcred-ledger-row">
              <span className="qj-gcred-ledger-key">登录模式</span>
              <span className="qj-gcred-ledger-val">
                {status?.usesBroker || status?.hasClientSecret ? (
                  <span className="qj-gcred-secret-badge">
                    <Lock size={11.5} />
                    <span>一键跳转回环 PKCE 授权</span>
                  </span>
                ) : (
                  <span className="qj-gcred-muted">免密钥浏览器设备流 (Device Flow)</span>
                )}
              </span>
            </div>
            <div className="qj-gcred-ledger-row">
              <span className="qj-gcred-ledger-key">当前来源</span>
              <span className="qj-gcred-ledger-val">{SOURCE_LABELS[status?.source ?? "none"]}</span>
            </div>
          </div>

          <div className="qj-gcred-foot">
            <div className="qj-gcred-foot-left">
              {status?.hasKeychainOverride &&
                (confirmClear ? (
                  <div className="qj-gcred-confirm-row">
                    <span className="qj-gcred-confirm-label">确认移除本地凭据？</span>
                    <button
                      type="button"
                      disabled={busy}
                      className="qj-bset-btn danger xs"
                      onClick={() => void handleClear()}
                    >
                      确认清除
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      className="qj-bset-btn soft xs"
                      onClick={() => setConfirmClear(false)}
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="qj-gcred-text-danger"
                    onClick={() => setConfirmClear(true)}
                  >
                    <Trash2 size={12.5} />
                    <span>清除凭据</span>
                  </button>
                ))}
            </div>
            <button
              type="button"
              data-testid="edit-vault-github-oauth-btn"
              className="qj-bset-btn soft sm"
              onClick={() => {
                setClientId(status?.clientId ?? "");
                setClientSecret("");
                setConfirmClear(false);
                setEditing(true);
              }}
            >
              <Pencil size={12.5} />
              <span>修改凭据</span>
            </button>
          </div>
        </div>
      ) : (
        <form className="qj-gcred-form" onSubmit={(e) => void handleSave(e)}>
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
                    ? "留空将保持当前已保存的密钥不变"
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
            <div className="qj-gcred-foot-left" />
            <div className="qj-gcred-foot-actions">
              {configured && (
                <button
                  type="button"
                  disabled={busy}
                  className="qj-bset-btn soft sm"
                  onClick={() => {
                    setClientId(status?.clientId ?? "");
                    setClientSecret("");
                    setEditing(false);
                  }}
                >
                  取消
                </button>
              )}
              <button
                type="submit"
                disabled={busy}
                data-testid="save-github-oauth-config-btn"
                className="qj-bset-btn primary sm"
              >
                {busy ? "正在保存…" : "保存凭据"}
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
