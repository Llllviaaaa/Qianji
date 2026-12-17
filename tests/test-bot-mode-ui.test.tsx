/**
 * Frontend microkernel integration tests for Qianji Bot Mode (`bot-entry` + `core-shell`):
 * 1. Dual-mounted `Agent ⇄ Bot` shell attributes, the sidebar's `bot.rail` section, & `bot.stage`.
 * 2. Clean 1:1 Muse state across `聊天` / `会话侧栏` / `动态` / `点子` / `目标` / `资源库` / `创建空间`.
 * 3. Companion tabs (`动态` / `批准` / `身份` / `邮箱`), 9-tab Settings, and Virtual Server console.
 * 4. Bidirectional `Bot ⇄ Agent` task handoff (`#handoff-ribbon` + `bot-handoff-return` chip).
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { Context } from "@deepseek-ai/cordis";
import { PRIMARY_BOT_ID, type PluginInfo } from "@qianji/protocol";
import botEntryClient from "../plugins/bot-entry/client";
import { createBuiltinCorePluginCoordinator, createSafeModeController } from "../src/kernel/runtime";
import { DEFAULT_BUILTIN_CLIENT_PLUGINS } from "../src/kernel/runtime/registerDefaultBuiltinPlugins";
import { ClientSlotsService, SlotRegistry, SlotRoot } from "@qianji/client-slots";
import { BOT_VIEW_KEYS, loadLazyViews } from "./helpers/lazyViews";
import { BOT_ENTRY_PLUGIN_ID, botModePlugin } from "../src/builtin-plugins/bot-mode";
import {
  botDataStore,
  botUiStore,
  closeActiveBotModal,
  FALLBACK_BOT_SNAPSHOT,
  INITIAL_BOT_UI_STATE,
  openBotConnector,
  openBotLiveView,
  openBotModal,
  openHostSettingsFromBot,
  patchBotUi,
} from "../src/builtin-plugins/bot-mode/botStore";
import { toggleAllBotFolds } from "../src/builtin-plugins/bot-mode/botRoster";
import { triggerCharacterPoke } from "../src/builtin-plugins/bot-mode/botCharacterState";
import { BotChatMessageStream } from "../src/builtin-plugins/bot-mode/BotChatMessageStream";
import { filterVisibleBotMessages, stripBotThinking } from "../src/builtin-plugins/bot-mode/BotChatThreadWidgets";
import { CORE_SHELL_PLUGIN_ID, coreShellPlugin } from "../src/builtin-plugins/core-shell";
import { coreSettingsPlugin } from "../src/builtin-plugins/core-settings";
import { coreSidebarPlugin } from "../src/builtin-plugins/core-sidebar";
import { registerFrontendServices } from "../src/kernel/services";

async function createBotShellHarness(options?: { enableBotPlugin?: boolean }) {
  const root = new Context();
  const registry = new SlotRegistry();
  await root.plugin(ClientSlotsService, registry);
  await registerFrontendServices(root, { shortcutTarget: null });
  const shellFiber = await root.plugin(coreShellPlugin);
  const settingsFiber = await root.plugin(coreSettingsPlugin);
  const sidebarFiber = await root.plugin(coreSidebarPlugin);

  let botFiber: Awaited<ReturnType<typeof root.plugin>> | null = null;
  if (options?.enableBotPlugin !== false) {
    botFiber = await root.plugin(botModePlugin);
    await loadLazyViews(registry, BOT_VIEW_KEYS);
  }

  const renderHtml = () =>
    renderToStaticMarkup(createElement(SlotRoot, { registry, ctx: root }));

  return {
    root,
    registry,
    renderHtml,
    disableBot: async () => {
      if (botFiber) {
        await botFiber.dispose();
        botFiber = null;
      }
    },
    dispose: async () => {
      if (botFiber) await botFiber.dispose();
      await sidebarFiber.dispose();
      await settingsFiber.dispose();
      await shellFiber.dispose();
    },
  };
}

describe("Bot Mode Frontend Microkernel & 1:1 Muse Integration", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    botUiStore.set(INITIAL_BOT_UI_STATE);
    botDataStore.set(FALLBACK_BOT_SNAPSHOT);
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("follows the Agent bot-entry switch, falls back to chat and honors healthy client overrides", async () => {
    const harness = await createBotShellHarness({ enableBotPlugin: false });
    cleanups.push(harness.dispose);
    const { root, registry, renderHtml } = harness;
    const builtin: PluginInfo = {
      id: "bot-entry", name: "Bot 分身入口", version: "0.1.0", tier: "builtin", enabled: true, status: "active",
      canDisable: true, hasClient: true, hasHost: false, overridesBuiltin: false, removable: false, watch: false,
    };
    let entry = builtin;
    const descriptors = DEFAULT_BUILTIN_CLIENT_PLUGINS.filter((p) => p.id === "bot-entry" || p.id === "bot-mode");
    expect(descriptors.map((p) => p.id)).toEqual(["bot-entry"]);
    const coordinator = createBuiltinCorePluginCoordinator(root, {
      descriptors, safeMode: createSafeModeController({ windowLike: null, storage: null }),
      transport: { list: async () => [entry] },
    });
    cleanups.push(() => coordinator.dispose());
    await coordinator.sync();
    await loadLazyViews(registry, BOT_VIEW_KEYS);
    const slash = await root.plugin(botEntryClient);
    const findSlash = () => root.composerService.getSnapshot().slashInterceptors.find((item) => item.id === "bot-entry:open");
    expect(await findSlash()?.onSlashCommand("bot", "", {} as never)).toBe(true);
    expect(renderHtml()).toContain('data-shell-mode="bot"');

    entry = { ...builtin, enabled: false, status: "disabled" };
    await slash.dispose();
    await coordinator.sync();
    expect(findSlash()).toBeUndefined();
    expect(renderHtml()).toContain('data-shell-mode="agent"');
    expect(renderHtml()).not.toContain('data-testid="bot-left-rail"');
    root.navigationService.beginBotHandoff({ id: "keep", title: "交接", kindLabel: "任务", summary: "待回传", targetCwd: "" });
    expect(renderHtml()).not.toContain('data-testid="bot-handoff-return"');

    entry = builtin;
    await coordinator.sync();
    expect(registry.getFactoryCandidates("bot.stage")).toHaveLength(1);
    expect(renderHtml()).toContain('data-testid="bot-handoff-return"');
    expect(renderHtml()).toContain('data-testid="bot-left-rail"');

    entry = { ...builtin, tier: "user", overridesBuiltin: true };
    await coordinator.sync();
    expect(coordinator.isMounted("bot-entry")).toBe(false);
    expect(registry.getFactoryCandidates("bot.stage")).toHaveLength(0);
    entry = { ...entry, error: "failed to load", status: "errored" };
    await coordinator.sync();
    expect(coordinator.isMounted("bot-entry")).toBe(true);
    expect(registry.getFactoryCandidates("bot.stage")).toHaveLength(1);
  });

  it("follows the active native connectors even when a directory refresh lags a plugin toggle", async () => {
    const harness = await createBotShellHarness();
    cleanups.push(harness.dispose);
    harness.root.navigationService.setShellMode("bot", { persist: false });
    patchBotUi({ pluginConnectors: [{
      pluginId: "bot-google-workspace", pluginName: "Google Workspace", pluginEnabled: true, pluginBotEnabled: true,
      nativeOAuth: "google", tools: [], connector: { id: "gmail", category: "office", name: "Gmail", tagline: "查看邮件" },
    }] });
    const both = {
      ...FALLBACK_BOT_SNAPSHOT,
      connectors: [...FALLBACK_BOT_SNAPSHOT.connectors,
        { id: "google_drive", name: "Drive", description: "Drive", enabled: false }],
    };
    botDataStore.set(both);
    openBotConnector("gmail");
    expect(harness.renderHtml()).toContain('data-testid="connector-detail-gmail"');
    botDataStore.set(FALLBACK_BOT_SNAPSHOT);
    expect(harness.renderHtml()).not.toContain("connector-detail-gmail");
    openBotConnector("github");
    expect(harness.renderHtml()).toContain('data-testid="edit-github-oauth-creds-btn"');
    botDataStore.set({ ...FALLBACK_BOT_SNAPSHOT, connectors: [] });
    expect(harness.renderHtml()).not.toContain("connector-detail-github");
    openBotModal("settings", "channels");
    expect(harness.renderHtml()).not.toContain("GitHub 仓库动态");
    openBotModal("settings", "vault");
    expect(harness.renderHtml()).not.toContain("github-oauth-config-card");
    botDataStore.set(both);
    expect(harness.renderHtml()).toContain("github-oauth-config-card");
    openBotModal("settings", "connectors");
    expect(harness.renderHtml()).toContain("Gmail");
  });

  it("mounts Agent mode by default with the Bot section and clean 1:1 Muse Bot stage", async () => {
    const harness = await createBotShellHarness();
    cleanups.push(harness.dispose);

    expect(harness.registry.getFactoryCandidates("bot.rail")[0]?.pluginId).toBe(BOT_ENTRY_PLUGIN_ID);
    expect(harness.registry.getFactoryCandidates("bot.stage")[0]?.pluginId).toBe(BOT_ENTRY_PLUGIN_ID);
    expect(harness.registry.getEntries("root")[0]?.pluginId).toBe(CORE_SHELL_PLUGIN_ID);

    const agentHtml = harness.renderHtml();
    expect(agentHtml).toContain('data-shell-mode="agent"');
    expect(agentHtml).toContain('data-bot-available="true"');
    expect(agentHtml).toContain('data-testid="bot-left-rail"');
    expect(agentHtml).toContain('data-testid="bot-stage"');

    harness.root.navigationService.toggleShellMode();
    expect(harness.root.navigationService.getSnapshot().shellMode).toBe("bot");

    const botHtml = harness.renderHtml();
    expect(botHtml).toContain('data-shell-mode="bot"');
    expect(botHtml).toContain('data-testid="bot-character-stage"');
    expect(botHtml).not.toContain('data-testid="bot-mini-screen"');
    expect(botHtml).not.toContain('data-testid="bot-computer-preview"');
    expect(botHtml).not.toContain('data-testid="bot-awareness-grid"');
    expect(botHtml).not.toContain('data-testid="bot-interact-bar"');
    expect(botHtml).not.toContain('data-testid="bot-emote-strip"');
    expect(botHtml).toContain('data-testid="bot-vserver-pill"');
    expect(botHtml).toContain('data-testid="bot-tree"');
    expect(botHtml).toContain('data-expression="calm"');
    expect(botHtml).toContain('data-action="idle"');
    expect(botHtml).toContain("已连接");
    expect(botHtml).not.toContain("PR #142");
    expect(botHtml).not.toContain("Qianji-Engine");
    expect(botHtml).not.toContain("Updated main companion conversation");

    // The Bot's row, then its main chat beneath it; folding the Bot hides the chats and keeps the row
    expect(botHtml).toContain("主聊天");
    expect(botHtml).toContain('data-testid="bot-sessions"');
    expect(botHtml).toContain('的会话"');
    expect(botHtml).not.toContain("频道");
    toggleAllBotFolds([PRIMARY_BOT_ID]);
    const foldedHtml = harness.renderHtml();
    expect(foldedHtml).toContain('data-bot-nav="chat"');
    expect(foldedHtml).toContain('data-testid="bot-tree"');
    expect(foldedHtml).not.toContain('data-testid="bot-sessions"');
    expect(foldedHtml).toContain('aria-label="展开 ');
    toggleAllBotFolds([PRIMARY_BOT_ID]);
    expect(harness.renderHtml()).toContain('data-testid="bot-sessions"');

    // Composer draft typing engages curious listening state & @App chip renders cleanly
    patchBotUi({ composerDraft: "帮我看看今天邮件", composerApps: ["github"] });
    const typingHtml = harness.renderHtml();
    expect(typingHtml).toContain('data-expression="curious"');
    expect(typingHtml).toContain('data-action="nod"');
    expect(typingHtml).toContain('data-testid="composer-plus-btn"');
    expect(typingHtml).toContain('data-testid="composer-app-chip-github"');
    expect(typingHtml).toContain("@GitHub");

    // Poke & combo pet trigger interactive wave + celebrate
    triggerCharacterPoke(0);
    expect(harness.renderHtml()).toContain('data-action="wave"');
    triggerCharacterPoke(1);
    triggerCharacterPoke(2);
    expect(harness.renderHtml()).toContain('data-action="celebrate"');

    // Strip <think>, <thinking>, <thought>, orphan prefill closing tags, and partial streaming tags at EOF
    expect(stripBotThinking("<think>先想一下</think>\n今晚没有安排。")).toBe("今晚没有安排。");
    expect(stripBotThinking("<thinking>The bash tool is running in PowerShell...</thinking>\n查好了，一切正常。")).toBe("查好了，一切正常。");
    expect(stripBotThinking("<THINKING>\n大写多行思考\n</THINKING>\n最终结论。")).toBe("最终结论。");
    expect(stripBotThinking("<thought>推理步骤</thought>简短答复")).toBe("简短答复");
    expect(stripBotThinking("<think>正在推演中")).toBe("");
    expect(stripBotThinking("<thinking>The bash tool is running in PowerShell without close")).toBe("");
    expect(stripBotThinking("先说结论前缀。<thinking>中间夹杂内部独白</thinking>再补一句。")).toBe("先说结论前缀。再补一句。");
    expect(stripBotThinking("Prefill orphan reasoning before close</thinking>\n真正的对外回复。")).toBe("真正的对外回复。");
    expect(stripBotThinking("<thinking>内部思考</thinking>带杂散闭合标签</thinking>正文</think>")).toBe("带杂散闭合标签正文");
    expect(stripBotThinking("<thinking>未闭合思考里出现 </think> 也不能泄漏后续内容")).toBe("");
    expect(stripBotThinking("<thinkin")).toBe("");
    expect(stripBotThinking("流式正文末尾半截标签</thinki")).toBe("流式正文末尾半截标签");
    expect(stripBotThinking("1 < 2 且 a < b")).toBe("1 < 2 且 a < b");

    const filteredIdle = filterVisibleBotMessages(
      [
        { role: "user", content: "你好" },
        { role: "assistant", content: "" },
        { role: "assistant", content: "<thinking>内部判断</thinking>" },
        { role: "assistant", content: "在的，今晚日程空着。" },
      ],
      false,
    );
    expect(filteredIdle).toHaveLength(2);
    expect(filteredIdle[1]?.content).toBe("在的，今晚日程空着。");

    const filteredStreaming = filterVisibleBotMessages(
      [
        { role: "user", content: "你好" },
        { role: "assistant", content: "" },
      ],
      true,
    );
    expect(filteredStreaming).toHaveLength(2);

    // Multi-step tool-loop collapsing in Bot chat (streaming vs settled + aborted fallback)
    const renderStreamMarkup = (
      rawMessages: ReadonlyArray<{ id: string; role: string; content: string; model?: string; toolCalls?: readonly unknown[] }>,
      streaming: boolean,
    ) => {
      const visible = filterVisibleBotMessages(rawMessages, streaming);
      const lastVis = visible[visible.length - 1];
      const showTrailingThinking = streaming && (lastVis === undefined || lastVis.role === "user");
      return renderToStaticMarkup(
        createElement(BotChatMessageStream, {
          isMain: true,
          topTitle: "聊天",
          isHydratingHistory: false,
          isEmptyChat: visible.length === 0 && !streaming,
          isStreaming: streaming,
          showTrailingThinking,
          visibleMessages: visible,
          embeddedTasks: [],
          runtimeError: null,
          reactedIds: {},
          moreMsgId: null,
          onToggleReaction: () => undefined,
          onQuote: () => undefined,
          onToggleMore: () => undefined,
          onCloseMore: () => undefined,
          onCopy: () => undefined,
          onBranchSideChat: () => undefined,
          onOpenInWorkbench: () => undefined,
          onSelectQuickOption: () => undefined,
          onTriggerHandoff: () => undefined,
          onOpenModels: () => undefined,
        }),
      );
    };

    // Before first assistant sub-message arrives while streaming -> exactly 1 typing indicator
    const userOnlyStreamHtml = renderStreamMarkup([{ id: "u1", role: "user", content: "检查工作区状态" }], true);
    expect(userOnlyStreamHtml.split('data-testid="bot-live-thinking"').length - 1).toBe(1);

    // During multi-step tool execution + <thinking> -> pre-tool narration & <thinking> suppressed, exactly 1 typing indicator
    const midToolMessages = [
      { id: "u1", role: "user", content: "检查工作区状态" },
      {
        id: "a1",
        role: "assistant",
        content: "我先调用 PowerShell 检查一下目录…",
        toolCalls: [{ id: "tc-1", name: "bash" }],
      },
      {
        id: "a2",
        role: "assistant",
        content: "<thinking>The bash tool is running in PowerShell...</thinking>\n再检查一下进程…",
        toolCalls: [{ id: "tc-2", name: "bash" }],
      },
      {
        id: "a3",
        role: "assistant",
        content: "<thinking>正在汇总最终答复",
      },
    ];
    const midToolStreamHtml = renderStreamMarkup(midToolMessages, true);
    expect(midToolStreamHtml.split('data-testid="bot-live-thinking"').length - 1).toBe(1);
    expect(midToolStreamHtml.split('class="qj-sanctuary-bubble-bot"').length - 1).toBe(0);
    expect(midToolStreamHtml).not.toContain("我先调用 PowerShell");
    expect(midToolStreamHtml).not.toContain("The bash tool is running");
    expect(midToolStreamHtml).not.toContain("再检查一下进程");

    // Once final post-tool prose arrives & settles -> 1 clean final bubble, 0 typing indicators, 0 intermediate leaks
    const settledToolMessages = [
      ...midToolMessages.slice(0, 3),
      {
        id: "a3",
        role: "assistant",
        model: "grok-4.7",
        content: "<thinking>汇总完毕</thinking>\n工作区目录与后台进程均正常。",
      },
    ];
    const settledToolHtml = renderStreamMarkup(settledToolMessages, false);
    expect(settledToolHtml.split('data-testid="bot-live-thinking"').length - 1).toBe(0);
    expect(settledToolHtml.split('class="qj-sanctuary-bubble-bot"').length - 1).toBe(1);
    expect(settledToolHtml).toContain("工作区目录与后台进程均正常。");
    expect(settledToolHtml).toContain("grok-4.7");
    expect(settledToolHtml).not.toContain("我先调用 PowerShell");
    expect(settledToolHtml).not.toContain("The bash tool is running");
    expect(settledToolHtml).not.toContain("汇总完毕");

    // Settled turn aborted/max-turns after tool narration with no post-tool message preserves latest non-empty prose
    const abortedAfterTool = filterVisibleBotMessages(
      [
        { id: "u1", role: "user", content: "执行两步任务" },
        {
          id: "a1",
          role: "assistant",
          content: "<thinking>第一步</thinking>\n已完成第一步备份，后续执行已中止。",
          toolCalls: [{ id: "tc-1", name: "bash" }],
        },
      ],
      false,
    );
    expect(abortedAfterTool).toHaveLength(2);
    expect(abortedAfterTool[1]?.content).toBe("已完成第一步备份，后续执行已中止。");

    // Subsequent proactive/handoff assistant messages without an intervening user message keep both settled bubbles
    const withHandoffReturn = filterVisibleBotMessages(
      [
        { id: "u1", role: "user", content: "在顶部发消息也必须立即滚到底部看到最新消息" },
        { id: "a1", role: "assistant", content: "收到，已自动定位到最新消息底部。" },
        { id: "a2", role: "assistant", content: "Agent 工作台已完成接力回传：空间巡检完成" },
      ],
      false,
    );
    expect(withHandoffReturn.map((m) => m.content)).toEqual([
      "在顶部发消息也必须立即滚到底部看到最新消息",
      "收到，已自动定位到最新消息底部。",
      "Agent 工作台已完成接力回传：空间巡检完成",
    ]);
  });

  it("renders all 1:1 Muse views, Companion tabs, and 9-tab Settings / Virtual Server console", async () => {
    const harness = await createBotShellHarness();
    cleanups.push(harness.dispose);
    harness.root.navigationService.setShellMode("bot", { persist: false });

    expect(harness.renderHtml()).not.toContain("qj-bot-side-popover");

    patchBotUi({ activeView: "feed" });
    expect(harness.renderHtml()).toContain("还没有主动动态简报");

    patchBotUi({ activeView: "ideas" });
    expect(harness.renderHtml()).toContain("点子");

    patchBotUi({ activeView: "goals" });
    expect(harness.renderHtml()).toContain("创建目标");
    expect(harness.renderHtml()).toContain("追踪");

    patchBotUi({ activeView: "library", libSection: "sysfiles" });
    expect(harness.renderHtml()).toContain("系统文件");
    expect(harness.renderHtml()).toContain("SOUL.md");
    expect(harness.renderHtml()).toContain("MEMORY.md");

    patchBotUi({ activeView: "spaces" });
    expect(harness.renderHtml()).toContain("我想创建一个空间，关于 ");

    // Companion tabs on chat view: Approvals, Identity, Inbox
    patchBotUi({ activeView: "chat", rightTab: "approvals" });
    expect(harness.renderHtml()).toContain("暂无批准记录");

    patchBotUi({ rightTab: "identity" });
    expect(harness.renderHtml()).toContain("SOUL");
    expect(harness.renderHtml()).toContain("记忆");

    patchBotUi({ rightTab: "inbox" });
    expect(harness.renderHtml()).toContain("为千机提供邮箱");
    expect(harness.renderHtml()).toContain("创建邮箱");

    // 9-tab Settings: General Workspace, Virtual Server Storage, & Muse/GrokBot Connectors Directory
    openBotModal("settings", "general");
    const generalHtml = harness.renderHtml();
    expect(generalHtml).toContain("分身主工作区目录 (/workspace)");

    openBotModal("settings", "server");
    const localServerHtml = harness.renderHtml();
    expect(harness.root.navigationService.getSnapshot()).toMatchObject({ settingsOpen: true, settingsPage: "plugin:bot:server" });
    expect(localServerHtml).toContain('data-bot-settings-current="server"');
    expect(localServerHtml).toContain("分身");
    expect(localServerHtml).toContain("运行环境");
    expect(localServerHtml).toContain("Bot 的运行环境");
    expect(localServerHtml).toContain('data-testid="vserver-manage-btn"');
    expect(localServerHtml).toContain("这台电脑");
    expect(localServerHtml).toContain("沙箱模式");
    expect(localServerHtml).toContain("无沙箱模式");
    expect(localServerHtml).not.toContain("一键重置环境");
    expect(localServerHtml).not.toContain("本地工作区与缓存存储位置（释放 C 盘空间）");
    expect(localServerHtml).not.toContain("WSL2");
    expect(localServerHtml).toContain("虚拟形象");

    botDataStore.set((prev) => ({
      ...prev,
      virtualServer: { ...prev.virtualServer, mode: "remote" },
    }));
    const remoteServerHtml = harness.renderHtml();
    expect(remoteServerHtml).toContain("执行节点地址");
    expect(remoteServerHtml).toContain("测试连接");
    expect(remoteServerHtml).toContain("保存并启用节点");

    openBotModal("settings", "connectors");
    const connectorsHtml = harness.renderHtml();
    expect(connectorsHtml).toContain('data-testid="bot-connectors-directory"');
    expect(connectorsHtml).toContain("研发与设计");
    expect(connectorsHtml).toContain("GitHub");
    expect(connectorsHtml).not.toContain("Gmail");
    expect(connectorsHtml).not.toContain("Google 云端硬盘");
    expect(connectorsHtml).not.toContain("Notion");
    expect(connectorsHtml).not.toContain("Linear");
    expect(connectorsHtml).not.toContain("Figma");
    expect(connectorsHtml).not.toContain("Excalidraw");
    expect(connectorsHtml).toContain("管理插件");
    expect(connectorsHtml).toContain("添加自定义 MCP");

    openBotModal("settings", "plugins");
    const botPluginsHtml = harness.renderHtml();
    expect(botPluginsHtml).toContain('data-testid="bot-plugins-settings-pane"');
    expect(botPluginsHtml).toContain("插件与双端共享");

    // Unconnected view has 1-click 连接 CTA and zero inline credential input boxes
    openBotConnector("github");
    const githubUnconnHtml = harness.renderHtml();
    expect(githubUnconnHtml).toContain('data-testid="connector-detail-github"');
    expect(githubUnconnHtml).toContain('data-testid="connect-app-btn"');
    expect(githubUnconnHtml).toContain('data-testid="edit-github-oauth-creds-btn"');
    expect(githubUnconnHtml).toContain("关于此连接器");
    expect(githubUnconnHtml).toContain("试试这样问");
    const githubStart = githubUnconnHtml.indexOf('data-testid="connector-detail-github"');
    const githubEnd = githubUnconnHtml.indexOf("</section>", githubStart);
    expect(githubUnconnHtml.slice(githubStart, githubEnd)).not.toContain("<input");

    // Connected view renders Muse + ChatGPT 4-tier Default Policy & granular per-action permissions
    botDataStore.set((prev) => ({
      ...prev,
      connectorConfigs: {
        ...prev.connectorConfigs,
        appPolicies: {
          github: { connected: true, authKind: "oauth", accountLabel: "@qianji-dev", policy: "low-risk-auto" },
        },
      },
    }));
    openBotConnector("github");
    const githubConnHtml = harness.renderHtml();
    expect(githubConnHtml).toContain('data-testid="connector-detail-github"');
    expect(githubConnHtml).toContain("已连接的账户");
    expect(githubConnHtml).toContain("@qianji-dev");
    expect(githubConnHtml).toContain("GitHub 官方 OAuth");
    expect(githubConnHtml).toContain("默认权限");
    expect(githubConnHtml).toContain("始终询问");
    expect(githubConnHtml).toContain("允许使用低风险工具（默认）");
    expect(githubConnHtml).toContain("细分操作权限");
    expect(githubConnHtml).toContain("读取权限");
    expect(githubConnHtml).toContain("写入和删除权限");
    expect(githubConnHtml).toContain("断开连接");

    openBotConnector("custom-mcp");
    const customMcpHtml = harness.renderHtml();
    expect(customMcpHtml).toContain('data-testid="bot-custom-mcp-sheet"');
    expect(customMcpHtml).toContain("添加自定义 MCP 服务器");
    expect(customMcpHtml).toContain("OAuth 2.1 自动网页授权");

    // The Bot's pages sit in the app's Settings under 分身, with one sidebar and no window of their own.
    const pageSettingsHtml = harness.renderHtml();
    expect(pageSettingsHtml).toContain('data-settings-nav-group="分身"');
    expect(pageSettingsHtml).toContain("返回应用");
    expect(pageSettingsHtml).not.toContain("qj-bset-shell");

    // Origin-aware breadcrumbs & reversible sub-modals
    openBotConnector("github", "channels");
    const githubFromChannelsHtml = harness.renderHtml();
    expect(githubFromChannelsHtml).toContain("返回消息渠道");

    openBotModal("settings", "server");
    openBotLiveView(undefined, { returnToCurrent: true });
    // The live view is a Bot modal, so Settings steps aside for it and comes back when it closes.
    expect(harness.root.navigationService.getSnapshot().settingsOpen).toBe(false);
    expect(botUiStore.get().modal).toBe("live-view");
    expect(botUiStore.get().returnModal).toBe("settings");
    closeActiveBotModal();
    expect(botUiStore.get().modal).toBeNull();
    expect(botUiStore.get().settingsTab).toBe("server");
    expect(harness.root.navigationService.getSnapshot()).toMatchObject({ settingsOpen: true, settingsPage: "plugin:bot:server" });

    // The Agent's pages are one click from the Bot's: this is a move within Settings, not a hand-off.
    openHostSettingsFromBot(harness.root.navigationService, "providers");
    expect(harness.root.navigationService.getSnapshot().shellMode).toBe("bot");
    expect(harness.root.navigationService.getSnapshot()).toMatchObject({ settingsOpen: true, settingsPage: "providers" });
  });

  it("supports bidirectional Bot ⇄ Agent task handoff and falls back cleanly when bot-entry is disabled", async () => {
    const harness = await createBotShellHarness();
    cleanups.push(harness.dispose);
    harness.root.navigationService.setShellMode("bot", { persist: false });

    harness.root.navigationService.beginBotHandoff({
      id: "space-arch-review",
      title: "核心架构演进看板",
      kindLabel: "常驻空间",
      summary: "从 Bot 空间移交至 Agent 工作台深度推进",
      targetCwd: "",
    });
    expect(harness.root.navigationService.getSnapshot().shellMode).toBe("agent");

    const handoffAgentHtml = harness.renderHtml();
    expect(handoffAgentHtml).toContain('data-shell-mode="agent"');
    expect(handoffAgentHtml).toContain('id="handoff-ribbon"');
    expect(handoffAgentHtml).toContain('data-testid="bot-handoff-return"');
    expect(handoffAgentHtml).toContain("← 完成并回传 Bot");

    harness.root.navigationService.finishBotHandoff("已将完成摘要回传千机 Bot");
    expect(harness.root.navigationService.getSnapshot().shellMode).toBe("bot");
    expect(harness.root.navigationService.getSnapshot().activeBotHandoff).toBeNull();

    await harness.disableBot();
    const disabledHtml = harness.renderHtml();
    expect(disabledHtml).toContain('data-shell-mode="agent"');
    expect(disabledHtml).not.toContain('data-testid="bot-left-rail"');
    expect(disabledHtml).not.toContain('data-testid="bot-stage"');
  });
});
