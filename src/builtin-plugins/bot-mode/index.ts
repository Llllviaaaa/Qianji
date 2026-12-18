/**
 * Vite companion for the `bot-entry` feature plugin (`src/builtin-plugins/bot-mode/index.ts`).
 *
 * Registers `bot.rail` and `bot.stage` component factories plus Bot-scoped
 * shortcuts (`Ctrl+K` global search, `Ctrl+J` channel sidebar toggle, and
 * `navigationService.onBotOpenSettings` interception) and the Bot's pages in the app's
 * Settings (`settings.pages`, group 分身), while adhering 100% to ADR 0023 external-plugin
 * import parity.
 */
import type { Context, Plugin } from "@deepseek-ai/cordis";
import { lazy } from "react";
import { botUiStore, openBotModal, patchBotUi, type BotSettingsTab } from "./botStore";
import { toggleAllBotFolds } from "./botRoster";
import { botSettingsPageId, botSettingsTabOfPage, setBotSettingsNavigator } from "./botSettingsNavigator";
import { registerBotSettingsPages } from "./botSettingsTabs";
import { listenForBotReplies } from "./botReplyNotices";

export const BOT_ENTRY_PLUGIN_ID = "bot-entry";

// The Bot views and their renderer libraries load when Bot mode is first shown.
const BotLeftRail = lazy(() => import("./BotLeftRail").then((m) => ({ default: m.BotLeftRail })));
const BotSettingsPage = lazy(() => import("./BotSettingsPages").then((m) => ({ default: m.BotSettingsPage })));
const BotPluginsSettingsSection = lazy(() =>
  import("./BotPluginsSettingsSection").then((m) => ({ default: m.BotPluginsSettingsSection })));

export const botModePlugin: Plugin.Object = {
  name: BOT_ENTRY_PLUGIN_ID,
  inject: [
    "slots",
    "sessionService",
    "workspaceService",
    "workbenchService",
    "navigationService",
    "shortcutService",
    "rpcService",
  ],
  apply(ctx: Context) {
    let disposed = false;
    ctx.effect(() => () => { disposed = true; });
    const BotStage = lazy(async () => {
      const m = await import("./BotStage");
      if (!disposed) {
        m.installBotFeatureViews(ctx);
        m.installNativeConnectorSections(ctx);
      }
      return { default: m.BotStage };
    });
    ctx.slots.defineSlot("bot.connector.sections", { kind: "keyed", scope: "root" });

    // The Bot's settings are pages of the app's Settings, under 分身.
    registerBotSettingsPages(ctx, BOT_ENTRY_PLUGIN_ID, BotSettingsPage);
    // Which plugins the Bot uses is set on the app's 插件 page, under the app's own plugin list.
    ctx.slots.register("settings.sections", {
      id: `${BOT_ENTRY_PLUGIN_ID}:settings:plugins`,
      pluginId: BOT_ENTRY_PLUGIN_ID,
      tier: "builtin",
      order: 20,
      component: BotPluginsSettingsSection,
    });
    const nav = ctx.navigationService;
    setBotSettingsNavigator({
      open: (page) => nav.openSettings(page),
      showStage: () => nav.closeSettings(),
      current: () => {
        const snap = nav.getSnapshot();
        return snap.settingsOpen ? snap.settingsPage : null;
      },
    });
    ctx.effect(() => () => setBotSettingsNavigator(null));
    // Replies finished while the window is in the background are told of on the desktop.
    ctx.effect(() => listenForBotReplies(ctx.rpcService.bot, nav));
    // A page picked in the Settings sidebar is the section the Bot's own links return to.
    const followSettingsPage = (): void => {
      const snap = nav.getSnapshot();
      const tab = snap.settingsOpen ? botSettingsTabOfPage(snap.settingsPage) : null;
      if (tab !== null && tab !== botUiStore.get().settingsTab) {
        patchBotUi({ settingsTab: tab as BotSettingsTab, activeConnectorId: null, connectorOriginTab: null, serverFeedback: null });
      }
    };
    ctx.effect(() => nav.subscribe(followSettingsPage));
    // And the other way: when the Bot moves to another section (a connector's detail closing, say),
    // the Settings page on screen goes there too.
    ctx.effect(() => botUiStore.subscribe(() => {
      const snap = nav.getSnapshot();
      const shown = snap.settingsOpen ? botSettingsTabOfPage(snap.settingsPage) : null;
      const wanted = botUiStore.get().settingsTab;
      if (shown !== null && shown !== wanted) nav.openSettings(botSettingsPageId(wanted));
    }));

    ctx.slots.registerFactory("bot.rail", {
      id: `${BOT_ENTRY_PLUGIN_ID}:rail`,
      pluginId: BOT_ENTRY_PLUGIN_ID,
      tier: "builtin",
      priority: 0,
      scope: "root",
      component: BotLeftRail,
    });

    ctx.slots.registerFactory("bot.stage", {
      id: `${BOT_ENTRY_PLUGIN_ID}:stage`,
      pluginId: BOT_ENTRY_PLUGIN_ID,
      tier: "builtin",
      priority: 0,
      scope: "root",
      component: BotStage,
    });

    const isBotActive = (): boolean => ctx.navigationService.getSnapshot().shellMode === "bot";

    ctx.shortcutService.register({
      id: `${BOT_ENTRY_PLUGIN_ID}:search`,
      pluginId: BOT_ENTRY_PLUGIN_ID,
      key: "Ctrl+K",
      label: "Bot 全局搜索",
      allowInEditable: true,
      when: (sc) => isBotActive() && !sc.inTerminal,
      run: () => {
        openBotModal("search");
      },
    });

    ctx.shortcutService.register({
      id: `${BOT_ENTRY_PLUGIN_ID}:toggle-sidebar`,
      pluginId: BOT_ENTRY_PLUGIN_ID,
      key: "Ctrl+J",
      label: "折叠或展开所有 Bot 的会话",
      allowInEditable: true,
      when: (sc) => isBotActive() && !sc.inTerminal,
      run: () => toggleAllBotFolds(),
    });

    ctx.shortcutService.register({
      id: `${BOT_ENTRY_PLUGIN_ID}:shortcuts`,
      pluginId: BOT_ENTRY_PLUGIN_ID,
      key: "Ctrl+/",
      label: "查看键盘快捷键",
      allowInEditable: false,
      when: (sc) => isBotActive() && !sc.inTerminal,
      run: () => {
        openBotModal("shortcuts");
      },
    });
  },
};
