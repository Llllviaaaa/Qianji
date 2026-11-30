/**
 * Reactive controller hook & notification bridge for 「千机的电脑」 (`bot.computer.*`).
 */
import { useCallback, useEffect } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { useFrontendService, useNavigationState } from "@qianji/client";
import type {
  BotBoxActionKind,
  BotBoxHandoffActionParams,
  BotBoxHandoffState,
  BotComputerEventNotification,
  BotComputerSnapshot,
  BotExecutionNodeConfigInput,
  BotExecutionNodePublicConfig,
  BotExecutionNodeTestResult,
  BotLocalBoxSetupState,
  LocalToolPermission,
} from "@qianji/protocol";
import { useBotUiState } from "../botStore";
import { botDataStore } from "../botUiAtoms";
import {
  applyComputerEventNotification,
  applyComputerStudioSnapshot,
  computerStudioSnapshotStore,
  patchComputerStudioUi,
  syncComputerStudioFromBotSnapshot,
  useComputerStudioSnapshot,
  useComputerStudioUi,
} from "./computerStudioStore";

function mirrorComputerSnapshotToBotStore(snapshot: BotComputerSnapshot): void {
  botDataStore.set((prev) => ({
    ...prev,
    computerStudio: snapshot,
    virtualServer: {
      ...prev.virtualServer,
      mode: snapshot.executionNode.enabled ? "remote" : "local",
      lifecycle: snapshot.box.state === "running" ? "running" : snapshot.executionNode.enabled ? "offline" : "sleeping",
      takeoverRequired: snapshot.handoff.status !== "idle",
      remote: {
        ...prev.virtualServer.remote,
        alias: snapshot.executionNode.name,
        host: snapshot.executionNode.url,
        initialized: snapshot.executionNode.enabled && snapshot.box.state === "running",
        hasStoredSecret: snapshot.executionNode.hasToken,
      },
      computerStudio: snapshot,
    },
  }));
}

export function useComputerStudioRuntimeSync(ctx?: Context): void {
  const rpcService = useFrontendService("rpcService", ctx);
  const navState = useNavigationState(ctx);
  const botUi = useBotUiState();
  const studioUi = useComputerStudioUi();
  const shouldHydrate =
    navState?.shellMode === "bot" || studioUi.studioOpen || botUi.modal !== null;

  useEffect(() => {
    syncComputerStudioFromBotSnapshot(botDataStore.get());
    if (rpcService === undefined) return undefined;
    const offComputer = rpcService.onNotification("bot/computer", (raw) => {
      applyComputerEventNotification(raw as BotComputerEventNotification);
    });
    return () => offComputer();
  }, [rpcService]);

  useEffect(() => {
    if (rpcService === undefined || !shouldHydrate) return;
    void rpcService
      .call<BotComputerSnapshot>("bot.computer.getSnapshot", {})
      .then((res) => {
        if (res && typeof res.box?.state === "string") applyComputerStudioSnapshot(res);
      })
      .catch(() => undefined);
  }, [rpcService, shouldHydrate]);
}

