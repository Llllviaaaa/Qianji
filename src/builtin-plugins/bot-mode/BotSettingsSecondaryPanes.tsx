import { featuresOf } from "./botFeatures";
import { availableConnectors } from "./botConnectorPlugins";
/**
 * Secondary panes (`voice` | `browser` | `vault` | `permissions` | `channels` | `data`)
 * for the Bot Settings shell (`src/builtin-plugins/bot-mode/BotSettingsSecondaryPanes.tsx`).
 */
import type { ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import {
  ArrowRight,
  ChevronRight,
  Globe,
  KeyRound,
  MonitorPlay,
  ShieldCheck,
} from "lucide-react";
import type { BotConnectorPolicyTier } from "@qianji/protocol";
import { BotChannelsSettingsPane, BotDataControlSettingsPane } from "./BotChannelsAndDataPanes";
import { getMergedConnectorCatalog, resolveConnectorState } from "./botConnectorCatalog";
import { ConnectorBrandIcon } from "./BotConnectorLogos";
import { accountDirectory } from "./botAccountDirectory";
import { BotGitHubOAuthConfigCard } from "./BotGitHubOAuthConfigCard";
import { AccountSection } from "./BotAccountSections";
import {
  openBotConnector,
  openBotLiveView,
  patchBotUi,
  useBotSnapshot,
  useBotUiState,
} from "./botStore";
import { Live2DVoiceSettingsSection } from "./live2d/Live2DVoiceSettingsSection";

const POLICY_TIER_LABELS: Readonly<Record<BotConnectorPolicyTier, string>> = {
  "always-ask": "始终询问",
  "read-only-auto": "只读自动",
  "low-risk-auto": "低风险自动",
  "strict-read-only": "仅只读",
};

export function BotSettingsSecondaryPane({
  ctx,
}: {
  readonly ctx?: Context;
  readonly onClose: () => void;
}): ReactElement {
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  if (ui.settingsTab === "voice") {
    return <Live2DVoiceSettingsSection ctx={ctx} />;
  }

  if (ui.settingsTab === "channels") {
    return <BotChannelsSettingsPane ctx={ctx} />;
  }

  if (ui.settingsTab === "data") {
    return <BotDataControlSettingsPane ctx={ctx} />;
  }

  const mcpServers = snapshot.connectorConfigs.mcpServers ?? [];
  const mergedCatalog = getMergedConnectorCatalog(ui.pluginConnectors, snapshot);

  if (ui.settingsTab === "browser") {
    const browserEntries = mergedCatalog.filter((c) => c.authMode === "browser");
    return (
      <div className="qj-bset-stack">
        <section className="qj-bset-group">
          <div className="qj-bset-group-head">
            <span className="qj-bset-group-title">{featuresOf(snapshot).liveView ? "Computer Use 独立沙箱与人工接管" : "独立浏览器与连接器"}</span>
          </div>
          <div className="qj-bset-card">
            <div className="qj-bset-row">
              <div className="qj-bset-row-copy">
                <div className="qj-bset-row-title">
                  <Globe size={14.5} className="qj-bset-inline-icon" />
                  <span>独立浏览器会话隔离（仅用于长尾网页操作）</span>
                </div>
                <div className="qj-bset-row-desc">
                  已启用的应用及自定义 MCP 服务通过 OAuth 或 MCP 协议连接。独立浏览器用于没有公开 API 的网页操作。
                </div>
              </div>
              <div className="qj-bset-inline-controls">
                <button
                  type="button"
                  className="qj-bset-btn soft sm"
                  onClick={() => patchBotUi({ settingsTab: "connectors", activeConnectorId: null })}
                >
                  <span>MCP 连接器目录</span>
                  <ArrowRight size={12.5} />
                </button>
                {featuresOf(snapshot).liveView && (<button
                  type="button"
                  className="qj-bset-btn primary sm"
                  onClick={() => openBotLiveView(undefined, { returnToCurrent: true })}
                >
                  <MonitorPlay size={13} />
                  <span>查看实时画面</span>
                </button>)}
              </div>
            </div>
          </div>
        </section>

        {browserEntries.length > 0 && (
          <section className="qj-bset-group">
            <div className="qj-bset-group-head">
              <span className="qj-bset-group-title">扩展插件网页连接器</span>
            </div>
            <div className="qj-conn-list">
              {browserEntries.slice(0, 8).map((entry) => {
                const st = resolveConnectorState(entry, snapshot, ui.mcpStatus, mcpServers);
                return (
                  <button
                    key={entry.id}
                    type="button"
                    className="qj-conn-row"
                    onClick={() => openBotConnector(entry.id, "browser")}
                  >
                    <ConnectorBrandIcon id={entry.id} icon={entry.icon} iconBg={entry.iconBg} size={34} />
                    <div className="qj-conn-row-copy">
                      <div className="qj-conn-row-name">{entry.name}</div>
                      <div className="qj-conn-row-sub">{entry.tagline}</div>
                    </div>
                    <div className="qj-conn-row-right">
                      <span className={`qj-conn-action-chip${st.connected ? " connected" : ""}`}>
                        {st.connected ? "已授权" : "查看"}
                      </span>
                      <ChevronRight size={14} className="qj-conn-row-chevron" />
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>
    );
  }

  if (ui.settingsTab === "vault") {
    const cfgs = snapshot.connectorConfigs;
    const accounts = accountDirectory(snapshot, ui.pluginConnectors, ui.mcpStatus);
    const github = accounts.find(card => card.key === "github");
    const { feishu, telegram } = availableConnectors(snapshot);
    const bound = Boolean((feishu && cfgs.meetingsIm.hasFeishuWebhook) || (telegram && cfgs.meetingsIm.hasTelegramToken));
    const vaultRows: ReadonlyArray<{
      readonly label: string;
      readonly status: string;
      readonly active: boolean;
      readonly actionLabel: string;
      readonly onJump: () => void;
    }> = [
      {
        label: "远程执行节点访问密钥",
        status: snapshot.virtualServer.remote.hasStoredSecret ? "Bearer 密钥已加密存入保险箱" : "尚未配置远程执行节点密钥",
        active: Boolean(snapshot.virtualServer.remote.hasStoredSecret),
        actionLabel: "电脑设置",
        onJump: () => patchBotUi({ settingsTab: "server" }),
      },
      ...(feishu || telegram ? [{
        label: [feishu && "飞书", telegram && "Telegram"].filter(Boolean).join(" / ") + " 渠道密钥",
        status: bound ? "渠道密钥已加密" : "尚未绑定即时通讯密钥",
        active: bound,
        actionLabel: "消息渠道",
        onJump: () => patchBotUi({ settingsTab: "channels" }),
      }] : []),
      ...accounts.map(({ entry, label, connected }) => ({
        label: entry.name + " OAuth 授权令牌",
        status: label,
        active: connected,
        actionLabel: "连接器",
        onJump: () => openBotConnector(entry.id, "vault"),
      })),
    ];

    return (
      <div className="qj-bset-stack">
        <section className="qj-bset-group">
          <div className="qj-bset-group-head">
            <span className="qj-bset-group-title">系统级加密凭据底座</span>
          </div>
          <div className="qj-bset-card">
            <div className="qj-bset-row">
              <div className="qj-bset-row-copy">
                <div className="qj-bset-row-title">
                  <KeyRound size={14.5} className="qj-bset-inline-icon" />
                  <span>OS Keychain 硬件级密钥保险箱</span>
                </div>
                <div className="qj-bset-row-desc">
                  所有模型供应商 API Key 与外部凭据均由千机桌面底座统一加密存储，分身对话、SOUL.md 与记忆账本中绝不明文落盘。
                </div>
              </div>
              <button
                type="button"
                className="qj-bset-btn primary sm"
                onClick={() => patchBotUi({ settingsTab: "models" })}
              >
                <span>管理模型供应商与密钥</span>
                <ArrowRight size={13} />
              </button>
            </div>
          </div>
        </section>

        {github && (
          <section className="qj-bset-group">
            <div className="qj-bset-group-head">
              <span className="qj-bset-group-title">GitHub OAuth 应用凭据</span>
            </div>
            {github.entry.pluginItem?.nativeOAuth
              ? <AccountSection ctx={ctx} provider="github" connectorId="github" connected={github.connected} />
              : <BotGitHubOAuthConfigCard ctx={ctx} />}
          </section>
        )}

        <section className="qj-bset-group">
          <div className="qj-bset-group-head">
            <span className="qj-bset-group-title">分身凭据托管概览</span>
          </div>
          <div className="qj-bset-card">
            {vaultRows.map((item) => (
              <div key={item.label} className="qj-bset-row">
                <div className="qj-bset-row-copy">
                  <div className="qj-bset-row-title">
                    <span className="qj-bset-status-dot" data-tone={item.active ? "success" : "muted"} />
                    <span>{item.label}</span>
                  </div>
                  <div className="qj-bset-row-desc">{item.status}</div>
                </div>
                <button type="button" className="qj-bset-btn soft xs" onClick={item.onJump}>
                  <span>{item.actionLabel}</span>
                  <ArrowRight size={12} />
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  const connectedApps = mergedCatalog.map((entry) => ({
    entry,
    state: resolveConnectorState(entry, snapshot, ui.mcpStatus, mcpServers),
  })).filter((x) => x.state.connected);

  return (
    <div className="qj-bset-stack">
      <section className="qj-bset-group">
        <div className="qj-bset-group-head">
          <span className="qj-bset-group-title">对外动作强制审批边界</span>
        </div>
        <div className="qj-bset-card">
          <div className="qj-bset-row">
            <div className="qj-bset-row-copy">
              <div className="qj-bset-row-title">本地只读检索与笔记沉淀</div>
              <div className="qj-bset-row-desc">受控工作区 `/workspace` 内的分析、整理与草稿撰写自动执行不打断</div>
            </div>
            <span className="qj-conn-cap-badge allow">自动放行</span>
          </div>
          <div className="qj-bset-row">
            <div className="qj-bset-row-copy">
              <div className="qj-bset-row-title">对外发信、推送代码与高敏命令</div>
              <div className="qj-bset-row-desc">
                任何邮件发送、IM 群发、Git 推送、删除外部文件均自动拦截并排入右侧「批准」栏
              </div>
            </div>
            <span className="qj-conn-cap-badge ask">强制审批</span>
          </div>
          <div className="qj-bset-subbar between">
            <span className="qj-bset-muted-label">
              当前共有 <strong>{snapshot.pendingApprovals.length}</strong> 项外部动作等待你的审批确认
            </span>
            <button
              type="button"
              className="qj-bset-btn primary sm"
              onClick={() =>
                patchBotUi({ activeView: "chat", modal: null, rightPanelOpen: true, rightTab: "approvals" })
              }
            >
              <ShieldCheck size={13.5} />
              <span>查看当前待批准项 ({snapshot.pendingApprovals.length})</span>
            </button>
          </div>
        </div>
      </section>

      <section className="qj-bset-group">
        <div className="qj-bset-group-head">
          <span className="qj-bset-group-title">已连接应用权限策略</span>
          <button
            type="button"
            className="qj-bset-text-link"
            onClick={() => patchBotUi({ settingsTab: "connectors", activeConnectorId: null })}
          >
            <span>连接器目录</span>
            <ArrowRight size={12.5} />
          </button>
        </div>
        {connectedApps.length === 0 ? (
          <div className="qj-bset-card qj-bset-empty-card">
            <span>暂未连接外部应用，授权后可在此逐个检视与调整读写权限。</span>
            <button
              type="button"
              className="qj-bset-btn soft sm"
              onClick={() => patchBotUi({ settingsTab: "connectors", activeConnectorId: null })}
            >
              前往连接器
            </button>
          </div>
        ) : (
          <div className="qj-conn-list">
            {connectedApps.map(({ entry, state }) => (
              <button
                key={entry.id}
                type="button"
                className="qj-conn-row"
                onClick={() => openBotConnector(entry.id, "permissions")}
              >
                <ConnectorBrandIcon id={entry.id} icon={entry.icon} iconBg={entry.iconBg} size={34} />
                <div className="qj-conn-row-copy">
                  <div className="qj-conn-row-name">{entry.name}</div>
                  <div className="qj-conn-row-sub">{state.accountLabel || entry.tagline}</div>
                </div>
                <div className="qj-conn-row-right">
                  <span className="qj-conn-action-chip">{POLICY_TIER_LABELS[state.policyTier]}</span>
                  <ChevronRight size={14} className="qj-conn-row-chevron" />
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
