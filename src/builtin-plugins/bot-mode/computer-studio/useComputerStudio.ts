/**
 * Reactive controller hook & notification bridge for 「千机的电脑」 (`bot.computer.*`).
 */
import { useCallback, useEffect } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { useBotRpcService, useFrontendService, useNavigationState } from "@qianji/client";
import type {
  BotBoxActionKind,
  BotBoxHandoffActionParams,
  BotComputerSnapshot,
  BotExecutionNodeConfigInput,
  BotExecutionNodePublicConfig,
  BotExecutionNodeTestResult,
  LocalSandboxMode,
  LocalToolPermission,
} from "@qianji/protocol";
import { useBotUiState, useBotSnapshot } from "../botStore";
import { botDataStore, botFeatureEpoch } from "../botUiAtoms";
import { featuresOf } from "../botFeatures";
import { botSettingsTabOfPage } from "../botSettingsNavigator";
import { holdSharedSubscription } from "../sharedSubscription";
import { useFeatureRpc } from "../botFeatureRpc";
import {
  applyComputerEventNotification,
  applyComputerStudioSnapshot,
  computerStudioSnapshotStore,
  computerStudioUiStore,
  patchComputerStudioUi,
  syncComputerStudioFromBotSnapshot,
  useComputerStudioSnapshot,
  useComputerStudioUi,
} from "./computerStudioStore";

function mirrorComputerSnapshotToBotStore(snapshot: BotComputerSnapshot): void {
  const unsandboxed = snapshot.localComputer.sandboxMode === "unsandboxed";
  botDataStore.set((prev) => {
    const isRemote = snapshot.executionNode.enabled || prev.virtualServer.mode === "remote";
    return {
      ...prev,
      computerStudio: snapshot,
      virtualServer: {
        ...prev.virtualServer,
        mode: snapshot.executionNode.enabled ? "remote" : prev.virtualServer.mode,
        lifecycle: isRemote ? (snapshot.box.state === "running" ? "running" : "offline") : "running",
        takeoverRequired: isRemote && snapshot.handoff.status !== "idle",
        local: {
          ...prev.virtualServer.local,
          engine: unsandboxed ? "host-unsandboxed" : "host-sandboxed",
          engineState: "running",
          isolationSummary: unsandboxed ? "本地电脑 · 无沙箱模式" : "本地电脑 · 沙箱模式",
        },
        remote: {
          ...prev.virtualServer.remote,
          alias: snapshot.executionNode.name,
          host: snapshot.executionNode.url,
          initialized: snapshot.executionNode.enabled && snapshot.box.state === "running",
          hasStoredSecret: snapshot.executionNode.hasToken,
        },
        computerStudio: snapshot,
      },
    };
  });
}

export function useComputerStudioRuntimeSync(ctx?: Context): void {
  const rpcService = useBotRpcService(ctx);
  const navState = useNavigationState(ctx);
  const botUi = useBotUiState();
  const liveView = featuresOf(useBotSnapshot()).liveView;
  const onBotSettingsPage = navState?.settingsOpen === true && botSettingsTabOfPage(navState.settingsPage) !== null;
  const shouldHydrate = navState?.shellMode === "bot" || botUi.modal !== null || onBotSettingsPage;

  useEffect(() => {
    syncComputerStudioFromBotSnapshot(botDataStore.get());
    if (rpcService === undefined) return undefined;
    // The stage and the Bot's Settings pages both ask for this; the notification is applied once.
    return holdSharedSubscription(rpcService, "bot-computer", () =>
      rpcService.onNotification("bot/computer", applyComputerEventNotification),
    );
  }, [rpcService]);

  useEffect(() => {
    if (rpcService === undefined || !shouldHydrate) return;
    const epoch = botFeatureEpoch("liveView");
    void rpcService
      .call("bot.computer.getSnapshot", {})
      .then((res) => {
        if (epoch !== botFeatureEpoch("liveView")) return;
        if (res && typeof res.box?.state === "string") applyComputerStudioSnapshot(res);
      })
      .catch(() => undefined);
  }, [rpcService, shouldHydrate, liveView]);
}

