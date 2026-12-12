import { Context } from "@deepseek-ai/cordis";
import type { BotRpcClient } from "@qianji/client";
import { ClientSlotsService, SlotRegistry, SlotRoot } from "@qianji/client-slots";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { botModePlugin } from "../src/builtin-plugins/bot-mode";
import { guardedBotRpc, withdrawBotFeature } from "../src/builtin-plugins/bot-mode/botFeatureRpc";
import { featuresOf } from "../src/builtin-plugins/bot-mode/botFeatures";
import {
  botDataStore, botUiStore, FALLBACK_BOT_SNAPSHOT, INITIAL_BOT_UI_STATE, openBotModal, patchBotUi,
} from "../src/builtin-plugins/bot-mode/botStore";
import { coreShellPlugin } from "../src/builtin-plugins/core-shell";
import { registerFrontendServices } from "../src/kernel/services";
import { BOT_VIEW_KEYS, loadLazyViews } from "./helpers/lazyViews";

const snapshot = () => ({
  ...FALLBACK_BOT_SNAPSHOT, features: featuresOf(FALLBACK_BOT_SNAPSHOT), soulContent: "MY_SOUL", learnedPreferences: ["MY_PREF"],
});
afterEach(() => {
  botDataStore.set(FALLBACK_BOT_SNAPSHOT);
  botUiStore.set(INITIAL_BOT_UI_STATE);
});

it("retires the editor and cached preferences independently of the identity document", async () => {
  const root = new Context();
  const registry = new SlotRegistry();
  await root.plugin(ClientSlotsService, registry);
  await registerFrontendServices(root, { shortcutTarget: null });
  const shell = await root.plugin(coreShellPlugin);
  const bot = await root.plugin(botModePlugin);
  try {
    await loadLazyViews(registry, BOT_VIEW_KEYS);
    root.navigationService.setShellMode("bot");
    const render = () => renderToStaticMarkup(<SlotRoot registry={registry} ctx={root} />);
    const owners = () => registry.getEntries("bot.feature.views").map(item => item.pluginId);
    botDataStore.set(snapshot());
    patchBotUi({ memoryContent: "MY_MEMORY" });
    openBotModal("memory");
    expect(render()).toContain("MY_MEMORY");
    withdrawBotFeature("memory");
    expect(owners()).not.toContain("memory");
    expect(owners()).toContain("bot-soul");
    expect(botUiStore.get()).toMatchObject({ modal: null, memoryContent: "" });
    expect(botDataStore.get().learnedPreferences).toEqual([]);
    openBotModal("soul");
    expect(render()).toContain("MY_SOUL");
    withdrawBotFeature("soul");
    expect(owners()).not.toContain("bot-soul");
    expect(botUiStore.get().modal).toBeNull();
    expect(botDataStore.get().soulContent).toBe("");
    botDataStore.set(snapshot());
    expect(owners().filter(id => id === "memory")).toHaveLength(1);
    openBotModal("soul");
    expect(render()).toContain("MY_SOUL");
  } finally {
    await bot.dispose();
    await shell.dispose();
  }
}, 15000);

it("rejects a memory response from a previous activation and never sends edits through a disabled plugin", async () => {
  botDataStore.set(snapshot());
  let done: (value: object) => void = () => {};
  const call = vi.fn(() => new Promise<object>(resolve => { done = resolve; }));
  const client = guardedBotRpc({ call } as unknown as BotRpcClient);
  const read = client.call("bot.memory.get", {});
  withdrawBotFeature("memory");
  await expect(client.call("bot.memory.save", { content: "discard" })).rejects.toThrow("停用");
  botDataStore.set(snapshot());
  done({ content: "old" });
  await expect(read).rejects.toThrow("已变化");
  expect(call).toHaveBeenCalledTimes(1);
});
