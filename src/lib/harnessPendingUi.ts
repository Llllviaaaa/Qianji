/**
 * Fetches and routes Host `ui.pending` requests back into frontend runtimes
 * across session switches, isolated panes, and WebSocket reconnects.
 */
import type { UiPendingResult } from "@qianji/protocol";
import type { ExtensionUIRequest } from "../types";
import { uiRequestEvent } from "./harnessPayloads";
import type { TranscriptEvent } from "./transcript";

export interface PendingUiRouteEntry {
  readonly sessionId?: string;
  readonly request: ExtensionUIRequest;
}

export interface PendingUiTargetRuntime {
  readonly id: string;
  readonly streaming: boolean;
}

export async function fetchPendingUiEvents(
  call: <T>(method: string, params?: Record<string, unknown>) => Promise<T>,
): Promise<PendingUiRouteEntry[]> {
  try {
    const result = await call<UiPendingResult>("ui.pending");
    const rawList = Array.isArray(result?.requests) ? result.requests : [];
    const entries: PendingUiRouteEntry[] = [];
    for (const item of rawList) {
      const event = uiRequestEvent(item);
      if (event === undefined || event.method === "notify") continue;
      entries.push({
        ...(item.sessionId === undefined ? {} : { sessionId: item.sessionId }),
        request: event,
      });
    }
    return entries;
  } catch {
    return [];
  }
}

export function routePendingUiEvents(
  entries: readonly PendingUiRouteEntry[],
  options: {
    readonly targetRuntimeId?: string;
    readonly runtimesOf: (sessionId: string | undefined) => readonly PendingUiTargetRuntime[];
    readonly getFallbackRuntime: () => PendingUiTargetRuntime | undefined;
    readonly emit: (runtimeId: string, events: TranscriptEvent[]) => void;
  },
): void {
  const { targetRuntimeId, runtimesOf, getFallbackRuntime, emit } = options;
  for (const entry of entries) {
    const directTargets = runtimesOf(entry.sessionId);
    if (directTargets.length > 0) {
      for (const runtime of directTargets) {
        if (targetRuntimeId !== undefined && runtime.id !== targetRuntimeId) continue;
        emit(runtime.id, [{ type: "ui-request", request: entry.request }]);
      }
      continue;
    }

    // Subagent sessions have no dedicated frontend Runtime: route only to a
    // currently streaming fallback runtime so idle/new-task views never hijack
    // another background session's approval dialog.
    const fallback = getFallbackRuntime();
    if (fallback === undefined || !fallback.streaming) continue;
    if (targetRuntimeId !== undefined && fallback.id !== targetRuntimeId) continue;
    emit(fallback.id, [{ type: "ui-request", request: entry.request }]);
  }
}
