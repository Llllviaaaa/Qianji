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
          <div className="qj-bset-card">
            {featuresOf(snapshot).liveView && <div className="qj-bset-row">
              <div className="qj-bset-row-copy">
                <div className="qj-bset-row-title"><MonitorPlay size={16} />查看分身的操作</div>
                <div className="qj-bset-row-desc">需要登录或确认时，你可以接手操作。</div>
              </div>
              <button type="button" className="qj-bset-btn primary sm"
                onClick={() => openBotLiveView(undefined, { returnToCurrent: true })}>
                查看实时画面
              </button>
            </div>}
            <div className="qj-bset-row">
              <div className="qj-bset-row-copy">
                <div className="qj-bset-row-title"><Globe size={16} />连接常用应用</div>
                <div className="qj-bset-row-desc">在连接器里授权应用或添加 MCP 服务，分身就可以直接使用它们。</div>
              </div>
              <button type="button" className="qj-bset-btn soft sm" onClick={() => openBotSettings("connectors")}>
                MCP 连接器目录 <ArrowRight size={13} />
              </button>
            </div>
          </div>
        </section>

        {browserEntries.length > 0 && (
          <section className="qj-bset-group">
            <div className="qj-bset-group-head">
              <span className="qj-bset-group-title">需要网页登录的应用</span>
            </div>
            <div className="qj-conn-list">
              {browserEntries.map((entry) => {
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
          <span className="qj-bset-group-title">哪些操作需要批准</span>
        </div>
        <div className="qj-bset-card">
          <div className="qj-bset-row">
            <div className="qj-bset-row-copy">
              <div className="qj-bset-row-title">查找资料、整理笔记</div>
              <div className="qj-bset-row-desc">分身可以在自己的工作区内查找资料、分析内容和写草稿。</div>
            </div>
            <span className="qj-conn-cap-badge allow">自动放行</span>
          </div>
          <div className="qj-bset-row">
            <div className="qj-bset-row-copy">
              <div className="qj-bset-row-title">发消息、推送代码等操作</div>
              <div className="qj-bset-row-desc">
                发送邮件、群发消息、推送代码或删除外部文件前，需要你先批准。
              </div>
            </div>
            <span className="qj-conn-cap-badge ask">需要批准</span>
          </div>
          <div className="qj-bset-subbar between">
            <span className="qj-bset-muted-label">
              {snapshot.pendingApprovals.length ? `有 ${snapshot.pendingApprovals.length} 项操作等你批准` : "暂无待批准的操作"}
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
              <span>查看审批列表</span>
            </button>
          </div>
        </div>
      </section>

      <section className="qj-bset-group">
        <div className="qj-bset-group-head">
          <span className="qj-bset-group-title">应用权限</span>
          {connectedApps.length > 0 && (
            <button type="button" className="qj-bset-text-link" onClick={() => openBotSettings("connectors")}>
              管理连接器 <ArrowRight size={13} />
            </button>
          )}
        </div>
        {connectedApps.length === 0 ? (
          <div className="qj-bset-card qj-bset-empty-card">
            <span>还没有连接应用。连接后，可以在这里调整每个应用的读写权限。</span>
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
