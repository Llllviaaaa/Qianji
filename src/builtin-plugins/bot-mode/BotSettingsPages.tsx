/**
 * The Bot's settings as pages of the app's Settings, listed under 分身 (`BotSettingsPages.tsx`).
 *
 * Each section the Bot used to show in its own settings window is one `settings.pages` entry
 * (`bot:<section>`), so the app has one place for settings. The Settings shell draws the
 * heading and the sidebar; a page here draws the section, plus the actions that belonged to
 * the old window's header and the way back out of a connector's detail view.
 */
import { useEffect, useRef, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { ArrowLeft, ArrowUpRight, MonitorPlay, Plus, Sparkles } from "lucide-react";
import { useFrontendService } from "@qianji/client";
import type { SettingsPageSlotProps, SlotComponentProps } from "@qianji/client-slots";
import { directConnectorEntries } from "./botDirectConnectors";
import { getMergedConnectorCatalog } from "./botConnectorCatalog";
import { featuresOf } from "./botFeatures";
import { botSettingsTabOfPage } from "./botSettingsNavigator";
import { isBotSettingsTab, resolveBotSettingsTabLabel } from "./botSettingsTabs";
import { BotSettingsPaneContent } from "./BotSettingsPanes";
import { openBotLiveView, openHostSettingsFromBot, useBotSnapshot, useBotUiState, type BotSettingsTab } from "./botStore";
import { closeBotConnectorDrilldown } from "./botUiActions";
import { openLive2DShowcase } from "./live2d/live2dDirectorStore";
import { useComputerStudioRuntimeSync } from "./computer-studio";
import { useBotRuntimeSync } from "./useBotRuntimeSync";

type PageProps = SlotComponentProps<SettingsPageSlotProps, "root">;

/** The page a section is drawn on: the section, with the header actions and the connector crumb. */
export function BotSettingsPage({ ctx, page, renderFactory }: PageProps): ReactElement {
  const requested = botSettingsTabOfPage(page);
  const tab: BotSettingsTab = isBotSettingsTab(requested) ? requested : "general";
  // These pages stand on their own when the Bot's stage is not shown, so they keep the Bot's data current.
  useBotRuntimeSync(ctx as Context | undefined);
  useComputerStudioRuntimeSync(ctx as Context | undefined);
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const navigationService = useFrontendService("navigationService", ctx);
  const rootRef = useRef<HTMLDivElement | null>(null);

  // Opening or leaving a connector's detail starts the page again from its top.
  useEffect(() => {
    const scroller = rootRef.current?.closest(".settings-page-scroll");
    if (scroller instanceof HTMLElement) scroller.scrollTop = 0;
  }, [ui.activeConnectorId]);

  const mcpServers = snapshot.connectorConfigs.mcpServers ?? [];
  const mergedCatalog = getMergedConnectorCatalog(ui.pluginConnectors, snapshot);
  const activeDirect = directConnectorEntries(snapshot).find((item) => item.id === ui.activeConnectorId);
  const isConnectorDrilldown = tab === "connectors" && (
    !!activeDirect || ui.activeConnectorId === "custom-mcp" ||
    ui.activeConnectorId?.startsWith("mcp-srv:") === true || mergedCatalog.some((c) => c.id === ui.activeConnectorId)
  );

  const activeConnectorTitle = (() => {
    const cid = ui.activeConnectorId;
    if (!cid) return "";
    if (activeDirect) return activeDirect.name;
    if (cid === "custom-mcp") return "添加自定义 MCP 服务器";
    if (cid.startsWith("mcp-srv:")) {
      const srvId = cid.slice("mcp-srv:".length);
      return mcpServers.find((s) => s.id === srvId)?.name ?? "自定义 MCP 服务器";
    }
    return mergedCatalog.find((c) => c.id === cid)?.name ?? cid;
  })();

  const originBackLabel =
    ui.connectorOriginTab !== null && ui.connectorOriginTab !== "connectors"
      ? `返回${resolveBotSettingsTabLabel(ui.connectorOriginTab)}`
      : "返回连接器";

  const showLiveView = tab === "browser" && featuresOf(snapshot).liveView;
  const hasActions = showLiveView || tab === "voice" || tab === "plugins";

  return (
    <div ref={rootRef} className="qj-bset-page" data-bot-settings-current={tab}>
      {(isConnectorDrilldown || hasActions) && (
        <div className="qj-bset-page-bar">
          {isConnectorDrilldown && (
            <div className="qj-bset-crumb-bar">
              <button type="button" className="qj-bset-crumb-back" onClick={() => closeBotConnectorDrilldown(ui.connectorOriginTab)}>
                <ArrowLeft size={14} strokeWidth={1.9} />
                <span>{originBackLabel}</span>
              </button>
              <span className="qj-bset-crumb-sep">/</span>
              <h2 className="qj-bset-crumb-current">{activeConnectorTitle}</h2>
            </div>
          )}
          <div className="qj-bset-page-actions">
            {showLiveView && (
              <button
                type="button"
                className="qj-bset-head-cta"
                onClick={() => openBotLiveView(undefined, { returnToCurrent: true })}
              >
                <MonitorPlay size={13.5} />
                <span>查看实时画面</span>
              </button>
            )}
            {tab === "voice" && (
              <button
                type="button"
                data-testid="settings-open-live2d-showcase"
                className="qj-bset-head-cta accent"
                onClick={() => openLive2DShowcase()}
              >
                <Sparkles size={13.5} />
                <span>角色与任务工坊</span>
              </button>
            )}
            {tab === "plugins" && (
              <button
                type="button"
                className="qj-bset-head-cta"
                onClick={() => openHostSettingsFromBot(navigationService, "plugins")}
              >
                <Plus size={13.5} />
                <span>安装 / 开发插件</span>
                <ArrowUpRight size={12.5} />
              </button>
            )}
          </div>
        </div>
      )}
      <BotSettingsPaneContent ctx={ctx as Context | undefined} renderFactory={renderFactory} tab={tab} />
    </div>
  );
}
