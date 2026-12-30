/**
 * Runtime model, thinking-level, permission, command, Git, and settings actions
 * for `createRuntimeSlice` (`src/store/runtimeConfigActions.ts`).
 */
import { agent } from "../lib/agent";
import { describeError } from "../lib/errors";
import { harnessRuntimes } from "../lib/harnessRuntime";
import { effortForLevel } from "../lib/hostSessions";
import { STORAGE_KEYS } from "../lib/storageKeys";
import {
  customThinkingLevelsForModel,
  fallbackThinkingLevel,
  mergeThinkingLevels,
  modelThinkingKey,
} from "../lib/thinkingLevels";
import type { AppSettings } from "../types";
import type { GetState, SetState, StoreContext } from "./context";
import type { RuntimeSlice } from "./types";
import { isTauriDesktop } from "../lib/tauriRuntime";

function readWebSettings(): AppSettings | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEYS.webSettings) || "null");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as AppSettings : null;
  } catch {
    return null;
  }
}

export type RuntimeConfigActions = Pick<
  RuntimeSlice,
  | "reloadProviderCatalog"
  | "setModel"
  | "setThinkingLevel"
  | "setRuntimeAgentMode"
  | "setRuntimePermissionMode"
  | "refreshCommands"
  | "refreshGit"
  | "loadSettings"
  | "saveSettings"
>;

