/**
 * Reactive state store & notification reducer for 「千机的电脑 (Qianji's Computer)」
 * (`src/builtin-plugins/bot-mode/computer-studio/computerStudioStore.ts`).
 *
 * Models RokBot's two-part computer state:
 * 1. `box`: Bot's dedicated Linux desktop (local Docker container or remote Execution Node) + ticketed VNC URL.
 * 2. `localComputer`: User's own machine governed by `LocalToolPermission` (`ask | always | never`).
 */
import { createReactiveStore, useStoreValue } from "@qianji/client-store";
import type {
  BotComputerEventNotification,
  BotComputerSnapshot,
  BotSnapshotResult,
} from "@qianji/protocol";
import { FALLBACK_BOT_SNAPSHOT } from "../botFallbackData";
import { botDataStore } from "../botUiAtoms";

export const MIN_STUDIO_WIDTH = 380;
export const MAX_STUDIO_WIDTH = 680;
export const DEFAULT_STUDIO_WIDTH = 420;

export function clampStudioWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_STUDIO_WIDTH;
  return Math.max(MIN_STUDIO_WIDTH, Math.min(MAX_STUDIO_WIDTH, Math.round(width)));
}

export const FALLBACK_COMPUTER_STUDIO_SNAPSHOT: BotComputerSnapshot = {
  box: {
    source: "local-docker",
    state: "stopped",
    dockerAvailable: false,
    containerName: "qianji-bot-box",
    image: "qianji/bot-box:latest",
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
    capabilities: ["exec", "files"],
  },
  handoff: { status: "idle" },
};

export interface ComputerStudioUiState {
  readonly studioOpen: boolean;
  readonly studioWidth: number;
  readonly expandedDesktop: boolean;
  readonly busyAction: string | null;
  readonly feedbackMessage: string | null;
}

export const INITIAL_COMPUTER_STUDIO_UI_STATE: ComputerStudioUiState = {
  studioOpen: false,
  studioWidth: DEFAULT_STUDIO_WIDTH,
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
    ...prev,
    ...patch,
    ...(patch.studioWidth !== undefined ? { studioWidth: clampStudioWidth(patch.studioWidth) } : {}),
  }));
}

export function openComputerStudio(): void {
  patchComputerStudioUi({ studioOpen: true });
}

export function closeComputerStudio(): void {
  patchComputerStudioUi({ studioOpen: false, expandedDesktop: false });
}

export function toggleComputerStudio(): void {
  const cur = computerStudioUiStore.get().studioOpen;
  patchComputerStudioUi({ studioOpen: !cur, ...(cur ? { expandedDesktop: false } : {}) });
}

export function applyComputerStudioSnapshot(next: BotComputerSnapshot): void {
  if (!next || typeof next !== "object" || !next.box) return;
  computerStudioSnapshotStore.set(next);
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
  if (event.kind === "handoff") {
    computerStudioSnapshotStore.set((prev) => ({
      ...prev,
      handoff: event.handoff,
    }));
    return;
  }
  if (event.kind === "setupProgress") {
    computerStudioSnapshotStore.set((prev) => ({
      ...prev,
      setup: event.setup,
    }));
  }
}

export function resetComputerStudioStores(): void {
  computerStudioSnapshotStore.set(FALLBACK_COMPUTER_STUDIO_SNAPSHOT);
  computerStudioUiStore.set(INITIAL_COMPUTER_STUDIO_UI_STATE);
}

// Automatically mirror `computerStudio` payloads embedded inside `botDataStore` snapshots.
botDataStore.subscribe(() => {
  syncComputerStudioFromBotSnapshot(botDataStore.get());
});
