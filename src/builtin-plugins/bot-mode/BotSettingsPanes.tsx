import { NativeConnectorSection } from "./BotNativeConnectorSections";
import { backgroundModelAvailable, featuresOf } from "./botFeatures";
/**
 * Primary content panes (`general` | `features` | `server` | `connectors`) +
 * delegation to `BotSettingsSecondaryPane` for the Bot Settings shell.
 */
import { useState, type ReactElement, type ReactNode } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { ArrowRight, CalendarClock, Play } from "lucide-react";
import { useAppStore, useFrontendService } from "@qianji/client";
import { Switch } from "@qianji/client-primitives";
import { BotConnectorsConsole } from "./BotConnectorsConsole";
import { BotPluginsSettingsPane } from "./BotPluginsSettingsPane";
import { BotFeatureCenter } from "./BotFeatureCenter";
import { decodeBotModelKey, encodeBotModelKey } from "./botModelKey";
import { BotSettingsSecondaryPane } from "./BotSettingsSecondaryPanes";
import { VirtualServerConsole } from "./BotVirtualServerConsole";
import {
  openBotScheduledModal,
  openBotSettings,
  type BotSettingsTab,
  useBotController,
  useBotSnapshot,
  useBotUiState,
} from "./botStore";
import { BotStartupPreferences } from "./BotStartupPreferences";
import { BotSettingsRoster } from "./BotSettingsRoster";

