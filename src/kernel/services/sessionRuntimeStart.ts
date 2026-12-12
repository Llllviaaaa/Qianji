import { sameLocalPath } from "@qianji/protocol";
import type { HarnessRuntimes } from "../../lib/harnessRuntime";
import { useAppStore } from "../../store";
import type { ModelInfo } from "../../types";
import type { RetainSessionOptions, SessionHandleSnapshot } from "./sessionHandleBase";

export function pickFallbackModel(explicit: ModelInfo | null, available: readonly ModelInfo[], isBot: boolean): ModelInfo | null {
  if (explicit !== null) return explicit;
  if (!isBot) {
    const app = useAppStore.getState();
    if (app.model !== null) return app.model;
    const prefProvider = app.settings?.provider?.trim() ?? "";
    const prefModel = app.settings?.model?.trim() ?? "";
    if (prefProvider !== "" && prefModel !== "") {
      const matched = available.find((m) => m.provider === prefProvider && m.id === prefModel);
      if (matched !== undefined) return matched;
    }
  }
  return available[0] ?? null;
}

/**
 * Load a pooled runtime before exposing it to any composer. A temporary fork
 * inherits model context, but its visible transcript starts at the fork boundary.
 */
export async function initializeSessionRuntime(
  runtimes: HarnessRuntimes,
  runtimeId: string,
  snapshot: SessionHandleSnapshot,
  options: RetainSessionOptions,
  isBot: boolean,
  takeDesiredModel: () => ModelInfo | null,
): Promise<Partial<SessionHandleSnapshot>> {
  const parent = options.parentSessionFile;
  const state = await runtimes.state(runtimeId).catch(() => null);
  const file = state?.sessionFile ?? runtimes.sessionFileOf(runtimeId);
  if (parent && (!file || sameLocalPath(file, parent))) {
    throw new Error("无法创建独立的侧边聊天会话");
  }
  const permission = runtimes.setPermission(runtimeId, {
    permission: snapshot.permissionMode,
    agentMode: snapshot.agentMode,
  });
  // A side chat must never accept input before its read-only policy is installed.
  if (parent) await permission;
  else await permission.catch(() => undefined);
  const [models, commands, messages] = await Promise.all([
    runtimes.models().catch(() => snapshot.availableModels),
    runtimes.commands(snapshot.cwd).catch(() => snapshot.commands),
    !parent && snapshot.messages.length === 0
      ? runtimes.messages(runtimeId).catch(() => snapshot.messages)
      : Promise.resolve(snapshot.messages),
  ]);
  let model = state?.model ?? null;
  const desired = takeDesiredModel() ?? (model === null ? pickFallbackModel(snapshot.model, models, isBot) : null);
  if (desired && (model?.id !== desired.id || model.provider !== desired.provider)) {
    model = await runtimes.setModel(runtimeId, desired.provider, desired.id).catch(() => model ?? desired);
  }
  let thinkingLevel = state?.thinkingLevel ?? snapshot.thinkingLevel;
  if (parent && options.thinkingLevel && options.thinkingLevel !== thinkingLevel) {
    const level = options.thinkingLevel;
    await runtimes.setThinkingLevel(runtimeId, level).then(() => { thinkingLevel = level; }).catch(() => undefined);
  }
  return {
    runtimeId,
    sessionFile: file ?? snapshot.sessionFile,
    sessionId: state?.sessionId ?? snapshot.sessionId,
    sessionName: state?.sessionName ?? snapshot.sessionName,
    messages,
    isStreaming: state?.isStreaming === true || snapshot.isStreaming,
    isCompacting: state?.isCompacting === true || snapshot.isCompacting,
    model,
    thinkingLevel,
    availableModels: models,
    availableThinkingLevels: runtimes.thinkingLevels(model),
    commands,
    phase: "ready",
    error: null,
  };
}