export function createRuntimeConfigActions(
  set: SetState,
  get: GetState,
  ctx: StoreContext,
): RuntimeConfigActions {
  let gitRequest = 0;
  return {
    reloadProviderCatalog: async () => {
      try {
        const models = await harnessRuntimes.models(true);
        const current = get().model;
        const refreshedSelected = current
          ? models.find((item) => item.provider === current.provider && item.id === current.id) ?? current
          : null;
        set({
          availableModels: models,
          ...(refreshedSelected
            ? {
                model: refreshedSelected,
                availableThinkingLevels: mergeThinkingLevels(
                  harnessRuntimes.thinkingLevels(refreshedSelected),
                  customThinkingLevelsForModel(get().settings, refreshedSelected.provider, refreshedSelected.id),
                ),
              }
            : {}),
        });
        ctx.persistCurrentModelCatalog();
      } catch (error) {
        get().appendLog(`刷新模型目录失败：${describeError(error)}`);
      }
    },

    setModel: async (model) => {
      const runtimeId = get().runtimeId;
      // While connect() is still attaching a runtime there is nothing to send the pick to.
      if (!runtimeId || get().connection === "starting") {
        ctx.queuedModelSelection = model;
        const nextAvailable = mergeThinkingLevels(
          harnessRuntimes.thinkingLevels(model),
          customThinkingLevelsForModel(get().settings, model.provider, model.id),
        );
        const savedPerModel = get().settings?.modelThinkingLevels?.[modelThinkingKey(model.provider, model.id)];
        const desired = model.reasoning === false ? "off" : (savedPerModel ?? model.thinkingLevel);
        if (desired) {
          const resolved = nextAvailable.length > 0
            ? (fallbackThinkingLevel(desired, nextAvailable) ?? desired)
            : desired;
          ctx.queuedThinkingLevel = resolved;
          set({ model, thinkingLevel: resolved, availableThinkingLevels: nextAvailable });
        } else {
          set({ model, availableThinkingLevels: nextAvailable });
        }
        ctx.persistCurrentModelCatalog();
        return;
      }

      const previous = ctx.pendingModelChange?.runtimeId === runtimeId
        ? ctx.pendingModelChange.promise.catch(() => undefined)
        : Promise.resolve();
      const change = previous.then(async () => {
        if (get().runtimeId !== runtimeId) throw new Error("当前任务已切换，请重新选择模型");
        const confirmed = await harnessRuntimes.setModel(runtimeId, model.provider, model.id);
        if (get().runtimeId !== runtimeId) throw new Error("当前任务已切换，请重新选择模型");
        const nextAvailable = mergeThinkingLevels(
          harnessRuntimes.thinkingLevels(confirmed),
          customThinkingLevelsForModel(get().settings, confirmed.provider, confirmed.id),
        );
        const savedPerModel = get().settings?.modelThinkingLevels?.[modelThinkingKey(confirmed.provider, confirmed.id)];
        const explicitLevel = confirmed.reasoning === false
          ? "off"
          : (savedPerModel ?? confirmed.thinkingLevel ?? model.thinkingLevel);
        const syncedLevel = explicitLevel
          ? (nextAvailable.length > 0 ? (fallbackThinkingLevel(explicitLevel, nextAvailable) ?? explicitLevel) : explicitLevel)
          : (nextAvailable.length > 0 && !nextAvailable.includes(get().thinkingLevel)
            ? (fallbackThinkingLevel(get().thinkingLevel, nextAvailable) ?? undefined)
            : undefined);
        set({
          model: confirmed,
          availableThinkingLevels: nextAvailable,
          ...(syncedLevel ? { thinkingLevel: syncedLevel } : {}),
        });
        if (syncedLevel) {
          await harnessRuntimes.setThinkingLevel(runtimeId, syncedLevel).catch(() => undefined);
          ctx.rememberForNewTasks({ provider: confirmed.provider, model: confirmed.id, thinkingLevel: syncedLevel });
        } else {
          ctx.rememberForNewTasks({ provider: confirmed.provider, model: confirmed.id });
        }
        ctx.persistCurrentModelCatalog();
      });

      ctx.pendingModelChange = { runtimeId, promise: change };
      if (ctx.taskNotStarted()) ctx.queuedModelSelection = model;
      // Reflect the click immediately while Pi confirms it in the background.
      // A failed command is rolled back to the runtime's reported model below.
      if (get().runtimeId === runtimeId) set({ model, isSwitchingModel: true });
      try {
        await change;
      } catch (error) {
        if (get().runtimeId === runtimeId) {
          // Pi turned this model down; do not offer it to the next runtime either.
          if (ctx.queuedModelSelection === model) ctx.queuedModelSelection = null;
          try {
            const state = await harnessRuntimes.state(runtimeId);
            if (get().runtimeId === runtimeId) {
              set({ model: state.model ?? null });
              ctx.persistCurrentModelCatalog();
            }
          } catch {
            // Keep the last confirmed UI value when the runtime cannot be queried.
          }
          ctx.toast(`切换模型失败：${describeError(error)}`, "error");
        }
        throw error;
      } finally {
        if (ctx.pendingModelChange?.promise === change) {
          ctx.pendingModelChange = null;
          if (get().runtimeId === runtimeId) set({ isSwitchingModel: false });
        }
      }
    },

    setThinkingLevel: async (level) => {
      const runtimeId = get().runtimeId;
      if (!runtimeId || get().connection === "starting") {
        // New-task page: remember the choice and apply it once the runtime starts.
        ctx.queuedThinkingLevel = level;
        set({ thinkingLevel: level });
        return;
      }
      const modelChange = ctx.pendingModelChange?.runtimeId === runtimeId
        ? ctx.pendingModelChange.promise
        : null;
      if (modelChange) await modelChange;
      if (get().runtimeId !== runtimeId) throw new Error("当前任务已切换，请重新设置推理等级");
      await harnessRuntimes.setThinkingLevel(runtimeId, level);
      set({ thinkingLevel: level });
      ctx.rememberForNewTasks({ thinkingLevel: level });
      if (ctx.taskNotStarted()) ctx.queuedThinkingLevel = level;
    },

    setRuntimeAgentMode: async (mode) => {
      const runtimeId = get().runtimeId;
      if (!runtimeId) return;
      await harnessRuntimes.setPermission(runtimeId, { agentMode: mode });
    },

    setRuntimePermissionMode: async (mode) => {
      const runtimeId = get().runtimeId;
      if (!runtimeId) return;
      await harnessRuntimes.setPermission(runtimeId, { permission: mode });
    },

    refreshCommands: (cwd) => ctx.refreshCommands(cwd),

    refreshGit: async () => {
      const cwd = get().cwd;
      if (!cwd) return;
      const request = ++gitRequest;
      const connection = ctx.connectionVersion;
      const stale = () => request !== gitRequest || ctx.connectionVersion !== connection || get().cwd !== cwd;
      try {
        const snapshot = await agent.gitSnapshot(cwd);
        if (stale()) return;
        set({ git: snapshot, gitReadError: null });
      } catch (error) {
        if (stale()) return;
        const message = describeError(error);
        set({ git: null, gitReadError: message });
        get().appendLog(`读取 Git 更改失败：${message}`);
      }
    },

    loadSettings: async () => {
      const applyLoadedSettings = (settings: AppSettings | null) => {
        if (!settings) return;
        const currentModel = get().model;
        set({
          settings,
          ...(currentModel
            ? {
                availableThinkingLevels: mergeThinkingLevels(
                  harnessRuntimes.thinkingLevels(currentModel),
                  customThinkingLevelsForModel(settings, currentModel.provider, currentModel.id),
                ),
              }
            : {}),
        });
        const desiredRaw = currentModel
          ? (settings.modelThinkingLevels?.[modelThinkingKey(currentModel.provider, currentModel.id)] || settings.thinkingLevel)
          : settings.thinkingLevel;
        if (!ctx.taskNotStarted() || ctx.queuedThinkingLevel || !desiredRaw) return;
        const available = get().availableThinkingLevels;
        const normalized = available.length > 0
          ? fallbackThinkingLevel(desiredRaw, available)
          : effortForLevel(desiredRaw);
        if (normalized && normalized !== get().thinkingLevel) {
          void get().setThinkingLevel(normalized).catch(() => undefined);
        }
      };
      if (!isTauriDesktop()) {
        applyLoadedSettings(readWebSettings());
        return;
      }
      try {
        applyLoadedSettings(await agent.getSettings());
      } catch (error) {
        ctx.toast(`加载设置失败：${describeError(error)}`, "error");
      }
    },

    saveSettings: async (settings) => {
      const prevSettings = get().settings;
      const refreshCustomLevels = (nextSettings: AppSettings | null) => {
        const currentModel = get().model;
        if (!currentModel) return {};
        return {
          availableThinkingLevels: mergeThinkingLevels(
            harnessRuntimes.thinkingLevels(currentModel),
            customThinkingLevelsForModel(nextSettings, currentModel.provider, currentModel.id),
          ),
        };
      };
      set({ settings, ...refreshCustomLevels(settings) });

      const currentModel = get().model;
      if (currentModel && currentModel.reasoning !== false) {
        const key = modelThinkingKey(currentModel.provider, currentModel.id);
        const prevLevel = prevSettings?.modelThinkingLevels?.[key];
        const nextLevel = settings.modelThinkingLevels?.[key];
        if (nextLevel && nextLevel !== prevLevel && nextLevel !== get().thinkingLevel) {
          const available = get().availableThinkingLevels;
          const resolved = available.length > 0
            ? (fallbackThinkingLevel(nextLevel, available) ?? nextLevel)
            : nextLevel;
          set({ thinkingLevel: resolved });
          if (ctx.taskNotStarted()) ctx.queuedThinkingLevel = resolved;
          const runtimeId = get().runtimeId;
          if (runtimeId && get().connection === "running") {
            void harnessRuntimes.setThinkingLevel(runtimeId, resolved).catch(() => undefined);
          }
        }
      }

      try {
        if (!isTauriDesktop()) {
          window.localStorage.setItem(STORAGE_KEYS.webSettings, JSON.stringify(settings));
          return;
        }
        await agent.setSettings(settings);
      } catch (error) {
        // A failed optimistic write must not leak into a later, unrelated save.
        if (get().settings === settings) {
          set({ settings: prevSettings, ...refreshCustomLevels(prevSettings) });
        }
        throw error;
      }
      const saved = await agent.getSettings();
      if (get().settings === settings) set({ settings: saved, ...refreshCustomLevels(saved) });
    },
  };
}
