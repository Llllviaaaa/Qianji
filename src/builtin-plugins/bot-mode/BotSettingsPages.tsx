/**
 * The Bot's settings as pages of the app's Settings, listed under 分身 (`BotSettingsPages.tsx`).
 *
 * Each section the Bot used to show in its own settings window is one `settings.pages` entry
 * (`bot:<section>`), so the app has one place for settings. The Settings shell draws the
 * heading and the sidebar; a page here draws the section, plus the way back out of a connector's detail view.
 */
import { useLayoutEffect, useRef, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { ArrowLeft } from "lucide-react";
import { Select } from "@qianji/client-primitives";
import { PRIMARY_BOT_ID } from "@qianji/protocol";
import type { SettingsPageSlotProps, SlotComponentProps } from "@qianji/client-slots";
import { focusedConnector } from "./botDirectConnectors";
import { getMergedConnectorCatalog } from "./botConnectorCatalog";
import { botSettingsTabOfPage } from "./botSettingsNavigator";
import { isBotSettingsTab, resolveBotSettingsTabLabel } from "./botSettingsTabs";
import { BotSettingsPaneContent } from "./BotSettingsPanes";
import { useBotController, useBotSnapshot, useBotUiState, type BotSettingsTab } from "./botStore";
import { ConnectorBackButton, ConnectorDraftGuard } from "./ConnectorDraft";
import { useComputerStudioRuntimeSync } from "./computer-studio";
import { useBotRoster } from "./botRoster";
import { useBotRosterActions } from "./useBotRosterActions";
import { useBotRuntimeSync } from "./useBotRuntimeSync";

type PageProps = SlotComponentProps<SettingsPageSlotProps, "root">;

/** The sections that differ from Bot to Bot. The others hold what all Bots share. */
const PER_BOT_TABS: ReadonlySet<BotSettingsTab> = new Set(["voice", "data"]);

/** Names the Bot these settings are for, and switches to another, once there is more than one. */
function BotSettingsTarget({ ctx }: { readonly ctx?: Context }): ReactElement | null {
  const snapshot = useBotSnapshot();
  const { refresh } = useBotController(ctx);
  const actions = useBotRosterActions(ctx, refresh);
  const bots = (useBotRoster() ?? []).filter((bot) => !bot.archived && bot.loadError === undefined);
  if (bots.length < 2) return null;
  return (
    <label className="qj-bset-target">
      <span>正在设置</span>
      <Select
        aria-label="正在设置的分身"
        value={snapshot.botId ?? PRIMARY_BOT_ID}
        options={bots.map((bot) => ({ value: bot.id, label: bot.displayName }))}
        onValueChange={(id) => {
          const bot = bots.find((item) => item.id === id);
          if (bot) actions.open(bot);
        }}
      />
    </label>
  );
}

/** The page a section is drawn on: the section, with the connector crumb. */
export function BotSettingsPage({ ctx, page, renderActions }: PageProps): ReactElement {
  const requested = botSettingsTabOfPage(page);
  const tab: BotSettingsTab = isBotSettingsTab(requested) ? requested : "general";
  // These pages stand on their own when the Bot's stage is not shown, so they keep the Bot's data current.
  useBotRuntimeSync(ctx as Context | undefined);
  useComputerStudioRuntimeSync(ctx as Context | undefined);
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const rootRef = useRef<HTMLDivElement | null>(null);

  // Opening or leaving a connector's detail starts the page again from its top.
  useLayoutEffect(() => {
    if (tab !== "connectors") return;
    const scroller = rootRef.current?.closest(".settings-page-scroll");
    if (scroller instanceof HTMLElement) scroller.scrollTop = 0;
  }, [tab, ui.activeConnectorId]);

  const mcpServers = snapshot.connectorConfigs.mcpServers ?? [];
  const mergedCatalog = getMergedConnectorCatalog(ui.pluginConnectors, snapshot);
  const activeDirect = focusedConnector(snapshot, ui.activeConnectorId);
  const isConnectorDrilldown = tab === "connectors" && (
    !!activeDirect || ui.activeConnectorId === "custom-mcp" ||
    ui.activeConnectorId?.startsWith("mcp-srv:") === true || mergedCatalog.some((c) => c.id === ui.activeConnectorId)
  );

  const channelEditor = isConnectorDrilldown && (activeDirect?.key === "feishu" || activeDirect?.key === "telegram");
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

  return (
    <ConnectorDraftGuard isDirty={() => !!rootRef.current?.querySelector('[data-settings-dirty="true"]')}>
      <div ref={rootRef} className="qj-bset-page" data-bot-settings-current={tab} data-channel-editor={channelEditor || undefined}>
        {PER_BOT_TABS.has(tab) && <BotSettingsTarget ctx={ctx as Context | undefined} />}
        {isConnectorDrilldown && (
          <div className="qj-bset-crumb-bar">
            <ConnectorBackButton>
              <ArrowLeft size={14} strokeWidth={1.9} />
              <span>{originBackLabel}</span>
            </ConnectorBackButton>
            {channelEditor ? <h1 className="qj-bset-crumb-current">连接{activeConnectorTitle}</h1> : <>
              <span className="qj-bset-crumb-sep">/</span>
              <h2 className="qj-bset-crumb-current">{activeConnectorTitle}</h2>
            </>}
          </div>
        )}
        <BotSettingsPaneContent renderActions={renderActions} key={tab === "general" ? snapshot.botId ?? PRIMARY_BOT_ID : tab} ctx={ctx as Context | undefined} tab={tab} />
      </div>
    </ConnectorDraftGuard>
  );
}
