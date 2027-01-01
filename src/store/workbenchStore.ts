import { create } from "zustand";
import type { WorkbenchOpenNotification } from "@qianji/protocol";
import { harnessRuntimes } from "../lib/harnessRuntime";
import { hasPluginBottomTab } from "../kernel/runtime/featureSlotQueries";
import {
  createWorkbenchFileActions,
  matchesWorkbenchFileCwd,
  previewKindForPath,
  resolveWorkspaceActiveFilePath,
  resolveWorkspacePreviewUrl,
  type OpenFileOptions,
  type OpenWorkbenchFile,
  type WorkbenchFileActions,
  type WorkbenchFileViewMode,
  type WorkbenchPreviewKind,
} from "./workbenchFileBuffers";

export {
  matchesWorkbenchFileCwd,
  previewKindForPath,
  resolveWorkspaceActiveFilePath,
  resolveWorkspacePreviewUrl,
  type OpenFileOptions,
  type OpenWorkbenchFile,
  type WorkbenchFileViewMode,
  type WorkbenchPreviewKind,
};

function normalizeWorkbenchTabId(tab: string): string {
  const trimmed = tab.trim();
  if (trimmed === "code") return "editor";
  return trimmed || "files";
}

export interface WorkbenchState extends WorkbenchFileActions {
  /** Stable across a draft's first send. Used to isolate running terminals and editor buffers. */
  sessionScope: number;
  parkFiles: () => () => WorkbenchState;
  rightOpen: boolean;
  rightMaximized: boolean;
  activeTab: string;
  openFiles: OpenWorkbenchFile[];
  activeFilePath: string | null;
  activeFileCwd: string | null;
  activeFilePathByWorkspace: Record<string, string | null>;
  previewUrl: string;
  reviewFocus: { path: string | null; lastTurn?: boolean; session?: boolean } | null;
  summaryFocus: "overview" | "diagnostics";
  bottomOpen: boolean;
  activeBottomTab: string;
  terminalCreateNonce: number;
  rightTerminalCreateNonce: number;
  focusFileSearch: boolean;

  toggleRight: () => void;
  setRightOpen: (open: boolean) => void;
  toggleRightMaximized: () => void;
  openTab: (tab: string) => void;
  openFilesTab: () => void;
  openReview: (path?: string, lastTurn?: boolean, session?: boolean) => void;
  openPreview: (url?: string) => void;
  setPreviewUrl: (url: string) => void;
  openSummary: (focus?: "overview" | "diagnostics") => void;
  openSideChat: () => void;
  toggleBottom: () => void;
  setBottomOpen: (open: boolean) => void;
  openBottomTerminal: () => void;
  requestNewTerminal: () => void;
  bumpTerminalCreateNonce: () => void;
  setActiveBottomTab: (tab: string) => void;
  resetForTest: () => void;
}

const initialState = {
  rightOpen: false,
  rightMaximized: false,
  activeTab: "summary",
  openFiles: [] as OpenWorkbenchFile[],
  activeFilePath: null as string | null,
  activeFileCwd: null as string | null,
  activeFilePathByWorkspace: {} as Record<string, string | null>,
  previewUrl: "",
  reviewFocus: null,
  summaryFocus: "overview" as "overview" | "diagnostics",
  bottomOpen: false,
  activeBottomTab: "terminal",
  terminalCreateNonce: 0,
  rightTerminalCreateNonce: 0,
  focusFileSearch: false,
};

let nextSessionScope = 0;

// A read or save can finish after the user switches chats. Keep its setter bound
// to the original editor, even if both chats have a file with the same path.
export function createSessionBuffers(): WorkbenchFileActions & Pick<WorkbenchState, "sessionScope" | "parkFiles"> {
  let parked: WorkbenchState | undefined;
  const files = createWorkbenchFileActions<WorkbenchState>(
    (update) => {
      if (!parked) useWorkbenchStore.setState(update);
      else parked = { ...parked, ...(typeof update === "function" ? update(parked) : update) };
    },
    () => parked ?? useWorkbenchStore.getState(),
  );
  return {
    ...files,
    sessionScope: ++nextSessionScope,
    parkFiles() {
      parked = useWorkbenchStore.getState();
      return (): WorkbenchState => {
        const snapshot = parked ?? useWorkbenchStore.getState();
        parked = undefined;
        return snapshot;
      };
    },
  };
}

