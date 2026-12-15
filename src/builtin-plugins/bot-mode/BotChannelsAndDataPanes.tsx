/**
 * Channels (`消息渠道`) and Data Control (`数据控制`) panes for Bot Settings
 * (`src/builtin-plugins/bot-mode/BotChannelsAndDataPanes.tsx`).
 */
import { NativeConnectorSection } from "./BotNativeConnectorSections";
import { accountDirectory } from "./botAccountDirectory";
import { availableConnectors } from "./botConnectorPlugins";
import { downloadBlob } from "./downloadBlob";
import { featuresOf } from "./botFeatures";
import { useState, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { ArrowRight, ChevronRight, Download, FilePenLine, Trash2 } from "lucide-react";
import { ConnectorBrandIcon } from "./BotConnectorLogos";
import {
  openBotConnector,
  openBotSettings,
  openBotModal,
  patchBotUi,
  showBotStage,
  useBotController,
  useBotSnapshot,
  useBotUiState,
} from "./botStore";

function downloadMarkdownFile(filename: string, content: string): void {
  downloadBlob(new Blob([content], { type: "text/markdown;charset=utf-8" }), filename);
}

export function BotChannelsSettingsPane({ ctx }: { readonly ctx?: Context }): ReactElement {
  const snapshot = useBotSnapshot();
  const ctrl = useBotController(ctx);
  const flags = availableConnectors(snapshot);
  const ui = useBotUiState();
  const channels = accountDirectory(snapshot, ui.pluginConnectors, ui.mcpStatus)
    .filter(card => card.entry.id === "gmail" || card.key === "github");
  const hasChannels = flags.email || flags.telegram || flags.feishu || channels.length > 0;

  return (
    <div className="qj-bset-stack">
      {featuresOf(snapshot).inbox && (<section className="qj-bset-group">
        <div className="qj-bset-group-head">
          <span className="qj-bset-group-title">分身聚合收件箱</span>
        </div>
        <div className="qj-bset-card">
          <div className="qj-bset-row">
            <div className="qj-bset-row-copy">
              <div className="qj-bset-row-title">
                <span className="qj-bset-status-dot" data-tone={snapshot.inboxEnabled ? "success" : "muted"} />
                <span>本地收件箱</span>
              </div>
              <div className="qj-bset-row-desc">
                {snapshot.inboxEnabled
                  ? `本地收件箱可用（${snapshot.inboxAddress || "local-inbox"}），可在右侧「邮箱」查看本地记录。`
                  : "启用本地收件箱，可集中查看消息摘要。"}
              </div>
            </div>
            {snapshot.inboxEnabled ? (
              <button
                type="button"
                className="qj-bset-btn soft sm"
                onClick={() => {
                  showBotStage();
                  patchBotUi({ activeView: "chat", modal: null, rightPanelOpen: true, rightTab: "inbox" });
                }}
              >
                <span>打开收件箱</span>
                <ArrowRight size={12.5} />
              </button>
            ) : (
              <button type="button" className="qj-bset-btn primary sm" onClick={() => void ctrl.enableInbox()}>
                启用本地收件箱
              </button>
            )}
          </div>
        </div>
      </section>)}

      {hasChannels ? <section className="qj-bset-group">
        <div className="qj-bset-group-head">
          <span className="qj-bset-group-title">消息服务与账号</span>
        </div>
        <div className="qj-conn-list">
          <NativeConnectorSection adapter="feishu" ctx={ctx} />
          <NativeConnectorSection adapter="telegram" ctx={ctx} />
          <NativeConnectorSection adapter="email" ctx={ctx} />
          {channels.map(({ entry, connected, label, accountLabel }) => (
            <button key={entry.id} type="button" className="qj-conn-row" onClick={() => openBotConnector(entry.id, "channels")}>
              <ConnectorBrandIcon id={entry.id} size={36} />
              <div className="qj-conn-row-copy">
                <div className="qj-conn-row-name">{entry.id === "gmail" ? "Gmail · Google OAuth" : "GitHub 仓库动态"}</div>
                <div className="qj-conn-row-sub">{accountLabel || entry.tagline}</div>
              </div>
              <div className="qj-conn-row-right">
                <span className={connected ? "qj-conn-action-chip connected" : "qj-conn-action-chip"}>{label}</span>
                <ChevronRight size={14} className="qj-conn-row-chevron" />
              </div>
            </button>
          ))}
        </div>
      </section> : <button type="button" className="qj-bset-btn soft sm"
        onClick={() => openBotSettings("plugins")}>在分身插件中启用消息服务</button>}
    </div>
  );
}

export function BotDataControlSettingsPane({ ctx }: { readonly ctx?: Context }): ReactElement {
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const flags = featuresOf(snapshot);
  const ctrl = useBotController(ctx);
  const [confirmReset, setConfirmReset] = useState(false);

  return (
    <div className="qj-bset-stack">
      {(flags.soul || flags.memory) && <section className="qj-bset-group">
        <div className="qj-bset-group-head">
          <span className="qj-bset-group-title">{flags.soul && flags.memory ? "透明契约与长期记忆档案" : flags.soul ? "分身设定" : "长期记忆"}</span>
        </div>
        <div className="qj-bset-grid-2">
          {flags.soul && <div className="qj-bset-doc-card">
            <div>
              <div className="qj-bset-row-title">SOUL.md · 灵魂契约</div>
              <div className="qj-bset-row-desc">
                定义分身的性格底色、沟通语气与行事准则（更新于 {snapshot.soulUpdatedAt}）
              </div>
            </div>
            <div className="qj-bset-inline-controls">
              <button
                type="button"
                className="qj-bset-btn primary xs"
                onClick={() => openBotModal("soul", undefined, { returnToCurrent: true })}
              >
                <FilePenLine size={12} />
                <span>在线编辑</span>
              </button>
              <button
                type="button"
                className="qj-bset-btn soft xs"
                onClick={() => downloadMarkdownFile("SOUL.md", snapshot.soulContent)}
              >
                <Download size={12} />
                <span>导出 SOUL.md</span>
              </button>
            </div>
          </div>}

          {flags.memory && <div className="qj-bset-doc-card">
            <div>
              <div className="qj-bset-row-title">MEMORY.md · 长期记忆</div>
              <div className="qj-bset-row-desc">
                记录你的偏好、长期目标与关键协作上下文（更新于 {snapshot.memoryUpdatedAt}）
              </div>
            </div>
            <div className="qj-bset-inline-controls">
              <button
                type="button"
                className="qj-bset-btn primary xs"
                onClick={() => openBotModal("memory", undefined, { returnToCurrent: true })}
              >
                <FilePenLine size={12} />
                <span>在线编辑</span>
              </button>
              <button
                type="button"
                className="qj-bset-btn soft xs"
                onClick={() => downloadMarkdownFile("MEMORY.md", ui.memoryContent || "# MEMORY.md\n")}
              >
                <Download size={12} />
                <span>导出 MEMORY.md</span>
              </button>
            </div>
          </div>}
        </div>
      </section>}

      <section className="qj-bset-group">
        <div className="qj-bset-group-head">
          <span className="qj-bset-group-title">重置与清理</span>
        </div>
        <div className="qj-bset-card danger">
          <div className="qj-bset-row">
            <div className="qj-bset-row-copy">
              <div className="qj-bset-row-title">清空 Bot 对话与状态数据</div>
              <div className="qj-bset-row-desc">
                重置主聊天、旁聊、空间、目标与动态记录，恢复全新初始状态（操作不可撤销）
              </div>
            </div>
            {confirmReset ? (
              <div className="qj-bset-inline-controls">
                <button type="button" className="qj-bset-btn soft sm" onClick={() => setConfirmReset(false)}>
                  取消
                </button>
                <button
                  type="button"
                  className="qj-bset-btn danger sm"
                  onClick={() => {
                    setConfirmReset(false);
                    void ctrl.resetAllData();
                  }}
                >
                  确认清空
                </button>
              </div>
            ) : (
              <button type="button" className="qj-bset-btn danger-outline sm" onClick={() => setConfirmReset(true)}>
                <Trash2 size={13} />
                <span>清空重置</span>
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
