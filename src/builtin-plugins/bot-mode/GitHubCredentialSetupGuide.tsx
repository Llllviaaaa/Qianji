/**
 * How to create a GitHub OAuth App, folded under the GitHub credentials form
 * (`GitHubCredentialSetupGuide.tsx`).
 */
import type { ReactElement } from "react";
import { ChevronDown, ExternalLink } from "lucide-react";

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