export const useWorkbenchStore = create<WorkbenchState>((set) => ({
  ...initialState,
  ...createSessionBuffers(),

  toggleRight: () => set((state) => ({
    rightOpen: !state.rightOpen,
    rightMaximized: state.rightOpen ? false : state.rightMaximized,
  })),

  setRightOpen: (open) => set((state) => ({
    rightOpen: open,
    rightMaximized: open ? state.rightMaximized : false,
  })),

  toggleRightMaximized: () => set((state) => ({
    rightOpen: true,
    rightMaximized: !state.rightMaximized,
  })),

  openTab: (tab) => set({ rightOpen: true, activeTab: normalizeWorkbenchTabId(tab) }),

  openFilesTab: () => set({ rightOpen: true, activeTab: "files" }),

  openReview: (path, lastTurn, session) => set({ rightOpen: true, activeTab: "review", reviewFocus: { path: path ?? null, lastTurn, session } }),
  openPreview: (url) => set((state) => ({ rightOpen: true, activeTab: "preview", previewUrl: url !== undefined ? url : state.previewUrl })),
  setPreviewUrl: (url) => set({ previewUrl: url }),
  openSummary: (focus = "overview") => set({ rightOpen: true, activeTab: "summary", summaryFocus: focus }),
  openSideChat: () => set({ rightOpen: true, activeTab: "side-chat" }),
  toggleBottom: () => set((state) => ({ bottomOpen: !state.bottomOpen })),
  setBottomOpen: (open) => set({ bottomOpen: open }),
  openBottomTerminal: () => set({ bottomOpen: true, activeBottomTab: "terminal" }),
  requestNewTerminal: () => set((state) => ({ bottomOpen: true, activeBottomTab: "terminal", terminalCreateNonce: state.terminalCreateNonce + 1 })),
  bumpTerminalCreateNonce: () => set((state) => ({ terminalCreateNonce: state.terminalCreateNonce + 1 })),
  setActiveBottomTab: (tab) => set({ bottomOpen: true, activeBottomTab: tab }),
  resetForTest: () => set({ ...initialState }),
}));

/** Apply a `workbench/open` notification from the Host (`sidebar_open` tool / `workbench.open` RPC). */
export function applyWorkbenchOpenNotification(
  payload: WorkbenchOpenNotification,
  fallbackCwd: string,
): void {
  const store = useWorkbenchStore.getState();
  const targetCwd = payload.cwd || fallbackCwd;
  switch (payload.target) {
    case "terminal":
      store.openBottomTerminal();
      break;
    case "files":
      store.openFilesTab();
      break;
    case "editor":
    case "code":
      if (payload.path && targetCwd) {
        void store.openFile(targetCwd, payload.path, {
          line: payload.line,
          endLine: payload.endLine,
        });
      } else {
        store.openTab("editor");
      }
      break;
    case "review":
      store.openReview();
      break;
    case "preview":
      store.openPreview(payload.url);
      break;
    case "summary":
      store.openSummary("overview");
      break;
    case "side-chat":
      store.openSideChat();
      break;
    default: {
      const targetId = payload.target?.trim();
      if (targetId) {
        if (hasPluginBottomTab(targetId)) {
          store.setActiveBottomTab(targetId);
        } else {
          store.openTab(targetId);
        }
      }
      break;
    }
  }
}

export function bindWorkbenchNotifications(getContext: () => { cwd: string }): () => void {
  return harnessRuntimes.onNotification("workbench/open", (params) => {
    if (!params || typeof params !== "object") return;
    applyWorkbenchOpenNotification(params, getContext().cwd);
  });
}
