import { featuresOf } from "./botFeatures";
/**
 * Secondary panes (`voice` | `browser` | `permissions` | `channels` | `data`)
 * for the Bot Settings shell (`src/builtin-plugins/bot-mode/BotSettingsSecondaryPanes.tsx`).
 */
import type { ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import {
  ArrowRight,
  ChevronRight,
  Globe,
  MonitorPlay,
  ShieldCheck,
} from "lucide-react";
import type { BotConnectorPolicyTier } from "@qianji/protocol";
import { BotChannelsSettingsPane, BotDataControlSettingsPane } from "./BotChannelsAndDataPanes";
import { getMergedConnectorCatalog, resolveConnectorState } from "./botConnectorCatalog";
import { ConnectorBrandIcon } from "./BotConnectorLogos";
import {
  openBotConnector,
  openBotLiveView,
  openBotSettings,
  patchBotUi,
  showBotStage,
  type BotSettingsTab,
  useBotSnapshot,
  useBotUiState,
} from "./botStore";
import { BotAvatarSettings } from "./avatar/BotAvatarSettings";

const POLICY_TIER_LABELS: Readonly<Record<BotConnectorPolicyTier, string>> = {
  "always-ask": "始终询问",
  "read-only-auto": "只读自动",
  "low-risk-auto": "低风险自动",
  "strict-read-only": "仅只读",
};

export function BotSettingsSecondaryPane({
  ctx,
  tab,
}: {
  readonly ctx?: Context;
  readonly tab: BotSettingsTab;
}): ReactElement {
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  if (tab === "voice") {
    return <BotAvatarSettings ctx={ctx} />;
  }

  if (tab === "channels") {
    return <BotChannelsSettingsPane ctx={ctx} />;
  }

  if (tab === "data") {
    return <BotDataControlSettingsPane ctx={ctx} />;
  }

  const mcpServers = snapshot.connectorConfigs.mcpServers ?? [];
  const mergedCatalog = getMergedConnectorCatalog(ui.pluginConnectors, snapshot);

  if (tab === "browser") {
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
                  onClick={() => openBotSettings("connectors")}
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
              onClick={() => {
                showBotStage();
                patchBotUi({ activeView: "chat", modal: null, rightPanelOpen: true, rightTab: "approvals" });
              }}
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
            onClick={() => openBotSettings("connectors")}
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
              onClick={() => openBotSettings("connectors")}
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