export function BotSettingsPaneContent({
  ctx, renderActions,
  tab,
}: {
  readonly ctx?: Context;
  readonly tab: BotSettingsTab;
  readonly renderActions?: (children: ReactNode) => ReactNode;
}): ReactElement {
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const flags = featuresOf(snapshot);
  const ctrl = useBotController(ctx);
  const navigationService = useFrontendService("navigationService", ctx);
  const workspaceService = useFrontendService("workspaceService", ctx);
  const appSettings = useAppStore((s) => s.settings);
  const saveAppSettings = useAppStore((s) => s.saveSettings);

  const [wsDraft, setWsDraft] = useState(snapshot.customBotCwd ?? "");
  const [wsKey, setWsKey] = useState(snapshot.customBotCwd ?? "");
  if (wsKey !== (snapshot.customBotCwd ?? "")) {
    setWsKey(snapshot.customBotCwd ?? "");
    setWsDraft(snapshot.customBotCwd ?? "");
  }

  const applyWorkspaceDir = async (nextDir: string) => {
    const clean = nextDir.trim();
    setWsDraft(clean);
    if (!await ctrl.configureBot({ workspaceDir: clean })) return;
    // The app setting is the first Bot's folder.
    if (appSettings !== null && snapshot.botId === undefined) {
      await saveAppSettings({ ...appSettings, botWorkspaceDir: clean });
    }
    navigationService?.showToast(
      clean ? `分身主工作区已切换至：${clean}` : "已恢复默认分身主工作区",
      "info",
    );
  };

  const closeToTray = appSettings?.closeToTrayInBotMode ?? true;
  const availableModels = ui.availableModels;
  const pacing = snapshot.pacing;
  const modelCfg = snapshot.modelConfig;

  if (tab === "plugins") return <BotPluginsSettingsPane ctx={ctx} />;
  if (tab === "features") return <BotFeatureCenter ctx={ctx} />;

  if (tab === "server") {
    return <VirtualServerConsole ctx={ctx} />;
  }

  if (tab === "connectors") {
    return <BotConnectorsConsole ctx={ctx} />;
  }

  if (tab !== "general") {
    return <BotSettingsSecondaryPane ctx={ctx} tab={tab} />;
  }

  return (
    <div className="qj-bset-stack">
      <BotSettingsRoster renderActions={renderActions} ctx={ctx} pendingPath={wsDraft !== (snapshot.customBotCwd ?? "")} />
      <BotStartupPreferences />
      <details className="qj-bot-specific">
        <summary>
          <span>更多设置 · {snapshot.profile.displayName}</span>
          <small>{flags.patrol ? "模型、巡检、免打扰与工作目录" : "模型与工作目录"}</small>
        </summary>
        <div className="qj-bset-stack">
      {/* 1. Identity & Appearance */}
      <section className="qj-bset-group">
        <div className="qj-bset-group-head">
          <span className="qj-bset-group-title">当前分身</span>
          <button
            type="button"
            className="qj-bset-text-link"
            onClick={() => openBotSettings("voice")}
          >
            <span>定制虚拟形象</span>
            <ArrowRight size={12.5} />
          </button>
        </div>

        <div className="qj-bset-card">
          <div className="qj-bset-row">
            <div className="qj-bset-row-copy">
              <div className="qj-bset-row-title">分身名称</div>
              <div className="qj-bset-row-desc">用于对话、侧栏和搜索结果。</div>
            </div>
            <input
              type="text"
              data-settings-field="bot-name" aria-label="分身名称"
              key={snapshot.profile.displayName}
              defaultValue={snapshot.profile.displayName}
              onBlur={(e) => {
                const displayName = e.target.value.trim() || (snapshot.botId ? snapshot.profile.displayName : "千机");
                if (displayName !== snapshot.profile.displayName) void ctrl.updateProfile({ displayName });
              }}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur(); }}
              className="qj-bset-input sm"
            />
          </div>

          <div className="qj-bset-row">
            <div className="qj-bset-row-copy">
              <div className="qj-bset-row-title">关闭窗口后在后台运行</div>
              <div className="qj-bset-row-desc">在系统托盘中保留千机，继续接收任务通知。</div>
            </div>
            <Switch
              checked={closeToTray}
              aria-label="关闭窗口时驻留系统托盘"
              onCheckedChange={(checked) => {
                if (appSettings !== null) {
                  void saveAppSettings({ ...appSettings, closeToTrayInBotMode: checked });
                }
              }}
            />
          </div>
        </div>
      </section>

      {/* 2. Dedicated Bot Model Routing */}
      <section className="qj-bset-group">
        <div className="qj-bset-group-head">
          <span className="qj-bset-group-title">模型</span>
          <button
            type="button"
            className="qj-bset-text-link"
            onClick={() => openBotSettings("models")}
          >
            <span>管理模型</span>
            <ArrowRight size={12.5} />
          </button>
        </div>

        <div className="qj-bset-card qj-bset-card-pad">
          {availableModels.length === 0 && (
            <div className="qj-bset-callout">
              <span>还没有可用模型。添加服务商和密钥后就可以开始对话。</span>
              <button
                type="button"
                className="qj-bset-btn soft xs"
                onClick={() => openBotSettings("models")}
              >
                去配置密钥
              </button>
            </div>
          )}

          <div className="qj-bset-grid-2">
            <label className="qj-bset-field">
              <span className="qj-bset-field-label">对话模型</span>
              <select
                data-settings-field="bot-main-model" aria-label="主力对话模型"
                data-testid="bot-primary-model-select"
                value={encodeBotModelKey(modelCfg.primary)}
                onChange={(e) => {
                  const nextPrimary = decodeBotModelKey(e.target.value);
                  void ctrl.configureBot({ modelConfig: { primary: nextPrimary } });
                }}
                className="qj-bset-select"
              >
                <option value="">跟随默认模型</option>
                {availableModels.map((m) => (
                  <option key={`${m.provider}::${m.id}`} value={`${m.provider}::${m.id}`}>
                    {m.name} ({m.provider})
                  </option>
                ))}
              </select>
            </label>

            {backgroundModelAvailable(flags) && (<label className="qj-bset-field">
              <span className="qj-bset-field-label">{flags.patrol ? "后台轻巡检模型" : "后台总结模型"}</span>
              <select
                data-settings-field="bot-background-model" aria-label={flags.patrol ? "后台轻巡检模型" : "后台总结模型"}
                data-testid={flags.patrol ? "bot-patrol-model-select" : "bot-background-model-select"}
                value={encodeBotModelKey(modelCfg.patrol)}
                onChange={(e) => {
                  const nextPatrol = decodeBotModelKey(e.target.value);
                  void ctrl.configureBot({ modelConfig: { patrol: nextPatrol } });
                }}
                className="qj-bset-select"
              >
                <option value="">跟随主力模型</option>
                {availableModels.map((m) => (
                  <option key={`${m.provider}::${m.id}`} value={`${m.provider}::${m.id}`}>
                    {m.name} ({m.provider})
                  </option>
                ))}
              </select>
            </label>)}
          </div>
        </div>
      </section>

      {/* 3. Proactive Heartbeat & Quiet Hours */}
      {(flags.patrol || flags.schedule) && (<section className="qj-bset-group">
        <div className="qj-bset-group-head">
          <span className="qj-bset-group-title">{flags.patrol ? "后台巡检与免打扰" : "预定任务"}</span>
          {flags.schedule && (<button
            type="button"
            className="qj-bset-text-link"
            onClick={() => openBotScheduledModal(null, { returnToCurrent: true })}
          >
            <CalendarClock size={12.5} />
            <span>管理预定任务</span>
            <ArrowRight size={12.5} />
          </button>)}
        </div>

        {flags.patrol && (<div className="qj-bset-card">
          <div className="qj-bset-row">
            <div className="qj-bset-row-copy">
              <div className="qj-bset-row-title">后台静默巡检</div>
              <div className="qj-bset-row-desc">
                按周期检查已连接的服务，免打扰时段不弹窗
              </div>
            </div>
            <div className="qj-bset-inline-controls">
              <button
                type="button"
                disabled={ui.pendingActions.includes("patrol-now")}
                onClick={() => void ctrl.runPatrolNow()}
                className="qj-bset-btn soft sm"
              >
                <Play size={12} />
                <span>立即巡检</span>
              </button>
              <Switch
                checked={pacing.heartbeatEnabled}
                aria-label="启用后台主动巡检"
                onCheckedChange={(checked) => void ctrl.configureBot({ pacing: { heartbeatEnabled: checked } })}
              />
            </div>
          </div>

          <div className="qj-bset-subbar">
            <label className="qj-bset-inline-field">
              <span>巡检频率</span>
              <select
                data-settings-field="bot-frequency" aria-label="巡检频率"
                value={String(pacing.heartbeatIntervalMinutes)}
                onChange={(e) =>
                  void ctrl.configureBot({ pacing: { heartbeatIntervalMinutes: Number(e.target.value) } })
                }
                className="qj-bset-select compact"
              >
                <option value="5">每 5 分钟</option>
                <option value="15">每 15 分钟</option>
                <option value="30">每 30 分钟</option>
                <option value="60">每 60 分钟</option>
              </select>
            </label>

            <div className="qj-bset-inline-field">
              <Switch
                checked={pacing.quietHoursEnabled}
                data-settings-field="bot-quiet" aria-label="开启免打扰时段"
                onCheckedChange={(checked) => void ctrl.configureBot({ pacing: { quietHoursEnabled: checked } })}
              />
              <span>免打扰时段</span>
              <input
                type="time"
                aria-label="免打扰开始时间"
                value={pacing.quietHoursStart}
                onChange={(e) => void ctrl.configureBot({ pacing: { quietHoursStart: e.target.value } })}
                className="qj-bset-time-input"
              />
              <span>–</span>
              <input
                type="time"
                aria-label="免打扰结束时间"
                value={pacing.quietHoursEnd}
                onChange={(e) => void ctrl.configureBot({ pacing: { quietHoursEnd: e.target.value } })}
                className="qj-bset-time-input"
              />
            </div>
          </div>
        </div>)}
      </section>)}

      {/* 4. Workspace & Desktop Awareness */}
      <section className="qj-bset-group">
        <div className="qj-bset-group-head">
          <span className="qj-bset-group-title">工作目录和应用监测</span>
        </div>

        <div className="qj-bset-card">
          <div className="qj-bset-row stack">
            <div className="qj-bset-row-top">
              <div className="qj-bset-row-copy">
                <div className="qj-bset-row-title">分身工作目录</div>
                <div className="qj-bset-row-desc">
                  当前生效：<code className="qj-bset-code">{snapshot.botCwd || "默认目录"}</code>
                  <span className="qj-bset-tag">{snapshot.customBotCwd ? "自定义" : "默认"}</span>
                </div>
              </div>
              {Boolean(snapshot.customBotCwd) && (
                <button
                  type="button"
                  className="qj-bset-btn soft xs"
                  onClick={() => void applyWorkspaceDir("")}
                >
                  恢复默认
                </button>
              )}
            </div>

            <div className="qj-bset-path-bar" data-settings-dirty={wsDraft !== (snapshot.customBotCwd ?? "") || undefined}>
              <input
                type="text"
                data-settings-field="bot-folder" aria-label="分身主工作区目录"
                value={wsDraft}
                onChange={(e) => setWsDraft(e.target.value)}
                placeholder={snapshot.botCwd || "如 D:\\QianjiBot\\workspace（留空使用默认目录）"}
                className="qj-bset-input mono"
              />
              <button
                type="button"
                className="qj-bset-btn soft sm"
                onClick={async () => {
                  const picked = await workspaceService?.pickFolder().catch(() => null);
                  if (picked && picked.trim() !== "") {
                    await applyWorkspaceDir(picked.trim());
                  }
                }}
              >
                选择目录
              </button>
              {wsDraft !== (snapshot.customBotCwd ?? "") && (
                <button type="button" className="qj-bset-btn soft sm"
                  onClick={() => setWsDraft(snapshot.customBotCwd ?? "")}>还原路径</button>
              )}
              <button
                type="button"
                className="qj-bset-btn primary sm"
                onClick={() => void applyWorkspaceDir(wsDraft)}
              >
                保存路径
              </button>
            </div>
          </div>

          <NativeConnectorSection adapter="processes" ctx={ctx} />
        </div>
      </section>
        </div>
      </details>
    </div>
  );
}
