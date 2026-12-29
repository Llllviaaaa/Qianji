/** The task on screen and its runtimes: connecting, session switching, and status reducers. */
import { redactSensitiveText, sameLocalPath } from "@qianji/protocol";
import { agent } from "../lib/agent";
import { describeError } from "../lib/errors";
import { harnessRuntimes } from "../lib/harnessRuntime";
import { readStoredModelCatalog } from "../lib/modelCatalogCache";
import { fallbackThinkingLevel, modelThinkingKey } from "../lib/thinkingLevels";
import { agentBrowserFromMessages, computerFromMessages } from "../lib/toolPanels";
import type { GetState, SetState, StoreContext } from "./context";
import { createRuntimeConfigActions } from "./runtimeConfigActions";
import type { RuntimeSlice } from "./types";

const cachedModelCatalog = readStoredModelCatalog();

export function createRuntimeSlice(set: SetState, get: GetState, ctx: StoreContext): RuntimeSlice {
  return {
    runtimeId: null,
    runtimes: {},
    connection: "disconnected",
    hostStatus: "connected",
    cwd: "",
    hostLog: [],
    lastError: null,
    sessionFile: null,
    sessionId: null,
    sessionName: null,
    isSwitchingModel: false,
    thinkingLevel: "medium",
    model: cachedModelCatalog.selected,
    availableModels: cachedModelCatalog.models,
    availableThinkingLevels: [],
    commands: [],
    stats: null,
    settings: null,
    git: null,
    gitReadError: null,

    connect: async (cwd, sessionFile) => {
      const requestKey = `${ctx.workspaceKey(cwd)}\u0000${sessionFile ?? ""}`;
      if (ctx.pendingConnection?.key === requestKey) return ctx.pendingConnection.promise;

      const request = (async () => {
        const connectVersion = ++ctx.connectionVersion;
        // A pick made on the new-task page is not meant for a saved session opened afterwards.
        if (sessionFile) {
          ctx.queuedModelSelection = null;
          ctx.queuedThinkingLevel = null;
        }
        ctx.clearPendingAssistantUpdate();
        ctx.pendingOptimisticPrompt = null;
        ctx.activeTurnStartedAt = null;
        const localHistory = sessionFile ? agent.sessionHistory(sessionFile) : null;
        let runtimeSyncStarted = false;
        set({
          connection: "starting",
          cwd,
          messages: [],
          sessionFile: sessionFile ?? null,
          sessionId: null,
          sessionName: null,
          isStreaming: false,
          isCompacting: false,
          extensionRequest: null,
          pendingExtensionCount: 0,
          agentBrowser: null,
          computer: null,
          git: null,
          gitReadError: null,
          lastError: null,
          managedFollowUpQueue: [],
        });
        if (localHistory) {
          void localHistory.then((restoredMessages) => {
            if (
              connectVersion !== ctx.connectionVersion
              || runtimeSyncStarted
              || get().messages.length > 0
            ) {
              return;
            }
            set({
              messages: restoredMessages,
              agentBrowser: agentBrowserFromMessages(restoredMessages),
              computer: computerFromMessages(restoredMessages),
            });
          }).catch(() => undefined);
        }
        try {
          const key = ctx.workspaceKey(cwd);
          ctx.preferredWarmupKey = key;
          const warmup = ctx.workspaceWarmups.get(key);
          if (warmup) await warmup;
          if (connectVersion !== ctx.connectionVersion) return;
          // Switching away does not detach a running conversation. Reuse its
          // main runtime so only one subscriber owns the queue and its events.
          let runtimeId = sessionFile ? Object.values(get().runtimes).find((entry) =>
            entry.status === "running" && entry.sessionFile === sessionFile && sameLocalPath(entry.cwd, cwd)
            && !ctx.intentionalRuntimeStops.has(entry.runtimeId)
            && harnessRuntimes.sessionFileOf(entry.runtimeId) === sessionFile
          )?.runtimeId : undefined;
          if (!runtimeId) {
            const started = await agent.start(cwd, sessionFile);
            if (connectVersion !== ctx.connectionVersion) {
              await agent.stop(started.runtimeId).catch(() => undefined);
              return;
            }
            runtimeId = started.runtimeId;
          }
          const existing = get().runtimes[runtimeId];
          const adopted = ctx.extensionQueues.adoptSession(runtimeId, sessionFile ?? existing?.sessionFile ?? null);
          const pendingReq = adopted.head ?? existing?.extensionRequest ?? null;
          set((state) => ({
            runtimeId,
            connection: "running",
            isStreaming: existing?.isStreaming ?? false,
            runtimes: {
              ...state.runtimes,
              [runtimeId]: {
                runtimeId,
                cwd,
                sessionFile: sessionFile ?? existing?.sessionFile ?? null,
                isStreaming: existing?.isStreaming ?? false,
                status: "running",
                extensionRequest: pendingReq,
                updatedAt: Date.now(),
              },
            },
            extensionRequest: pendingReq,
            pendingExtensionCount: adopted.count || (pendingReq ? 1 : 0),
            managedFollowUpQueue: ctx.managedFollowUpsByRuntime.get(runtimeId) ?? [],
          }));
          runtimeSyncStarted = true;
          await ctx.syncSession(connectVersion, true);
          if (connectVersion !== ctx.connectionVersion) return;
          // A new task without a pick of its own starts from the remembered defaults.
          const queuedModel = ctx.queuedModelSelection ?? (sessionFile ? null : ctx.newTaskDefaultModel());
          const startModel = queuedModel ?? get().model;
          const perModelDefault = !sessionFile && startModel
            ? get().settings?.modelThinkingLevels?.[modelThinkingKey(startModel.provider, startModel.id)]
            : undefined;
          const queuedLevel = ctx.queuedThinkingLevel ?? (sessionFile ? null : (perModelDefault || get().settings?.thinkingLevel || null));
          // A saved session takes a pick once. A task that has not started keeps it, because
          // sending can still move the task to another runtime (worktree, quick chat, project).
          if (sessionFile) {
            ctx.queuedModelSelection = null;
            ctx.queuedThinkingLevel = null;
          }
          const modelChange = ctx.pendingModelChange?.runtimeId === runtimeId
            ? ctx.pendingModelChange.promise
            : null;
          if (modelChange) {
            // Picked again while Pi was booting: that command is already on its way here.
            await modelChange.catch(() => undefined);
          } else if (queuedModel) {
            try {
              await get().setModel(queuedModel);
            } catch {
              // setModel reports the failure without invalidating an otherwise healthy runtime.
            }
          }
          if (connectVersion !== ctx.connectionVersion) return;
          // Pi clamps to what the model supports; normalize legacy aliases (e.g. "max" -> "high") before checking.
          const effectiveLevel = fallbackThinkingLevel(queuedLevel, get().availableThinkingLevels);
          if (effectiveLevel && effectiveLevel !== get().thinkingLevel) {
            try {
              await get().setThinkingLevel(effectiveLevel);
            } catch {
              // The composer keeps showing Pi's reported level; a failed preset is not fatal.
            }
            if (connectVersion !== ctx.connectionVersion) return;
          }
          await Promise.all([get().refreshSessions(), get().refreshGit()]);
        } catch (error) {
          if (connectVersion !== ctx.connectionVersion) return;
          const message = describeError(error);
          set({ connection: "exited", lastError: message });
          get().appendLog(message);
          ctx.toast(message, "error");
        }
      })();

      ctx.pendingConnection = { key: requestKey, promise: request };
      try {
        await request;
      } finally {
        if (ctx.pendingConnection?.promise === request) ctx.pendingConnection = null;
      }
    },

    prewarmWorkspace: async (cwd) => {
      const key = ctx.workspaceKey(cwd);
      if (!key) return;
      ctx.preferredWarmupKey = key;
      const pending = ctx.workspaceWarmups.get(key);
      if (pending) return pending;
      // Reuse is decided by the host claim. This map only tracks the in-flight request.

      const warmup = agent.start(cwd)
        .then((started) => {
          if (ctx.preferredWarmupKey !== key && started.runtimeId !== get().runtimeId) {
            return agent.stop(started.runtimeId).finally(() => {
              set((state) => {
                const runtimes = { ...state.runtimes };
                delete runtimes[started.runtimeId];
                return { runtimes };
              });
            });
          }
          set((state) => {
            const current = state.runtimes[started.runtimeId];
            return {
              runtimes: {
                ...state.runtimes,
                [started.runtimeId]: {
                  runtimeId: started.runtimeId,
                  cwd,
                  sessionFile: current?.sessionFile ?? null,
                  isStreaming: current?.isStreaming ?? false,
                  status: "running",
                  extensionRequest: current?.extensionRequest ?? null,
                  updatedAt: Date.now(),
                },
              },
            };
          });
        })
        .catch((error) => {
          get().appendLog(`Workspace prewarm skipped: ${describeError(error)}`);
        })
        .finally(() => {
          if (ctx.workspaceWarmups.get(key) === warmup) ctx.workspaceWarmups.delete(key);
        });
      ctx.workspaceWarmups.set(key, warmup);
      return warmup;
    },

    // Host runtimes live in this page (src/lib/harnessRuntime.ts); after a reload
    // there are none to take back, and the session reopens from its file instead.
    restoreRuntimes: async () => false,

    switchSession: async (cwd, sessionFile) => {
      const current = get();
      if (current.sessionFile === sessionFile && current.connection === "running") return;
      await get().connect(cwd, sessionFile);
    },

    disconnect: async () => {
      ctx.connectionVersion += 1;
      ctx.pendingConnection = null;
      ctx.queuedModelSelection = null;
      ctx.queuedThinkingLevel = null;
      ctx.clearPendingAssistantUpdate();
      ctx.pendingOptimisticPrompt = null;
      const runtimeId = get().runtimeId;
      if (runtimeId) {
        ctx.intentionalRuntimeStops.add(runtimeId);
        try {
          await agent.stop(runtimeId);
        } catch (error) {
          ctx.intentionalRuntimeStops.delete(runtimeId);
          throw error;
        }
        ctx.intentionalRuntimeStops.delete(runtimeId);
        ctx.managedFollowUpsByRuntime.delete(runtimeId);
        ctx.managedDrainInFlight.delete(runtimeId);
        ctx.suppressManagedDrainFor.delete(runtimeId);
      }
      set((state) => {
        const runtimes = { ...state.runtimes };
        if (runtimeId) delete runtimes[runtimeId];
        if (state.runtimeId !== runtimeId) return { runtimes };
        return {
          runtimeId: null,
          runtimes,
          connection: "disconnected",
          isStreaming: false,
          isSwitchingModel: false,
          messages: [],
          managedFollowUpQueue: [],
        };
      });
    },

    prepareNewTask: () => {
      ctx.connectionVersion += 1;
      ctx.pendingConnection = null;
      ctx.clearPendingAssistantUpdate();
      ctx.pendingOptimisticPrompt = null;
      set({
        runtimeId: null,
        connection: "disconnected",
        cwd: "",
        messages: [],
        sessionFile: null,
        sessionId: null,
        sessionName: null,
        isStreaming: false,
        isSwitchingModel: false,
        isCompacting: false,
        retryStatus: null,
        extensionRequest: null,
        pendingExtensionCount: 0,
        agentBrowser: null,
        computer: null,
        extensionStatuses: {},
        extensionWidgets: {},
        steeringQueue: [],
        followUpQueue: [],
        managedFollowUpQueue: [],
        terminal: { running: false, command: "", output: "", history: [] },
        lastError: null,
        sessionTree: [],
        sessionTreeLeafId: null,
        sessionTreeError: null,
        sessionTreeLoading: false,
      });
    },

    handleStatus: (status) => {
      const runtimeId = status.runtimeId;
      const intentionalStop = status.status === "exited" && ctx.intentionalRuntimeStops.delete(runtimeId);
      set((state) => {
        if (status.status === "exited") {
          const runtimes = { ...state.runtimes };
          delete runtimes[runtimeId];
          return { runtimes };
        }
        const current = state.runtimes[runtimeId];
        const nextStatus = status.status === "running" ? "running" : "starting";
        return {
          runtimes: {
            ...state.runtimes,
            [runtimeId]: {
              runtimeId,
              cwd: status.cwd || current?.cwd || "",
              sessionFile: current?.sessionFile ?? null,
              isStreaming: current?.isStreaming ?? false,
              status: nextStatus,
              extensionRequest: current?.extensionRequest ?? null,
              updatedAt: Date.now(),
            },
          },
        };
      });
      if (runtimeId !== get().runtimeId) return;
      if (status.status === "running") set({ connection: "running" });
      if (status.status === "exited") {
        if (intentionalStop) return;
        set({ connection: "exited", isStreaming: false });
        if (status.code && status.code !== 0) ctx.toast(`Agent 已退出，代码 ${status.code}`, "error");
      }
    },

    handleLog: (runtimeId, line) => {
      if (runtimeId === get().runtimeId) get().appendLog(line);
    },

    handleHostStatus: (status) => {
      const previous = get().hostStatus;
      if (status === previous) return;
      set({ hostStatus: status });
      if (status === "reconnecting") get().appendLog("Harness 连接已断开，正在重连");
      if (status === "failed") get().appendLog("Harness 多次崩溃，已停止自动重启");
      if (status === "connected" && previous !== "connected") {
        get().appendLog("Harness 已重新连接");
        void Promise.all([get().refreshSessions(), ctx.refreshStats()]);
      }
    },

    restartHost: async () => {
      set({ hostStatus: "reconnecting" });
      try {
        await agent.restartHost();
      } catch (error) {
        ctx.toast(`重新启动 Harness 失败：${describeError(error)}`, "error");
      }
      harnessRuntimes.reconnectNow();
    },

    appendLog: (line) => set((state) => ({ hostLog: [...state.hostLog.slice(-399), redactSensitiveText(line)] })),

    ...createRuntimeConfigActions(set, get, ctx),
  };
}
