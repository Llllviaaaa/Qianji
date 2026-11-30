/**
 * Shared Google Workspace OAuth Credential Sheet (`BotGoogleMcpModal.tsx`).
 *
 * Triggered either automatically when connecting a Google connector for the first time
 * without credentials, or on demand from any Google connector page (`Gmail` / `Calendar`
 * / `Drive`) to inspect, update, or clear the shared Client ID & Client Secret.
 */
import { useEffect, useState, type FormEvent, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { Eye, EyeOff, Trash2, X } from "lucide-react";
import { useBotRpcService, useFrontendService } from "@qianji/client";
import type { BotSnapshotResult } from "@qianji/protocol";
import {
  GoogleCredentialSetupGuide,
  GoogleSuiteTriadMark,
  type GoogleOAuthStatusPayload,
} from "./BotGoogleOAuthConfigCard";
import { botDataStore } from "./botStore";

export function BotGoogleMcpModal({
  open,
  connectorId,
  connectorName,
  ctx,
  onClose,
}: {
  readonly open: boolean;
  readonly connectorId: "gmail" | "calendar" | "google_drive";
  readonly connectorName: string;
  readonly ctx?: Context;
  readonly onClose: () => void;
}): ReactElement | null {
  const rpcService = useBotRpcService(ctx);
  const navigationService = useFrontendService("navigationService", ctx);

  const [status, setStatus] = useState<GoogleOAuthStatusPayload | null>(null);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [busyMode, setBusyMode] = useState<"save" | "connect" | "clear" | null>(null);

  useEffect(() => {
    if (!open || !rpcService) return undefined;
    let cancelled = false;
    rpcService
      .call<GoogleOAuthStatusPayload>("bot.connector.googleOAuthStatus", {})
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
    if (!open || typeof window === "undefined") return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  const isBusy = busyMode !== null;

  const handleSaveOnly = async () => {
    if (!rpcService) return;
    const cleanId = clientId.trim();
    if (!cleanId) {
      navigationService?.showToast("请填写 Google OAuth Client ID", "warning");
      return;
    }
    setBusyMode("save");
    try {
      const next = await rpcService.call<GoogleOAuthStatusPayload & { ok: boolean }>(
        "bot.connector.googleOAuthConfigSave",
        {
          clientId: cleanId,
          ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
        },
      );
      setStatus(next);
      setClientSecret("");
      navigationService?.showToast("Google 应用凭据已保存", "info");
      onClose();
    } catch (err) {
      navigationService?.showToast(err instanceof Error ? err.message : "保存 Google 凭据失败", "warning");
    } finally {
      setBusyMode(null);
    }
  };

  const handleSaveAndConnect = async (e: FormEvent) => {
    e.preventDefault();
    if (!rpcService) return;
    const cleanId = clientId.trim();
    if (!cleanId) {
      navigationService?.showToast("请填写 Google OAuth Client ID", "warning");
      return;
    }
    setBusyMode("connect");
    try {
      const res = await rpcService.call<{
        status: string;
        accountLabel?: string;
        snapshot?: BotSnapshotResult;
      }>("bot.connector.googleOAuthConnect", {
        connectorId,
        forceInteractive: true,
        clientId: cleanId,
        ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
      });
      if (res.snapshot) botDataStore.set(res.snapshot);
      navigationService?.showToast(
        `已登录授权并连接 ${connectorName}${res.accountLabel ? `（${res.accountLabel}）` : ""}`,
        "info",
      );
      onClose();
    } catch (err) {
      navigationService?.showToast(err instanceof Error ? err.message : "Google 账号授权未完成", "warning");
    } finally {
      setBusyMode(null);
    }
  };

  const handleClear = async () => {
    if (!rpcService) return;
    setBusyMode("clear");
    try {
      const next = await rpcService.call<GoogleOAuthStatusPayload & { ok: boolean }>(
        "bot.connector.googleOAuthConfigClear",
        {},
      );
      setStatus(next);
      setClientId(next.clientId || "");
      setClientSecret("");
      navigationService?.showToast("已清除本地保存的 Google 应用凭据", "info");
    } catch (err) {
      navigationService?.showToast(err instanceof Error ? err.message : "清除凭据失败", "warning");
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <div className="qj-bot-modal-backdrop" data-escape-layer="" onClick={onClose} style={{ zIndex: 380 }}>
      <div className="qj-bot-dialog qj-gcred-modal" onClick={(e) => e.stopPropagation()}>
        <div className="qj-muse-modal-head">
          <div className="qj-gcred-modal-head-copy">
            <GoogleSuiteTriadMark />
            <div>
              <div className="qj-muse-modal-title">Google 应用凭据</div>
              <div className="qj-muse-modal-sub">
                一次配置，Gmail、Google 日历与云端硬盘共享使用；之后随时可在「凭据」页更新。
              </div>
            </div>
          </div>
          <button type="button" aria-label="关闭弹窗" className="qj-muse-modal-close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form onSubmit={(e) => void handleSaveAndConnect(e)} className="qj-gcred-form">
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
                    ? "留空保持当前已加密保存的密钥不变"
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
                {busyMode === "connect" ? "正在打开 Google 登录…" : `保存并连接 ${connectorName}`}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
