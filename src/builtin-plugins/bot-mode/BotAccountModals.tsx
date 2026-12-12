import type { Context } from "@deepseek-ai/cordis";
import { useEscapeToClose } from "./botUiActions";
import { BotGitHubOAuthModal } from "./BotGitHubOAuthModal";
import type { useBotAccountActions } from "./useBotAccountActions";

export function BotAccountModals({ ctx, actions, isGoogleNative, isGitHubNative }: {
  ctx?: Context; actions: ReturnType<typeof useBotAccountActions>; isGoogleNative: boolean; isGitHubNative: boolean;
}) {
  const { googleCredentialsOpen, cancel } = actions;
  useEscapeToClose(cancel, googleCredentialsOpen);
  return <>
      {isGitHubNative && (actions.githubModalOpen || actions.githubDeviceFlow) && (
        <BotGitHubOAuthModal
          key={actions.githubDeviceFlow?.flowId ?? "credentials"}
          open={actions.githubModalOpen}
          deviceFlow={actions.githubDeviceFlow}
          ctx={ctx}
          onConnect={credentials => actions.connectGitHub(true, credentials)}
          onClose={actions.cancel}
        />
      )}

      {isGoogleNative && actions.googleCredentialsOpen && (
        <div className="qj-bot-modal-backdrop" data-escape-layer="">
          <div className="qj-bot-dialog qj-gcred-modal" role="dialog" aria-label="Google OAuth 应用凭据">
            <div className="qj-muse-modal-head">
              <div className="qj-muse-modal-title">Google OAuth 应用凭据</div>
            </div>
            <form className="qj-gcred-form" onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const clientId = String(data.get("clientId") ?? "").trim();
              const clientSecret = String(data.get("clientSecret") ?? "").trim();
              if (clientId) void actions.connectGoogle(true, { clientId, clientSecret: clientSecret || undefined });
            }}>
              <div className="qj-muse-modal-sub">
                请填写桌面应用的 OAuth 凭据。Google 工作区的连接器会共用这组应用凭据，各项访问权限单独授权。
              </div>
              <label className="qj-gcred-field">
                <span className="qj-gcred-field-label">Google OAuth Client ID</span>
                <input className="qj-conn-input mono" name="clientId" required autoComplete="off" />
              </label>
              <label className="qj-gcred-field">
                <span className="qj-gcred-field-label">Google OAuth Client Secret（可选）</span>
                <input className="qj-conn-input mono" type="password" name="clientSecret" autoComplete="off" />
              </label>
              <div className="qj-muse-modal-actions">
                <button className="qj-soft-btn" type="button" disabled={actions.accountBusy}
                  onClick={actions.cancel}>取消</button>
                <button className="qj-primary-pill-btn" type="submit" disabled={actions.accountBusy}>
                  {actions.accountBusy ? "正在授权…" : "保存并连接"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
  </>;
}
