/**
 * Reactive state store & notification reducer for 「千机的电脑 (Qianji's Computer)」
 * (`src/builtin-plugins/bot-mode/computer-studio/computerStudioStore.ts`).
 *
 * Models the two-part remote desktop & local computer state:
 * 1. `box`: Optional Remote Desktop (`ExecutionNode`) + ticketed VNC URL.
 * 2. `localComputer`: User's own machine governed by `LocalSandboxMode` (`sandboxed | unsandboxed`)
 *    and `LocalToolPermission` (`ask | always | never`).
 */
import { createReactiveStore, useStoreValue } from "@qianji/client-store";
import type {
  BotComputerEventNotification,
  BotComputerSnapshot,
  BotSnapshotResult,
} from "@qianji/protocol";
import { FALLBACK_BOT_SNAPSHOT } from "../botFallbackData";
import { botDataStore } from "../botUiAtoms";
import { featuresOf, withoutLiveView } from "../botFeatures";

export function isRemoteDesktopMode(
  botSnap: Pick<BotSnapshotResult, "virtualServer">,
  studioSnap: Pick<BotComputerSnapshot, "box" | "executionNode">,
): boolean {
  return (
    botSnap.virtualServer.mode === "remote" ||
    studioSnap.executionNode.enabled ||
    studioSnap.box.source === "execution-node"
  );
}

export const FALLBACK_COMPUTER_STUDIO_SNAPSHOT: BotComputerSnapshot = {
  box: {
    source: "none",
    state: "stopped",
    containerName: "",
    image: "",
    desktopReady: false,
    services: { exec: false, windows: false, desktop: false },
    vncUrl: null,
  },
  executionNode: {
    enabled: false,
    name: "Bot computer",
    url: "",
    privateNetwork: false,
    hasToken: false,
    revision: "",
    applied: true,
    activeName: null,
  },
  localComputer: {
    machineId: "local",
    label: "This Computer",
    platform: "win32",
    connected: true,
    workspaceRoot: "/workspace",
    permission: "ask",
    sandboxMode: "sandboxed",
    capabilities: ["exec", "files"],
  },
  handoff: { status: "idle" },
};

export interface ComputerStudioUiState {
  readonly expandedDesktop: boolean;
  readonly busyAction: string | null;
  readonly feedbackMessage: string | null;
}

export const INITIAL_COMPUTER_STUDIO_UI_STATE: ComputerStudioUiState = {
  expandedDesktop: false,
  busyAction: null,
  feedbackMessage: null,
};

export const computerStudioSnapshotStore = createReactiveStore<BotComputerSnapshot>(
  FALLBACK_COMPUTER_STUDIO_SNAPSHOT,
);
export const computerStudioUiStore = createReactiveStore<ComputerStudioUiState>(
  INITIAL_COMPUTER_STUDIO_UI_STATE,
);

export function useComputerStudioSnapshot(): BotComputerSnapshot {
  return useStoreValue(computerStudioSnapshotStore);
}

export function useComputerStudioUi(): ComputerStudioUiState {
  return useStoreValue(computerStudioUiStore);
}

export function patchComputerStudioUi(patch: Partial<ComputerStudioUiState>): void {
  computerStudioUiStore.set((prev) => ({
    ...prev, ...patch,
    ...(!featuresOf(botDataStore.get()).liveView ? { expandedDesktop: false } : {}),
  }));
}

export function applyComputerStudioSnapshot(next: BotComputerSnapshot): void {
  if (!next || typeof next !== "object" || !next.box) return;
  computerStudioSnapshotStore.set(featuresOf(botDataStore.get()).liveView ? next : withoutLiveView(next));
}

export function syncComputerStudioFromBotSnapshot(snap: BotSnapshotResult | null | undefined): void {
  if (!snap) return;
  if (snap === FALLBACK_BOT_SNAPSHOT) {
    computerStudioSnapshotStore.set(FALLBACK_COMPUTER_STUDIO_SNAPSHOT);
    return;
  }
  const embedded = snap.computerStudio ?? snap.virtualServer.computerStudio;
  if (embedded !== undefined && embedded.box !== undefined) {
    applyComputerStudioSnapshot(embedded);
  }
}

export function applyComputerEventNotification(event: BotComputerEventNotification): void {
  if (!event || typeof event !== "object" || !("kind" in event)) return;
  if (event.kind === "snapshot") {
    applyComputerStudioSnapshot(event.snapshot);
    return;
  }
  if (event.kind === "handoff" && featuresOf(botDataStore.get()).liveView) {
    computerStudioSnapshotStore.set((prev) => ({
      ...prev,
      handoff: event.handoff,
    }));
  }
}

export function resetComputerStudioStores(): void {
  computerStudioSnapshotStore.set(FALLBACK_COMPUTER_STUDIO_SNAPSHOT);
  computerStudioUiStore.set(INITIAL_COMPUTER_STUDIO_UI_STATE);
}

// Automatically mirror `computerStudio` payloads embedded inside `botDataStore` snapshots.
botDataStore.subscribe(() => {
  const snapshot = botDataStore.get();
  syncComputerStudioFromBotSnapshot(snapshot);
  if (!featuresOf(snapshot).liveView) {
    const current = computerStudioSnapshotStore.get();
    if (current.box.vncUrl || current.box.desktopReady || current.latestScreenshotBase64 || current.handoff.status !== "idle") {
      computerStudioSnapshotStore.set(withoutLiveView(current));
    }
    const ui = computerStudioUiStore.get();
    if (ui.expandedDesktop || ui.busyAction === "handoff") {
      patchComputerStudioUi({ expandedDesktop: false, ...(ui.busyAction === "handoff" ? { busyAction: null } : {}) });
    }
  }
});
