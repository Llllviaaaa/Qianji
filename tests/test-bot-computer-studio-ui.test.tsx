/**
 * Frontend UI integration tests for Bot Computer (Remote Desktop + Local Sandboxed/Unsandboxed)
 * (`tests/test-bot-computer-studio-ui.test.tsx`):
 * 1. Local Computer mode hides `<BotLiveScreenCard>` and `bot-header-computer-btn`.
 * 2. Remote Desktop mode renders `<BotLiveScreenCard>`, `bot-header-computer-btn`, and
 *    the live-view `<BotComputerStudioPane>` transitioning standby -> live VNC -> takeover.
 * 3. Two-part Computer Settings (`VirtualServerConsole`): Execution Environment (`本地电脑` / `远程桌面`)
 *    + This Computer (`沙箱模式` / `无沙箱模式`, `询问（推荐）` / `始终允许`, remote isolation switch).
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Context } from "@deepseek-ai/cordis";
import { ClientSlotsService, SlotRegistry, SlotRoot } from "@qianji/client-slots";
import type { BotComputerSnapshot } from "@qianji/protocol";
import { BOT_VIEW_KEYS, loadLazyViews } from "./helpers/lazyViews";
import { botModePlugin } from "../src/builtin-plugins/bot-mode";
import { featuresOf } from "../src/builtin-plugins/bot-mode/botFeatures";
import { withdrawBotFeature } from "../src/builtin-plugins/bot-mode/botFeatureRpc";
import { returnFromUnavailableView } from "../src/builtin-plugins/bot-mode/botFeatureViews";
import {
  botDataStore,
  botUiStore,
  FALLBACK_BOT_SNAPSHOT,
  INITIAL_BOT_UI_STATE,
  closeActiveBotModal,
  openBotLiveView,
  openBotModal,
  patchBotUi,
} from "../src/builtin-plugins/bot-mode/botStore";
import {
  applyComputerEventNotification,
  applyComputerStudioSnapshot,
  computerStudioSnapshotStore,
  computerStudioUiStore,
  FALLBACK_COMPUTER_STUDIO_SNAPSHOT,
  patchComputerStudioUi,
  resetComputerStudioStores,
  useComputerStudio,
} from "../src/builtin-plugins/bot-mode/computer-studio";
import { desktopConnectionKey, setDesktopInput } from "../src/builtin-plugins/bot-mode/computer-studio/vncConnection";
import { coreShellPlugin } from "../src/builtin-plugins/core-shell";
import { coreSettingsPlugin } from "../src/builtin-plugins/core-settings";
import { registerFrontendServices } from "../src/kernel/services";

const SAMPLE_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function createStudioHarness(
  rpcResponder?: (method: string, params?: Record<string, unknown>) => unknown,
) {
  const root = new Context();
  const registry = new SlotRegistry();
  await root.plugin(ClientSlotsService, registry);
  await registerFrontendServices(root, { shortcutTarget: null });

  const rpcCalls: Array<{ method: string; params: Record<string, unknown> | undefined }> = [];
  vi.spyOn(root.navigationService, "showToast").mockImplementation(() => undefined);
  vi.spyOn(root.rpcService, "call").mockImplementation(
    async <T,>(method: string, params?: Record<string, unknown>) => {
      rpcCalls.push({ method, params });
      if (rpcResponder) {
        const custom = rpcResponder(method, params);
        if (custom !== undefined) return custom as T;
      }
      return {} as T;
    },
  );

  const shellFiber = await root.plugin(coreShellPlugin);

  const settingsFiber = await root.plugin(coreSettingsPlugin);
  const botFiber = await root.plugin(botModePlugin);
  await loadLazyViews(registry, BOT_VIEW_KEYS);
  root.navigationService.setShellMode("bot", { persist: false });

  let latestStudio: ReturnType<typeof useComputerStudio> | null = null;
  function StudioProbe() {
    latestStudio = useComputerStudio(root);
    return null;
  }

  return {
    root,
    rpcCalls,
    getStudio: () => {
      renderToStaticMarkup(createElement(StudioProbe));
      if (latestStudio === null) throw new Error("Failed to capture useComputerStudio");
      return latestStudio;
    },
    renderHtml: () => renderToStaticMarkup(createElement(SlotRoot, { registry, ctx: root })),
    dispose: async () => {
      await botFiber.dispose();
      await settingsFiber.dispose();
      await shellFiber.dispose();
    },
  };
}

describe("Bot Remote Desktop & Local Sandbox Modes UI", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    botUiStore.set(INITIAL_BOT_UI_STATE);
    botDataStore.set(FALLBACK_BOT_SNAPSHOT);
    resetComputerStudioStores();
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn !== undefined) await fn();
    }
  });

  it("can leave a failed desktop or inbox view without touching chat drafts or execution settings", async () => {
    const harness = await createStudioHarness();
    cleanups.push(harness.dispose);
    const slotKey = "bot.feature.views";
    const registry = harness.root.slots.registry;
    const computer = computerStudioSnapshotStore.get();
    patchBotUi({ rightTab: "inbox", composerDraft: "保存草稿" });
    patchComputerStudioUi({ expandedDesktop: true });
    for (const [pluginId, route] of [["bot-inbox", "inbox"], ["bot-live-view", "desktop-viewer"]]) {
      registry.abdication.abdicate({ slotKey, pluginId, entryId: pluginId + ":view:" + route, error: new Error("broken") });
    }
    expect(harness.renderHtml().match(/返回主聊/g)).toHaveLength(2);
    returnFromUnavailableView();
    expect(harness.renderHtml()).not.toContain("分身插件暂不可用");
    expect(computerStudioUiStore.get().expandedDesktop).toBe(false);
    expect(botUiStore.get()).toMatchObject({ activeView: "chat", rightTab: "activity", composerDraft: "保存草稿" });
    expect(computerStudioSnapshotStore.get()).toBe(computer);
  });

  it("drops the live canvas, tickets, screenshots and handoff on unload without falling back to local execution", async () => {
    const harness = await createStudioHarness();
    cleanups.push(harness.dispose);
    const base = FALLBACK_COMPUTER_STUDIO_SNAPSHOT;
    const computer: BotComputerSnapshot = {
      ...base,
      executionNode: { ...base.executionNode, enabled: true, hasToken: true, url: "https://remote.test" },
      box: { ...base.box, source: "execution-node", state: "running", desktopReady: true, vncUrl: "wss://remote.test/temporary" },
      handoff: { status: "active", requestId: "old" },
      latestScreenshotBase64: SAMPLE_PNG_B64,
      localComputer: { ...base.localComputer, permission: "never" },
    };
    const remote = {
      ...FALLBACK_BOT_SNAPSHOT, features: featuresOf(FALLBACK_BOT_SNAPSHOT), computerStudio: computer,
      virtualServer: { ...FALLBACK_BOT_SNAPSHOT.virtualServer, mode: "remote" as const, computerStudio: computer, takeoverRequired: true },
    };
    botDataStore.set(remote);
    patchComputerStudioUi({ expandedDesktop: true });
    expect(harness.renderHtml()).toContain("computer-vnc-expanded-header");
    const studio = harness.getStudio();
    withdrawBotFeature("liveView");
    applyComputerEventNotification({ kind: "snapshot", snapshot: computer });
    applyComputerEventNotification({ kind: "handoff", handoff: computer.handoff });
    patchComputerStudioUi({ expandedDesktop: true });
    await studio.triggerHandoff({ action: "start" });
    expect(harness.rpcCalls.some(call => call.method === "bot.computer.handoff")).toBe(false);
    expect(computerStudioUiStore.get().expandedDesktop).toBe(false);
    expect(harness.renderHtml()).not.toMatch(/bot-live-screen-card|computer-vnc-canvas|bot-header-computer-btn|computer-vnc-expanded-header/);
    expect(botDataStore.get().virtualServer).toMatchObject({ mode: "remote", takeoverRequired: false });
    for (const snap of [computerStudioSnapshotStore.get(), botDataStore.get().computerStudio, botDataStore.get().virtualServer.computerStudio]) {
      expect(snap).toMatchObject({
        executionNode: computer.executionNode, localComputer: computer.localComputer,
        box: { source: "execution-node", state: "running", desktopReady: false, vncUrl: null },
        handoff: { status: "idle" },
      });
      expect(snap?.latestScreenshotBase64).toBeUndefined();
    }
    openBotModal("settings", "server");
    expect(harness.renderHtml()).toContain("local-computer-isolated-note");
    await studio.setLocalPermission("ask");
    expect(harness.rpcCalls).toContainEqual({ method: "bot.computer.localPermission.set", params: { permission: "ask" } });
    closeActiveBotModal();
    botDataStore.set(remote);
    expect(harness.renderHtml()).toContain("bot-live-screen-card");
    expect(computerStudioUiStore.get().expandedDesktop).toBe(false);
  });

  it("hides live screen card in local mode and renders remote desktop VNC + handoff when remote node is active", async () => {
    const harness = await createStudioHarness((method, params) => {
      if (method === "bot.computer.handoff") {
        return { handoff: { status: params?.action === "start" ? "active" : "idle" } };
      }
    });
    cleanups.push(harness.dispose);

    // Default local computer mode hides the VNC screen preview card and topbar remote-computer button
    const localInitialHtml = harness.renderHtml();
    expect(localInitialHtml).toContain('data-testid="bot-companion-panel"');
    expect(localInitialHtml).toContain('data-testid="bot-panel-settings-btn"');
    expect(localInitialHtml).toContain("本地电脑（沙箱） · 已连接");
    expect(localInitialHtml).not.toContain('data-testid="bot-live-screen-card"');
    expect(localInitialHtml).not.toContain('data-testid="bot-header-computer-btn"');
    expect(localInitialHtml).not.toContain('data-testid="bot-computer-studio-pane"');

    // Enabling remote desktop reveals right-sidebar live screen card and header monitor button
    botDataStore.set((prev) => ({
      ...prev,
      virtualServer: { ...prev.virtualServer, mode: "remote" },
    }));
    const remoteStandbyCardHtml = harness.renderHtml();
    expect(remoteStandbyCardHtml).toContain('data-testid="bot-live-screen-card"');
    expect(remoteStandbyCardHtml).toContain('data-testid="bot-header-computer-btn"');
    expect(remoteStandbyCardHtml).toContain("远程节点未连接");
    expect(remoteStandbyCardHtml).not.toContain('data-testid="live-card-setup-desktop-btn"');

    // Open the live view: a modal holding the single-surface standby view
    openBotLiveView();
    const standbyHtml = harness.renderHtml();
    expect(standbyHtml).toContain('data-testid="bot-computer-studio-pane"');
    expect(standbyHtml).toContain('data-testid="computer-desktop-standby"');
    expect(standbyHtml).toContain("配置远程桌面节点");
    expect(standbyHtml).not.toContain('data-testid="computer-setup-local-btn"');

    // Live running remote box renders BotVncCanvas in viewOnly="true" mode
    const runningSnap: BotComputerSnapshot = {
      ...FALLBACK_COMPUTER_STUDIO_SNAPSHOT,
      box: {
        source: "execution-node",
        state: "running",
        containerName: "Office Box",
        image: "remote-execution-node",
        desktopReady: true,
        services: { exec: true, windows: true, desktop: true },
        vncUrl: "ws://127.0.0.1:49999/vnc/desktop/websockify?ticket=tkt123",
      },
      executionNode: {
        enabled: true,
        name: "Office Box",
        url: "https://box.example.com:8443",
        privateNetwork: false,
        hasToken: true,
        revision: "rev-1",
        applied: true,
        activeName: "Office Box",
      },
      latestScreenshotBase64: SAMPLE_PNG_B64,
    };
    applyComputerStudioSnapshot(runningSnap);

    const liveHtml = harness.renderHtml();
    expect(liveHtml).toContain('data-testid="computer-vnc-canvas"');
    expect(liveHtml).toContain('data-view-only="true"');
    expect(liveHtml).toContain('data-testid="computer-takeover-btn"');
    expect(liveHtml).toContain('inert=""');
    patchComputerStudioUi({ expandedDesktop: true });
    const preview = harness.renderHtml();
    expect(preview).toContain('data-testid="computer-vnc-takeover-btn"');
    expect(preview).toContain('data-view-only="true"');
    expect(preview).not.toContain('data-view-only="false"');
    expect(preview).not.toContain("发送文本到桌面");
    patchComputerStudioUi({ expandedDesktop: false });

    // Bot requests handoff -> banner shown
    applyComputerEventNotification({
      kind: "handoff",
      handoff: { status: "requested", instruction: "请完成二次验证", targetUrlOrApp: "https://sso.example.com" },
    });
    const reqHtml = harness.renderHtml();
    expect(reqHtml).toContain('data-testid="computer-handoff-banner"');
    expect(reqHtml).toContain("请完成二次验证");

    // User accepts takeover -> interactive VNC (`data-view-only="false"`) & expanded fullscreen header
    const studio = harness.getStudio();
    patchComputerStudioUi({ expandedDesktop: true });
    const starting = studio.triggerHandoff({ action: "start" });
    expect(harness.renderHtml()).not.toContain('data-view-only="false"');
    await starting;
    const activeHtml = harness.renderHtml();
    expect(activeHtml).toContain('data-view-only="false"');
    expect(activeHtml).toContain('data-testid="computer-vnc-expanded-header"');
    expect(activeHtml).toContain("交还千机");
    expect(activeHtml).toContain("发送文本到桌面");

    // Release handoff collapses fullscreen and returns to viewOnly
    await studio.triggerHandoff({ action: "release" });
    expect(harness.rpcCalls).toContainEqual({ method: "bot.computer.handoff", params: { action: "release" } });
    closeActiveBotModal();
    expect(harness.renderHtml()).not.toContain('data-testid="bot-computer-studio-pane"');
  });

  it("keeps a live desktop across ticket changes and focuses only on an interactive click", () => {
    const old = "ws://localhost:4567/vnc?ticket=first";
    const fresh = "ws://localhost:4567/vnc?ticket=second";
    expect(desktopConnectionKey(old, "a")).toBe(desktopConnectionKey(fresh, "a"));
    expect(desktopConnectionKey(old, "a")).not.toBe(desktopConnectionKey(fresh, "b"));
    expect(desktopConnectionKey(old, "a")).not.toBe(desktopConnectionKey(old.replace("4567", "4568"), "a"));
    const client = { focusOnClick: true, viewOnly: false, focus: vi.fn() };
    for (const passive of [true, false, true]) {
      setDesktopInput(client, passive);
      expect(client).toMatchObject({ focusOnClick: !passive, viewOnly: passive });
      expect(client.focus).not.toHaveBeenCalled();
    }
  });

  it("renders Computer Settings with local sandboxed/unsandboxed switch, remote desktop node form, and remote isolation toggle", async () => {
    const harness = await createStudioHarness((method, params) => {
      if (method === "bot.computer.localPermission.set") {
        return {
          permission: params?.permission,
          snapshot: {
            ...FALLBACK_COMPUTER_STUDIO_SNAPSHOT,
            localComputer: {
              ...FALLBACK_COMPUTER_STUDIO_SNAPSHOT.localComputer,
              permission: params?.permission as "ask" | "always" | "never",
            },
          },
        };
      }
      if (method === "bot.computer.localSandbox.set") {
        return {
          sandboxMode: params?.sandboxMode,
          snapshot: {
            ...FALLBACK_COMPUTER_STUDIO_SNAPSHOT,
            localComputer: {
              ...FALLBACK_COMPUTER_STUDIO_SNAPSHOT.localComputer,
              sandboxMode: params?.sandboxMode as "sandboxed" | "unsandboxed",
            },
          },
        };
      }
      return undefined;
    });
    cleanups.push(harness.dispose);

    openBotModal("settings", "server");
    const localHtml = harness.renderHtml();
    expect(localHtml).toContain("运行环境");
    expect(localHtml).toContain("Bot 的运行环境");
    expect(localHtml).toContain("本地电脑 · 沙箱模式");
    expect(localHtml).toContain('data-testid="vserver-manage-btn"');
    expect(localHtml).not.toContain('data-testid="vserver-setup-local-btn"');
    expect(localHtml).not.toContain("一键配置虚拟桌面");
    expect(localHtml).toContain('data-testid="local-computer-settings"');
    expect(localHtml).toContain('data-testid="local-sandbox-mode-group"');
    expect(localHtml).toContain("沙箱模式");
    expect(localHtml).toContain("无沙箱模式");
    expect(localHtml).toContain('data-testid="local-permission-group"');
    expect(localHtml).toContain("询问（推荐）");
    expect(localHtml).toContain("始终允许");

    // Switching local sandbox mode calls bot.computer.localSandbox.set RPC and updates UI + status pill
    const studio = harness.getStudio();
    await studio.setLocalSandboxMode("unsandboxed");
    expect(harness.rpcCalls).toContainEqual({
      method: "bot.computer.localSandbox.set",
      params: { sandboxMode: "unsandboxed" },
    });
    const unsandboxedHtml = harness.renderHtml();
    expect(unsandboxedHtml).toContain("本地电脑 · 无沙箱模式");
    expect(unsandboxedHtml).toContain("无沙箱模式已开启");

    // Switching to remote shows Execution Node form + local computer master switch
    botDataStore.set((prev) => ({
      ...prev,
      virtualServer: { ...prev.virtualServer, mode: "remote" },
    }));
    const remoteHtml = harness.renderHtml();
    expect(remoteHtml).toContain("本地电脑");
    expect(remoteHtml).toContain("远程桌面");
    expect(remoteHtml).not.toContain("内置桌面");
    expect(remoteHtml).toContain('data-testid="exec-node-form"');
    expect(remoteHtml).toContain("执行节点地址");
    expect(remoteHtml).toContain("专用网络允许 HTTP");
    expect(remoteHtml).toContain("节点访问密钥 (Bearer Key)");
    expect(remoteHtml).toContain("测试连接");
    expect(remoteHtml).toContain("保存并启用节点");
    expect(remoteHtml).toContain('data-testid="local-computer-master-switch"');

    // Turning off local computer access in remote mode isolates Bot to remote desktop only
    await studio.setLocalPermission("never");
    expect(harness.rpcCalls).toContainEqual({
      method: "bot.computer.localPermission.set",
      params: { permission: "never" },
    });
    const isolatedHtml = harness.renderHtml();
    expect(isolatedHtml).toContain('data-testid="local-computer-isolated-note"');
    expect(isolatedHtml).toContain("已限制为仅操作远程桌面");
    expect(isolatedHtml).not.toContain('data-testid="local-permission-group"');
  });

  it("renders dismissible avatar approval bubble and filters retired spam in clean approvals tab", async () => {
    const harness = await createStudioHarness();
    cleanups.push(harness.dispose);

    botDataStore.set({
      ...FALLBACK_BOT_SNAPSHOT,
      pendingApprovals: [
        {
          id: "apr-ui-1",
          kind: "shell",
          title: "执行本机命令：winget --version",
          commandSignature: "local_exec://winget --version",
          summary: "请求在本机执行命令",
          sessionId: FALLBACK_BOT_SNAPSHOT.mainSessionId,
          createdAt: Date.now(),
          expiresAt: Date.now() + 60_000,
        },
      ],
      recentApprovals: [
        {
          id: "apr-stale-1",
          title: "自动作废条目",
          summary: "用户已发送新指令，上一轮未确认的本机操作审批已自动作废",
          decision: "denied",
          timeLabel: "已失效",
          resolvedAt: Date.now(),
        },
        {
          id: "apr-real-1",
          title: "已批准真实操作",
          summary: "刚刚 · 用户手动批准执行",
          decision: "approved",
          timeLabel: "已批准",
          resolvedAt: Date.now(),
        },
      ],
    });

    // When on activity tab, avatar shows dismissible bubble
    patchBotUi({ rightPanelOpen: true, rightTab: "activity", dismissedApprovalIds: [] });
    const withBubbleHtml = harness.renderHtml();
    expect(withBubbleHtml).toContain('data-testid="bot-companion-speech-bubble"');
    expect(withBubbleHtml).toContain('data-testid="companion-bubble-dismiss"');

    // Dismissing current approval ID hides the avatar bubble immediately
    patchBotUi({ dismissedApprovalIds: ["apr-ui-1"] });
    expect(harness.renderHtml()).not.toContain('data-testid="bot-companion-speech-bubble"');

    // Switching to approvals tab suppresses redundant bubble AND hides "已失效" noise while keeping real records + clear button
    patchBotUi({ rightTab: "approvals", dismissedApprovalIds: [] });
    const approvalsHtml = harness.renderHtml();
    expect(approvalsHtml).not.toContain('data-testid="bot-companion-speech-bubble"');
    expect(approvalsHtml).toContain("已批准真实操作");
    expect(approvalsHtml).not.toContain("自动作废条目");
    expect(approvalsHtml).toContain('data-testid="clear-recent-approvals-btn"');
  });
});