export function useComputerStudio(ctx?: Context) {
  const rpcService = useFrontendService("rpcService", ctx);
  const navigationService = useFrontendService("navigationService", ctx);
  const snapshot = useComputerStudioSnapshot();
  const ui = useComputerStudioUi();

  const refreshSnapshot = useCallback(async (): Promise<BotComputerSnapshot> => {
    if (rpcService === undefined) return computerStudioSnapshotStore.get();
    try {
      const res = await rpcService.call<BotComputerSnapshot>("bot.computer.getSnapshot", {});
      if (res && typeof res.box?.state === "string") {
        applyComputerStudioSnapshot(res);
        mirrorComputerSnapshotToBotStore(res);
        return res;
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
        const res = await rpcService?.call<{ ok: boolean; message: string; snapshot: BotComputerSnapshot }>(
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

  const setupLocalBox = useCallback(async (): Promise<{
    ok: boolean;
    message: string;
    setup: BotLocalBoxSetupState;
    snapshot: BotComputerSnapshot;
  } | null> => {
    const optimisticSetup: BotLocalBoxSetupState = {
      stage: "detecting",
      running: true,
      stepIndex: 1,
      totalSteps: 4,
      stepLabel: "正在检测本机虚拟化与容器环境…",
      updatedAt: Date.now(),
    };
    computerStudioSnapshotStore.set((prev) => ({ ...prev, setup: optimisticSetup }));
    patchComputerStudioUi({ busyAction: "box:setupLocal", feedbackMessage: null });
    try {
      const res = await rpcService?.call<{
        ok: boolean;
        message: string;
        setup: BotLocalBoxSetupState;
        snapshot: BotComputerSnapshot;
      }>("bot.computer.setupLocal", {}, { timeoutMs: 900_000 });
      if (res?.snapshot) {
        applyComputerStudioSnapshot(res.snapshot);
        mirrorComputerSnapshotToBotStore(res.snapshot);
      } else if (res?.setup) {
        computerStudioSnapshotStore.set((prev) => ({ ...prev, setup: res.setup }));
      }
      if (res?.message) {
        patchComputerStudioUi({ feedbackMessage: res.message });
        navigationService?.showToast(res.message, res.ok ? "info" : "warning");
      }
      return res ?? null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "一键配置本地虚拟桌面失败";
      computerStudioSnapshotStore.set((prev) => ({
        ...prev,
        setup: {
          stage: "error",
          running: false,
          stepIndex: prev.setup?.stepIndex ?? 1,
          totalSteps: 4,
          stepLabel: "配置未完成",
          error: msg,
          updatedAt: Date.now(),
        },
      }));
      patchComputerStudioUi({ feedbackMessage: msg });
      navigationService?.showToast(msg, "error");
      return null;
    } finally {
      patchComputerStudioUi({ busyAction: null });
    }
  }, [navigationService, rpcService]);

  const saveExecutionNode = useCallback(
    async (
      input: BotExecutionNodeConfigInput,
    ): Promise<{ executionNode: BotExecutionNodePublicConfig; snapshot: BotComputerSnapshot } | null> => {
      patchComputerStudioUi({ busyAction: "executionNode:save", feedbackMessage: null });
      try {
        const res = await rpcService?.call<{
          executionNode: BotExecutionNodePublicConfig;
          snapshot: BotComputerSnapshot;
        }>("bot.computer.executionNode.save", { ...input });
        if (res?.snapshot) {
          applyComputerStudioSnapshot(res.snapshot);
          mirrorComputerSnapshotToBotStore(res.snapshot);
        }
        if (res?.executionNode) {
          const msg = res.executionNode.pendingReload
            ? "已保存远程执行节点配置，将在当前对话结束后自动切换生效"
            : res.executionNode.enabled
              ? `已保存并启用远程执行节点：${res.executionNode.name}`
              : "已切回本地 Docker 桌面容器";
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
        const res = await rpcService?.call<BotExecutionNodeTestResult>(
          "bot.computer.executionNode.test",
          { ...input },
        );
        if (res) {
          const msg = res.ok
            ? `连接成功 (${res.protocol ?? "ok"})`
            : (res.error ?? "远程执行节点不可达");
          patchComputerStudioUi({ feedbackMessage: msg });
          navigationService?.showToast(msg, res.ok ? "info" : "warning");
          return res;
        }
        return { ok: false, error: "RPC 服务未连接" };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "连接测试失败";
        patchComputerStudioUi({ feedbackMessage: msg });
        navigationService?.showToast(msg, "error");
        return { ok: false, error: msg };
      } finally {
        patchComputerStudioUi({ busyAction: null });
      }
    },
    [navigationService, rpcService],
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
        const res = await rpcService.call<{ permission: LocalToolPermission; snapshot: BotComputerSnapshot }>(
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

  const triggerHandoff = useCallback(
    async (params: BotBoxHandoffActionParams): Promise<void> => {
      const optimisticStatus: BotBoxHandoffState["status"] =
        params.action === "start" ? "active" : params.action === "request" ? "requested" : "idle";
      computerStudioSnapshotStore.set((prev) => ({
        ...prev,
        handoff: {
          ...prev.handoff,
          status: optimisticStatus,
          ...(params.instruction !== undefined ? { instruction: params.instruction } : {}),
          ...(params.reason !== undefined ? { instruction: params.reason } : {}),
          ...(params.targetUrlOrApp !== undefined ? { targetUrlOrApp: params.targetUrlOrApp } : {}),
        },
      }));
      if (params.action === "release") {
        patchComputerStudioUi({ expandedDesktop: false });
      }
      if (rpcService === undefined) return;
      patchComputerStudioUi({ busyAction: "handoff" });
      try {
        const res = await rpcService.call<{ handoff: BotBoxHandoffState; snapshot: BotComputerSnapshot }>(
          "bot.computer.handoff",
          { ...params },
        );
        if (res?.snapshot) {
          applyComputerStudioSnapshot(res.snapshot);
          mirrorComputerSnapshotToBotStore(res.snapshot);
        } else if (res?.handoff) {
          computerStudioSnapshotStore.set((prev) => ({ ...prev, handoff: res.handoff }));
        }
      } catch {
        // Optimistic transition retained.
      } finally {
        patchComputerStudioUi({ busyAction: null });
      }
    },
    [rpcService],
  );

  return {
    snapshot,
    ui,
    refreshSnapshot,
    runBoxAction,
    setupLocalBox,
    saveExecutionNode,
    testExecutionNode,
    setLocalPermission,
    triggerHandoff,
  };
}
