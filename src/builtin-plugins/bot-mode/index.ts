/**
 * Vite companion for the `bot-entry` feature plugin (`src/builtin-plugins/bot-mode/index.ts`).
 *
 * Registers `bot.rail` and `bot.stage` component factories plus Bot-scoped
 * shortcuts (`Ctrl+K` global search, `Ctrl+J` side-chat drawer toggle, and
 * `navigationService.onBotOpenSettings` interception) while adhering 100% to ADR 0023
 * external-plugin import parity.
 */
import type { Context, Plugin } from "@deepseek-ai/cordis";
import { lazy } from "react";
import { botUiStore, openBotModal, patchBotUi } from "./botStore";

export const BOT_ENTRY_PLUGIN_ID = "bot-entry";

// The Bot views and their renderer libraries load when Bot mode is first shown.
const BotLeftRail = lazy(() => import("./BotLeftRail").then((m) => ({ default: m.BotLeftRail })));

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
      id: `${BOT_ENTRY_PLUGIN_ID}:toggle-side-drawer`,
      pluginId: BOT_ENTRY_PLUGIN_ID,
      key: "Ctrl+J",
      label: "切换旁聊抽屉",
      allowInEditable: true,
      when: (sc) => isBotActive() && !sc.inTerminal,
      run: () => {
        const cur = botUiStore.get();
        patchBotUi({ activeView: "chat", chatDrawerOpen: !cur.chatDrawerOpen });
      },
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
