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
  const hasChannels = flags.email || flags.telegram || flags.feishu;

  return (
    <div className="qj-bset-stack qj-channel-settings">
      {featuresOf(snapshot).inbox && (<section className="qj-bset-group">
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
                  : "在一处查看各个渠道的消息摘要。"}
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
          <span className="qj-bset-group-title">聊天工具</span>
        </div>
        <div className="qj-conn-list">
          <NativeConnectorSection adapter="feishu" ctx={ctx} />
          <NativeConnectorSection adapter="telegram" ctx={ctx} />
          <NativeConnectorSection adapter="email" ctx={ctx} />
        </div>
      </section> : !channels.length && <button type="button" className="qj-bset-btn soft sm"
        onClick={() => openBotSettings("plugins")}>在分身插件中启用消息服务</button>}
      {channels.length > 0 && <section className="qj-bset-group">
        <div className="qj-bset-group-head"><span className="qj-bset-group-title">其他账号</span></div>
        <div className="qj-conn-list">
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
      </section>}
    </div>
  );
}

export function BotDataControlSettingsPane({ ctx }: { readonly ctx?: Context }): ReactElement {
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const flags = featuresOf(snapshot);
  const ctrl = useBotController(ctx);
  const [resetTarget, setResetTarget] = useState<string | null>(null);
  const targetId = snapshot.botId ?? "";
  const confirmReset = resetTarget === targetId;

  return (
    <div className="qj-bset-stack">
      {(flags.soul || flags.memory) && <section className="qj-bset-group">
        <div className="qj-bset-group-head">
          <span className="qj-bset-group-title">{flags.soul && flags.memory ? "设定与记忆" : flags.soul ? "分身设定" : "长期记忆"}</span>
        </div>
        <div className="qj-bset-grid-2 qj-bset-docs">
          {flags.soul && <div className="qj-bset-doc-card">
            <div>
              <div className="qj-bset-row-title">分身设定</div>
              <div className="qj-bset-row-desc">
                分身的性格、说话方式和做事习惯。{snapshot.soulUpdatedAt && `更新于 ${snapshot.soulUpdatedAt}`}
              </div>
            </div>
            <div className="qj-bset-inline-controls">
              <button
                type="button"
                className="qj-bset-btn primary xs"
                onClick={() => openBotModal("soul", undefined, { returnToCurrent: true })}
              >
                <FilePenLine size={12} />
                <span>编辑设定</span>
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
              <div className="qj-bset-row-title">长期记忆</div>
              <div className="qj-bset-row-desc">
                分身记住的偏好、目标和重要信息。{snapshot.memoryUpdatedAt && `更新于 ${snapshot.memoryUpdatedAt}`}
              </div>
            </div>
            <div className="qj-bset-inline-controls">
              <button
                type="button"
                className="qj-bset-btn primary xs"
                onClick={() => openBotModal("memory", undefined, { returnToCurrent: true })}
              >
                <FilePenLine size={12} />
                <span>编辑记忆</span>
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
              <div className="qj-bset-row-title">清空分身对话与活动记录</div>
              <div className="qj-bset-row-desc">
                主聊天、旁聊、空间、目标和动态记录都会被清空，操作无法撤销。
              </div>
            </div>
            {confirmReset ? (
              <div className="qj-bset-inline-controls">
                <button type="button" className="qj-bset-btn soft sm" onClick={() => setResetTarget(null)}>
                  取消
                </button>
                <button
                  type="button"
                  className="qj-bset-btn danger sm"
                  onClick={() => {
                    setResetTarget(null);
                    void ctrl.resetAllData();
                  }}
                >
                  确认清空
                </button>
              </div>
            ) : (
              <button type="button" className="qj-bset-btn danger-outline sm" onClick={() => setResetTarget(targetId)}>
                <Trash2 size={13} />
                <span>清空记录</span>
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
