/**
 * Shared Google Workspace OAuth Credential Center (`BotGoogleOAuthConfigCard.tsx`).
 *
 * One configuration stored encrypted in OS Keychain unlocks 1-click Google Sign-In
 * across Gmail, Google Calendar, and Google Drive, with inline inspect/update/clear.
 */
import { useEffect, useState, type FormEvent, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { ChevronDown, ExternalLink, Eye, EyeOff, Lock, Pencil, Trash2 } from "lucide-react";
import { useBotRpcService, useFrontendService } from "@qianji/client";
import { ConnectorBrandIcon } from "./BotConnectorLogos";

export interface GoogleOAuthStatusPayload {
  readonly configured: boolean;
  readonly source: "keychain" | "env" | "builtin" | "local-file" | "none";
  readonly clientId: string;
  readonly hasClientSecret: boolean;
  readonly usesBroker: boolean;
  readonly hasKeychainOverride: boolean;
}

const SOURCE_LABELS: Readonly<Record<GoogleOAuthStatusPayload["source"], string>> = {
  keychain: "系统保险箱",
  env: "本地环境变量",
  builtin: "安装包内置",
  "local-file": "本地凭据文件",
  none: "尚未配置",
};

export function maskGoogleClientId(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= 34) return trimmed;
  return `${trimmed.slice(0, 14)}…${trimmed.slice(-26)}`;
}

export function GoogleSuiteTriadMark(): ReactElement {
  return (
    <div className="qj-gcred-triad" aria-hidden="true">
      <span className="qj-gcred-triad-tile">
        <ConnectorBrandIcon id="gmail" size={26} />
      </span>
      <span className="qj-gcred-triad-tile">
        <ConnectorBrandIcon id="calendar" size={26} />
      </span>
      <span className="qj-gcred-triad-tile">
        <ConnectorBrandIcon id="google_drive" size={26} />
      </span>
    </div>
  );
}

export function GoogleCredentialSetupGuide({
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
        <span>如何免费获取桌面端 Client ID 与 Secret？</span>
        <ChevronDown size={13} className={`qj-gcred-guide-caret${open ? " open" : ""}`} />
      </button>
      {open && (
        <div className="qj-gcred-guide-body">
          <ol className="qj-gcred-steps">
            <li>
              打开{" "}
              <a
                href="https://console.cloud.google.com/apis/credentials"
                target="_blank"
                rel="noreferrer"
                className="qj-gcred-ext-link"
              >
                Google Cloud Console
                <ExternalLink size={11} />
              </a>{" "}
              新建项目，在「API 库」启用 Gmail API、Google Calendar API、Google Drive API。
            </li>
            <li>在「OAuth 同意屏幕」选择外部应用，并将自己的 Gmail 加入「测试用户」。</li>
            <li>创建「OAuth 客户端 ID」，类型选「桌面应用 (Desktop app)」，复制成对的 ID 与密钥填入下方即可。</li>
          </ol>
        </div>
      )}
    </div>
  );
}

export function BotGoogleOAuthConfigCard({ ctx }: { readonly ctx?: Context }): ReactElement {
  const rpcService = useBotRpcService(ctx);
  const navigationService = useFrontendService("navigationService", ctx);

  const [status, setStatus] = useState<GoogleOAuthStatusPayload | null>(null);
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
      .call<GoogleOAuthStatusPayload>("bot.connector.googleOAuthStatus", {})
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
      navigationService?.showToast("请填写 Google OAuth Client ID", "warning");
      return;
    }
    setBusy(true);
    try {
      const next = await rpcService.call<GoogleOAuthStatusPayload & { ok: boolean }>(
        "bot.connector.googleOAuthConfigSave",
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
      navigationService?.showToast("Google 应用凭据已保存", "info");
    } catch (err) {
      navigationService?.showToast(err instanceof Error ? err.message : "保存 Google 凭据失败", "warning");
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    if (!rpcService) return;
    setBusy(true);
    try {
      const next = await rpcService.call<GoogleOAuthStatusPayload & { ok: boolean }>(
        "bot.connector.googleOAuthConfigClear",
        {},
      );
      setStatus(next);
      setClientId(next.clientId || "");
      setClientSecret("");
      setConfirmClear(false);
      setEditing(false);
      navigationService?.showToast("已清除本地保存的 Google 应用凭据", "info");
    } catch (err) {
      navigationService?.showToast(err instanceof Error ? err.message : "清除凭据失败", "warning");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="qj-bset-card qj-gcred-card" data-testid="google-oauth-config-card">
      <div className="qj-gcred-head">
        <div className="qj-gcred-head-left">
          <GoogleSuiteTriadMark />
          <div className="qj-gcred-head-copy">
            <div className="qj-gcred-title">Google Workspace 应用凭据</div>
            <div className="qj-gcred-sub">
              配置一次后，Gmail、Google 日历与云端硬盘共用该凭据，后续点「连接」直接跳转授权。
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
                {status?.clientId ? maskGoogleClientId(status.clientId) : status?.usesBroker ? "由云端授权网关托管" : "未设置"}
              </span>
            </div>
            <div className="qj-gcred-ledger-row">
              <span className="qj-gcred-ledger-key">Client Secret</span>
              <span className="qj-gcred-ledger-val">
                {status?.hasClientSecret ? (
                  <span className="qj-gcred-secret-badge">
                    <Lock size={11.5} />
                    <span>已加密存入系统 Keychain</span>
                  </span>
                ) : (
                  <span className="qj-gcred-muted">未配置（仅使用 PKCE）</span>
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
              data-testid="edit-vault-google-oauth-btn"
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
            <span className="qj-gcred-field-label">Google OAuth Client ID</span>
            <input
              type="text"
              required
              aria-label="Google OAuth Client ID"
              placeholder="xxxx.apps.googleusercontent.com"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              className="qj-conn-input mono"
            />
          </label>

          <label className="qj-gcred-field">
            <span className="qj-gcred-field-label">Google OAuth Client Secret</span>
            <div className="qj-gcred-secret-wrap">
              <input
                type={showSecret ? "text" : "password"}
                aria-label="Google OAuth Client Secret"
                placeholder={
                  status?.hasClientSecret
                    ? "留空将保持当前已保存的密钥不变"
                    : "GOCSPX-xxxx（桌面应用成对密钥，加密存至 Keychain）"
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

          <GoogleCredentialSetupGuide open={guideOpen} onToggle={() => setGuideOpen((v) => !v)} />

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
                data-testid="save-google-oauth-config-btn"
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
