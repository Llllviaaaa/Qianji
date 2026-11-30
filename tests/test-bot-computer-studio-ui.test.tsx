/**
 * Frontend UI integration tests for RokBot-aligned 「千机的电脑 (Qianji's Computer)」
 * (`tests/test-bot-computer-studio-ui.test.tsx`):
 * 1. Strict 3-column layout (`#bot-right-wrap` `380px–680px` default `420px`) replacing `BotCompanionPanel` when open.
 * 2. Single clean VNC desktop view (`BotComputerStudioPane`) with zero 4-tab switcher, rendering `<BotVncCanvas>`
 *    with `viewOnly="true"` during Bot observation and `viewOnly="false"` during active Handoff takeover.
 * 3. Two-part Computer Settings (`VirtualServerConsole`): Bot Environment (`本地 Docker 桌面` / `远程执行节点`)
 *    + This Computer (`ask | always | never` permission control).
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Context } from "@deepseek-ai/cordis";
import { ClientSlotsService, SlotRegistry, SlotRoot } from "@qianji/client-slots";
import type { BotComputerSnapshot } from "@qianji/protocol";
import { botModePlugin } from "../src/builtin-plugins/bot-mode";
import {
  botDataStore,
  botUiStore,
  FALLBACK_BOT_SNAPSHOT,
  INITIAL_BOT_UI_STATE,
  openBotModal,
  patchBotUi,
} from "../src/builtin-plugins/bot-mode/botStore";
import {
  applyComputerEventNotification,
  applyComputerStudioSnapshot,
  clampStudioWidth,
  closeComputerStudio,
  DEFAULT_STUDIO_WIDTH,
  FALLBACK_COMPUTER_STUDIO_SNAPSHOT,
  openComputerStudio,
  patchComputerStudioUi,
  resetComputerStudioStores,
  toggleComputerStudio,
  useComputerStudio,
} from "../src/builtin-plugins/bot-mode/computer-studio";
import { coreShellPlugin } from "../src/builtin-plugins/core-shell";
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
  const botFiber = await root.plugin(botModePlugin);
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
      await shellFiber.dispose();
    },
  };
}

describe("RokBot-aligned Virtual Computer UI & Two-Part Settings", () => {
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

  it("renders single-surface VNC desktop pane in 3-column slot, transitions standby -> live VNC -> takeover", async () => {
    const harness = await createStudioHarness();
    cleanups.push(harness.dispose);

    expect(clampStudioWidth(200)).toBe(380);
    expect(clampStudioWidth(900)).toBe(680);
    expect(DEFAULT_STUDIO_WIDTH).toBe(420);

    // Initially companion panel is mounted with RokBot 1:1 right-sidebar live screen card
    const initialHtml = harness.renderHtml();
    expect(initialHtml).toContain('data-testid="bot-companion-panel"');
    expect(initialHtml).toContain('data-testid="bot-live-screen-card"');
    expect(initialHtml).toContain('data-testid="bot-panel-settings-btn"');
    expect(initialHtml).toContain("的屏幕");
    expect(initialHtml).not.toContain('data-testid="bot-computer-studio-pane"');

    // Open studio pane: replaces companion panel inside #bot-right-wrap with single-surface standby view
    openComputerStudio();
    const standbyHtml = harness.renderHtml();
    expect(standbyHtml).toContain('data-testid="bot-computer-studio-pane"');
    expect(standbyHtml).toContain('data-testid="computer-desktop-standby"');
    expect(standbyHtml).not.toContain('data-testid="computer-view-tabs"');
    expect(standbyHtml).not.toContain('data-testid="bot-companion-panel"');

    // Live running box renders BotVncCanvas in viewOnly="true" mode
    const runningSnap: BotComputerSnapshot = {
      ...FALLBACK_COMPUTER_STUDIO_SNAPSHOT,
      box: {
        source: "execution-node",
        state: "running",
        dockerAvailable: false,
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
    await studio.triggerHandoff({ action: "start" });
    patchComputerStudioUi({ expandedDesktop: true });
    const activeHtml = harness.renderHtml();
    expect(activeHtml).toContain('data-view-only="false"');
    expect(activeHtml).toContain('data-testid="computer-vnc-expanded-header"');
    expect(activeHtml).toContain("交还千机");

    // Release handoff collapses fullscreen and returns to viewOnly
    await studio.triggerHandoff({ action: "release" });
    expect(harness.rpcCalls).toContainEqual({ method: "bot.computer.handoff", params: { action: "release" } });
    toggleComputerStudio();
    closeComputerStudio();
    expect(harness.renderHtml()).toContain('data-testid="bot-companion-panel"');
  });

  it("renders clean two-part Computer Settings (Bot Environment + This Computer permission)", async () => {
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
      return undefined;
    });
    cleanups.push(harness.dispose);

    openBotModal("settings", "server");
    const localHtml = harness.renderHtml();
    expect(localHtml).toContain("远程桌面");
    expect(localHtml).toContain("Bot 的运行环境");
    expect(localHtml).toContain('data-testid="vserver-manage-btn"');
    expect(localHtml).toContain("管理");
    expect(localHtml).not.toContain("一键重置环境");
    expect(localHtml).not.toContain("本地工作区与缓存存储位置（释放 C 盘空间）");
    expect(localHtml).toContain('data-testid="local-computer-settings"');
    expect(localHtml).toContain("允许操作本机电脑");
    expect(localHtml).toContain('data-testid="local-computer-master-switch"');
    expect(localHtml).toContain('data-testid="local-permission-group"');
    expect(localHtml).toContain("询问（推荐）");
    expect(localHtml).toContain("始终允许");

    // Switching to remote shows Execution Node form (zero SSH or manual Docker ops fields!)
    botDataStore.set((prev) => ({
      ...prev,
      virtualServer: { ...prev.virtualServer, mode: "remote" },
    }));
    const remoteHtml = harness.renderHtml();
    expect(remoteHtml).toContain("内置桌面");
    expect(remoteHtml).toContain("远程执行节点");
    expect(remoteHtml).toContain('data-testid="exec-node-form"');
    expect(remoteHtml).toContain("执行节点地址");
    expect(remoteHtml).toContain("专用网络允许 HTTP");
    expect(remoteHtml).toContain("节点访问密钥 (Bearer Key)");
    expect(remoteHtml).toContain("测试连接");
    expect(remoteHtml).toContain("保存并启用节点");
    expect(remoteHtml).not.toContain("OpenSSH");

    const studio = harness.getStudio();
    await studio.setLocalPermission("never");
    expect(harness.rpcCalls).toContainEqual({
      method: "bot.computer.localPermission.set",
      params: { permission: "never" },
    });
    const isolatedHtml = harness.renderHtml();
    expect(isolatedHtml).toContain('data-testid="local-computer-isolated-note"');
    expect(isolatedHtml).toContain("已限制为仅操作虚拟桌面");
    expect(isolatedHtml).not.toContain('data-testid="local-permission-group"');

    // In remote mode without an enabled execution node, right-sidebar live screen card shows passive
    // remote status pill instead of local one-click Docker setup button (never blocking card clicks).
    botDataStore.set((prev) => ({
      ...prev,
      virtualServer: { ...prev.virtualServer, mode: "remote" },
    }));
    patchBotUi({ modal: null });
    const remoteCardHtml = harness.renderHtml();
    expect(remoteCardHtml).toContain('data-testid="bot-live-screen-card"');
    expect(remoteCardHtml).toContain("远程节点未连接");
    expect(remoteCardHtml).not.toContain('data-testid="live-card-setup-desktop-btn"');
  });

  it("exposes one-click virtual desktop setup buttons, live setupProgress, dismissible avatar approval bubble, and clean approvals tab", async () => {
    const harness = await createStudioHarness((method) => {
      if (method === "bot.computer.setupLocal") {
        return {
          ok: true,
          message: "本地虚拟桌面已配置完成并成功启动",
          setup: {
            stage: "ready",
            running: false,
            stepIndex: 4,
            totalSteps: 4,
            stepLabel: "本地虚拟桌面已就绪",
            updatedAt: Date.now(),
          },
          snapshot: {
            ...FALLBACK_COMPUTER_STUDIO_SNAPSHOT,
            box: { ...FALLBACK_COMPUTER_STUDIO_SNAPSHOT.box, dockerAvailable: true, state: "running", desktopReady: true, vncUrl: "ws://127.0.0.1:49999/vnc/desktop/websockify?ticket=ok" },
          },
        };
      }
      return undefined;
    });
    cleanups.push(harness.dispose);

    // 1. Live screen card & studio pane & settings all expose one-click setup button when Docker is absent
    const cardHtml = harness.renderHtml();
    expect(cardHtml).toContain('data-testid="live-card-setup-desktop-btn"');
    expect(cardHtml).toContain("一键配置虚拟桌面");

    openComputerStudio();
    expect(harness.renderHtml()).toContain('data-testid="computer-setup-local-btn"');

    // Live setupProgress event updates standby progress UI
    applyComputerEventNotification({
      kind: "setupProgress",
      setup: {
        stage: "installing-engine",
        running: true,
        stepIndex: 2,
        totalSteps: 4,
        stepLabel: "正在 WSL2 内自动安装轻量 Docker 引擎…",
        updatedAt: Date.now(),
      },
    });
    const progressHtml = harness.renderHtml();
    expect(progressHtml).toContain('data-testid="computer-setup-progress"');
    expect(progressHtml).toContain("正在 WSL2 内自动安装轻量 Docker 引擎");
    expect(progressHtml).toContain("(2/4)");

    // Triggering setupLocalBox calls bot.computer.setupLocal RPC
    const studio = harness.getStudio();
    await studio.setupLocalBox();
    expect(harness.rpcCalls).toContainEqual({ method: "bot.computer.setupLocal", params: {} });
    closeComputerStudio();

    // Settings tab shows one-click setup when dockerAvailable is false
    applyComputerStudioSnapshot(FALLBACK_COMPUTER_STUDIO_SNAPSHOT);
    openBotModal("settings", "server");
    expect(harness.renderHtml()).toContain('data-testid="vserver-setup-local-btn"');
    patchBotUi({ modal: null });

    // 2. Avatar bubble suppression & clean Approvals tab (filters out "已失效" auto-retired spam)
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