export function useComputerStudio(ctx?: Context) {
  const rpcService = useFeatureRpc(useBotRpcService(ctx));
  const navigationService = useFrontendService("navigationService", ctx);
  const snapshot = useComputerStudioSnapshot();
  const ui = useComputerStudioUi();

  const refreshSnapshot = useCallback(async (): Promise<BotComputerSnapshot> => {
    if (rpcService === undefined) return computerStudioSnapshotStore.get();
    const epoch = botFeatureEpoch("liveView");
    try {
      const res = await rpcService.call("bot.computer.getSnapshot", {});
      if (epoch !== botFeatureEpoch("liveView")) return computerStudioSnapshotStore.get();
      if (res && typeof res.box?.state === "string") {
        applyComputerStudioSnapshot(res);
        mirrorComputerSnapshotToBotStore(res);
        return computerStudioSnapshotStore.get();
      }
    } catch {
      // Ignore offline error.
    }
    return computerStudioSnapshotStore.get();
  }, [rpcService]);

  const runBoxAction = useCallback(
    async (action: BotBoxActionKind): Promise<{ ok: boolean; message: string; snapshot: BotComputerSnapshot } | null> => {
      patchComputerStudioUi({ busyAction: `box:${action}`, feedbackMessage: null });
      try {
        const res = await rpcService?.call(
          "bot.computer.boxAction",
          { action },
        );
        if (res?.snapshot) {
          applyComputerStudioSnapshot(res.snapshot);
          mirrorComputerSnapshotToBotStore(res.snapshot);
        }
        if (res?.message) {
          patchComputerStudioUi({ feedbackMessage: res.message });
          navigationService?.showToast(res.message, res.ok ? "info" : "warning");
        }
        return res ?? null;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "操作虚拟电脑失败";
        patchComputerStudioUi({ feedbackMessage: msg });
        navigationService?.showToast(msg, "error");
        return null;
      } finally {
        patchComputerStudioUi({ busyAction: null });
      }
    },
    [navigationService, rpcService],
  );

  const saveExecutionNode = useCallback(
    async (
      input: BotExecutionNodeConfigInput,
    ): Promise<{ executionNode: BotExecutionNodePublicConfig; snapshot: BotComputerSnapshot } | null> => {
      patchComputerStudioUi({ busyAction: "executionNode:save", feedbackMessage: null });
      try {
        const res = await rpcService?.call("bot.computer.executionNode.save", { ...input });
        if (res?.snapshot) {
          applyComputerStudioSnapshot(res.snapshot);
          if (!res.executionNode.enabled) {
            botDataStore.set((prev) => ({
              ...prev,
              virtualServer: { ...prev.virtualServer, mode: "local" },
            }));
          }
          mirrorComputerSnapshotToBotStore(res.snapshot);
        }
        if (res?.executionNode) {
          const msg = res.executionNode.pendingReload
            ? "已保存远程执行节点配置，将在当前对话结束后自动切换生效"
            : res.executionNode.enabled
              ? `已保存并启用远程执行节点：${res.executionNode.name}`
              : "已切回本地电脑执行模式";
          patchComputerStudioUi({ feedbackMessage: msg });
          navigationService?.showToast(msg, "info");
        }
        return res ?? null;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "保存远程执行节点配置失败";
        patchComputerStudioUi({ feedbackMessage: msg });
        navigationService?.showToast(msg, "error");
        return null;
      } finally {
        patchComputerStudioUi({ busyAction: null });
      }
    },
    [navigationService, rpcService],
  );

  const testExecutionNode = useCallback(
    async (input: BotExecutionNodeConfigInput): Promise<BotExecutionNodeTestResult> => {
      patchComputerStudioUi({ busyAction: "executionNode:test", feedbackMessage: null });
      try {
        const res = await rpcService?.call(
          "bot.computer.executionNode.test",
          { ...input },
        );
        // The form owns this result and invalidates it when the address or credentials change.
        return res ?? { ok: false, error: "RPC 服务未连接" };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "连接测试失败" };
      } finally {
        patchComputerStudioUi({ busyAction: null });
      }
    },
    [rpcService],
  );

  const setLocalPermission = useCallback(
    async (permission: LocalToolPermission): Promise<void> => {
      computerStudioSnapshotStore.set((prev) => ({
        ...prev,
        localComputer: { ...prev.localComputer, permission },
      }));
      if (rpcService === undefined) return;
      patchComputerStudioUi({ busyAction: "localPermission" });
      try {
        const res = await rpcService.call(
          "bot.computer.localPermission.set",
          { permission },
        );
        if (res?.snapshot) {
          applyComputerStudioSnapshot(res.snapshot);
          mirrorComputerSnapshotToBotStore(res.snapshot);
        }
      } catch (err) {
        navigationService?.showToast(err instanceof Error ? err.message : "更新本机权限失败", "error");
      } finally {
        patchComputerStudioUi({ busyAction: null });
      }
    },
    [navigationService, rpcService],
  );

  const setLocalSandboxMode = useCallback(
    async (sandboxMode: LocalSandboxMode): Promise<void> => {
      const nextSnap: BotComputerSnapshot = {
        ...computerStudioSnapshotStore.get(),
        localComputer: { ...computerStudioSnapshotStore.get().localComputer, sandboxMode },
      };
      computerStudioSnapshotStore.set(nextSnap);
      mirrorComputerSnapshotToBotStore(nextSnap);
      if (rpcService === undefined) return;
      patchComputerStudioUi({ busyAction: "localSandbox" });
      try {
        const res = await rpcService.call(
          "bot.computer.localSandbox.set",
          { sandboxMode },
        );
        if (res?.snapshot) {
          applyComputerStudioSnapshot(res.snapshot);
          mirrorComputerSnapshotToBotStore(res.snapshot);
        }
      } catch (err) {
        navigationService?.showToast(err instanceof Error ? err.message : "更新本地沙箱模式失败", "error");
      } finally {
        patchComputerStudioUi({ busyAction: null });
      }
    },
    [navigationService, rpcService],
  );

  const triggerHandoff = useCallback(
    async (params: BotBoxHandoffActionParams): Promise<void> => {
      if (!rpcService || !featuresOf(botDataStore.get()).liveView) return;
      if (computerStudioUiStore.get().busyAction === "handoff") return;
      const epoch = botFeatureEpoch("liveView");
      // Only the Host can acknowledge that the automatic pointer has stopped.
      patchComputerStudioUi({ busyAction: "handoff" });
      try {
        const res = await rpcService.call(
          "bot.computer.handoff",
          { ...params },
        );
        if (res?.snapshot) {
          applyComputerStudioSnapshot(res.snapshot);
          mirrorComputerSnapshotToBotStore(res.snapshot);
        } else if (res?.handoff) {
          computerStudioSnapshotStore.set((prev) => ({ ...prev, handoff: res.handoff }));
        } else {
          throw new Error("未收到接管状态");
        }
        if (params.action === "release") {
          patchComputerStudioUi({ expandedDesktop: false });
        }
      } catch {
        if (epoch !== botFeatureEpoch("liveView")) return;
        navigationService?.showToast("未能确认远程桌面接管状态，请检查连接后重试", "warning");
      } finally {
        if (epoch === botFeatureEpoch("liveView")) patchComputerStudioUi({ busyAction: null });
      }
    },
    [navigationService, rpcService],
  );

  return {
    snapshot,
    ui,
    refreshSnapshot,
    runBoxAction,
    saveExecutionNode,
    testExecutionNode,
    setLocalPermission,
    setLocalSandboxMode,
    triggerHandoff,
  };
}
