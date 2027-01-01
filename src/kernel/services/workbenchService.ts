/**
 * Frontend Cordis `workbenchService` (ADR 0023 Phase 2).
 *
 * Wraps Qianji's right/bottom workbench state (`useWorkbenchStore`) and
 * tiling layout tree (`useWorkbenchLayoutStore`) behind a clean Cordis Service
 * without leaking raw Zustand store internals.
 */
import { Context, Service } from "@deepseek-ai/cordis";
import { STORAGE_KEYS } from "../../lib/storageKeys";
import type {
  PaneDropZone,
  WorkbenchSplitDirection,
  WorkbenchTileNode,
} from "../../lib/workbenchTiling";
import { useAppStore } from "../../store";
import { toggleWorkbenchTool, useWorkbenchLayoutStore } from "../../store/workbenchLayoutStore";
import { WorkbenchSessions } from "../../store/workbenchSessions";
import {
  matchesWorkbenchFileCwd,
  resolveWorkspaceActiveFilePath,
  useWorkbenchStore,
  type OpenFileOptions,
  type OpenWorkbenchFile,
} from "../../store/workbenchStore";
import { publishSnapshot, ServiceEmitter, trackContextEffect } from "./shared";

export type {
  OpenFileOptions,
  OpenWorkbenchFile,
  PaneDropZone,
  WorkbenchSplitDirection,
  WorkbenchTileNode,
};

declare module "@deepseek-ai/cordis" {
  interface Context {
    workbenchService: WorkbenchService;
  }
}

const MIN_WORKSPACE_PANEL_WIDTH = 268;
const MAX_WORKSPACE_PANEL_WIDTH = 1080;
const DEFAULT_WORKSPACE_PANEL_WIDTH = 596;
const MIN_BOTTOM_PANEL_HEIGHT = 140;
const MAX_BOTTOM_PANEL_HEIGHT = 560;
const DEFAULT_BOTTOM_PANEL_HEIGHT = 240;

function clampDimension(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function readStoredDimension(key: string, min: number, max: number, fallback: number): number {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? clampDimension(parsed, min, max, fallback) : fallback;
  } catch {
    return fallback;
  }
}

function writeStoredDimension(key: string, value: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // Ignore storage write errors in restricted webviews.
  }
}

export interface WorkbenchServiceSnapshot {
  readonly tiled: boolean;
  readonly sessionScope: number;
  readonly rightOpen: boolean;
  readonly rightMaximized: boolean;
  readonly workspacePanelWidth: number;
  readonly bottomOpen: boolean;
  readonly bottomPanelHeight: number;
  readonly activeBottomTab: string;
  readonly inspectorOpen: boolean;
  readonly openPanes: readonly string[];
  readonly tabOrder: readonly string[];
  readonly layoutTree: WorkbenchTileNode | null;
  readonly maximizedPaneId: string | null;
  readonly twoPaneDirection: WorkbenchSplitDirection;
  readonly fileDrawerOpen: boolean;
  readonly activeTab: string;
  readonly openFiles: readonly OpenWorkbenchFile[];
  readonly activeFilePath: string | null;
  readonly activeFile: OpenWorkbenchFile | null;
  readonly previewUrl: string;
  readonly summaryFocus: "overview" | "diagnostics";
  readonly terminalCreateNonce: number;
}

function buildWorkbenchSnapshot(
  workspacePanelWidth: number,
  bottomPanelHeight: number,
): WorkbenchServiceSnapshot {
  const wb = useWorkbenchStore.getState();
  const layout = useWorkbenchLayoutStore.getState();
  const cwd = useAppStore.getState().cwd || wb.activeFileCwd || undefined;
  const resolvedPath = resolveWorkspaceActiveFilePath(wb, cwd);
  const activeFile = resolvedPath === null
    ? null
    : wb.openFiles.find(
        (item) => item.path === resolvedPath && matchesWorkbenchFileCwd(item.cwd, cwd),
      ) ?? wb.openFiles.find((item) => item.path === resolvedPath) ?? null;

  return {
    tiled: layout.tiled,
    sessionScope: wb.sessionScope,
    rightOpen: wb.rightOpen,
    rightMaximized: wb.rightMaximized,
    workspacePanelWidth,
    bottomOpen: wb.bottomOpen,
    bottomPanelHeight,
    activeBottomTab: wb.activeBottomTab,
    inspectorOpen: layout.inspectorOpen,
    openPanes: layout.openPanes,
    tabOrder: layout.tabOrder,
    layoutTree: layout.layoutTree,
    maximizedPaneId: layout.maximizedPaneId,
    twoPaneDirection: layout.twoPaneDirection,
    fileDrawerOpen: layout.fileDrawerOpen,
    activeTab: wb.activeTab,
    openFiles: wb.openFiles,
    activeFilePath: resolvedPath,
    activeFile,
    previewUrl: wb.previewUrl,
    summaryFocus: wb.summaryFocus,
    terminalCreateNonce: wb.terminalCreateNonce,
  };
}

interface WorkbenchInternalState {
  workspacePanelWidth: number;
  bottomPanelHeight: number;
  snapshot: WorkbenchServiceSnapshot;
  readonly emitter: ServiceEmitter;
}

export class WorkbenchService extends Service {
  static provide = "workbenchService";
  private readonly internal: WorkbenchInternalState;

  constructor(ctx: Context) {
    super(ctx, "workbenchService");
    const initialRightWidth = readStoredDimension(
      STORAGE_KEYS.workspacePanelWidth,
      MIN_WORKSPACE_PANEL_WIDTH,
      MAX_WORKSPACE_PANEL_WIDTH,
      DEFAULT_WORKSPACE_PANEL_WIDTH,
    );
    const initialBottomHeight = readStoredDimension(
      STORAGE_KEYS.bottomPanelHeight,
      MIN_BOTTOM_PANEL_HEIGHT,
      MAX_BOTTOM_PANEL_HEIGHT,
      DEFAULT_BOTTOM_PANEL_HEIGHT,
    );
    this.internal = {
      workspacePanelWidth: initialRightWidth,
      bottomPanelHeight: initialBottomHeight,
      snapshot: buildWorkbenchSnapshot(initialRightWidth, initialBottomHeight),
      emitter: new ServiceEmitter("workbenchService"),
    };

    const workspace = ctx.get("workspaceService");
    const currentCwd = () => useAppStore.getState().cwd || workspace?.getSnapshot().draftWorkspace || "";
    const sessions = new WorkbenchSessions(currentCwd(), useAppStore.getState().sessionFile, initialRightWidth);
    let switching = false;
    const sync = () => {
      if (!switching) this.publish();
    };
    const switchSession = (firstSend: boolean) => {
      switching = true;
      try {
        this.internal.workspacePanelWidth = sessions.switchTo(
          currentCwd(), useAppStore.getState().sessionFile, this.internal.workspacePanelWidth, firstSend,
        );
      } finally {
        switching = false;
      }
      sync();
    };

    const offWb = useWorkbenchStore.subscribe(sync);
    const offLayout = useWorkbenchLayoutStore.subscribe(sync);
    const offApp = useAppStore.subscribe((state, prev) => {
      if (state.cwd !== prev.cwd || state.sessionFile !== prev.sessionFile) {
        switchSession(prev.sessionFile === null && state.connection !== "starting" && Boolean(prev.cwd));
      }
    });
    const offWorkspace = workspace?.subscribe(() => {
      if (!useAppStore.getState().cwd) switchSession(false);
    });

    ctx.effect(() => () => {
      offWb();
      offLayout();
      offApp();
      offWorkspace?.();
      this.internal.emitter.clear();
    });
  }

  private publish(): void {
    const next = buildWorkbenchSnapshot(
      this.internal.workspacePanelWidth,
      this.internal.bottomPanelHeight,
    );
    publishSnapshot(this.internal, next);
  }

  getSnapshot(): WorkbenchServiceSnapshot {
    return this.internal.snapshot;
  }

  subscribe(listener: () => void): () => void {
    const rawUnsub = this.internal.emitter.add(listener);
    return trackContextEffect(this.ctx, rawUnsub);
  }

  setWorkspacePanelWidth(width: number): void {
    const clamped = clampDimension(
      width,
      MIN_WORKSPACE_PANEL_WIDTH,
      MAX_WORKSPACE_PANEL_WIDTH,
      DEFAULT_WORKSPACE_PANEL_WIDTH,
    );
    if (this.internal.workspacePanelWidth === clamped) return;
    this.internal.workspacePanelWidth = clamped;
    writeStoredDimension(STORAGE_KEYS.workspacePanelWidth, clamped);
    this.publish();
  }

  setBottomPanelHeight(height: number): void {
    const clamped = clampDimension(
      height,
      MIN_BOTTOM_PANEL_HEIGHT,
      MAX_BOTTOM_PANEL_HEIGHT,
      DEFAULT_BOTTOM_PANEL_HEIGHT,
    );
    if (this.internal.bottomPanelHeight === clamped) return;
    this.internal.bottomPanelHeight = clamped;
    writeStoredDimension(STORAGE_KEYS.bottomPanelHeight, clamped);
    this.publish();
  }

  toggleTerminalShortcutPanel(): void {
    useWorkbenchLayoutStore.getState().toggleTerminalShortcutPanel();
  }

  openPane(paneId: string): void {
    useWorkbenchLayoutStore.getState().openPane(paneId);
  }

  closePane(paneId: string): void {
    useWorkbenchLayoutStore.getState().closePane(paneId);
  }

  togglePane(paneId: string): void {
    useWorkbenchLayoutStore.getState().togglePane(paneId);
  }

  searchFiles(): void {
    const layout = useWorkbenchLayoutStore.getState();
    layout.setFileDrawerOpen(true);
    layout.activateExtensionPane("files");
    useWorkbenchStore.setState({ focusFileSearch: true });
  }

  createRightTerminal(): void {
    useWorkbenchLayoutStore.getState().activateExtensionPane("terminal");
    useWorkbenchStore.setState(wb => ({ rightTerminalCreateNonce: wb.rightTerminalCreateNonce + 1 }));
  }

  toggleTool(paneId: string): void {
    toggleWorkbenchTool(paneId);
  }

  setTiled(enabled: boolean): void {
    useWorkbenchLayoutStore.getState().setTiled(enabled);
  }

  collapseRight(): void {
    const wb = useWorkbenchStore.getState();
    if (wb.rightMaximized) {
      const layout = useWorkbenchLayoutStore.getState();
      if (layout.maximizedPaneId) layout.toggleMaximizePane(layout.maximizedPaneId);
      else wb.toggleRightMaximized();
    } else wb.setRightOpen(false);
  }

  activateExtensionPane(paneId: string): void {
    useWorkbenchLayoutStore.getState().activateExtensionPane(paneId);
  }

  replacePane(fromId: string, toId: string): void {
    useWorkbenchLayoutStore.getState().replacePane(fromId, toId);
  }

  swapOrDockPanes(sourceId: string, targetId: string, zone: PaneDropZone = "swap"): void {
    useWorkbenchLayoutStore.getState().swapOrDockPanes(sourceId, targetId, zone);
  }

  setSplitNodeRatio(splitId: string, ratio: number): void {
    useWorkbenchLayoutStore.getState().setSplitNodeRatio(splitId, ratio);
  }

  setTwoPaneDirection(direction: WorkbenchSplitDirection): void {
    useWorkbenchLayoutStore.getState().setTwoPaneDirection(direction);
  }

  toggleMaximizePane(paneId: string): void {
    const layout = useWorkbenchLayoutStore.getState();
    const wb = useWorkbenchStore.getState();
    if (wb.rightMaximized && !layout.maximizedPaneId) wb.toggleRightMaximized();
    else layout.toggleMaximizePane(paneId);
  }

  toggleInspector(): void {
    const wb = useWorkbenchStore.getState();
    if (!wb.rightOpen && useWorkbenchLayoutStore.getState().inspectorOpen) {
      wb.setRightOpen(true);
    } else {
      if (wb.rightMaximized) this.collapseRight();
      useWorkbenchLayoutStore.getState().toggleInspector();
    }
  }

  setInspectorOpen(open: boolean): void {
    useWorkbenchLayoutStore.getState().setInspectorOpen(open);
  }

  toggleBottom(): void {
    useWorkbenchStore.getState().toggleBottom();
  }

  setBottomOpen(open: boolean): void {
    useWorkbenchStore.getState().setBottomOpen(open);
  }

  setActiveBottomTab(tab: string): void {
    useWorkbenchStore.getState().setActiveBottomTab(tab);
  }

  openTab(tab: string): void {
    useWorkbenchStore.getState().openTab(tab);
  }

  setRightOpen(open: boolean): void {
    useWorkbenchStore.getState().setRightOpen(open);
  }

  async openFile(path: string, options?: OpenFileOptions & { cwd?: string }): Promise<void> {
    const targetCwd = options?.cwd ?? useAppStore.getState().cwd;
    await useWorkbenchStore.getState().openFile(targetCwd, path, options);
  }

  selectFile(path: string, cwd?: string): void {
    useWorkbenchStore.getState().selectFile(path, cwd);
  }

  updateFileContent(path: string, content: string, cwd?: string): void {
    useWorkbenchStore.getState().updateFileContent(path, content, cwd);
  }

  async saveFile(path: string, cwd?: string): Promise<boolean> {
    const targetCwd = cwd ?? useAppStore.getState().cwd;
    return useWorkbenchStore.getState().saveFile(targetCwd, path);
  }

  closeFile(path: string, cwd?: string): void {
    useWorkbenchStore.getState().closeFile(path, cwd);
  }

  openLastTurnReview(): void {
    useWorkbenchStore.getState().openReview(undefined, true);
  }

  openReview(): void {
    useWorkbenchStore.getState().openReview();
  }

  openPreview(url?: string): void {
    useWorkbenchStore.getState().openPreview(url);
  }

  openSummary(focus: "overview" | "diagnostics" = "overview"): void {
    useWorkbenchStore.getState().openSummary(focus);
  }

  bumpTerminalCreateNonce(): void {
    useWorkbenchStore.getState().bumpTerminalCreateNonce();
  }

  requestNewTerminal(): void {
    useWorkbenchStore.getState().requestNewTerminal();
  }

  toggleFileDrawer(): void {
    useWorkbenchLayoutStore.getState().toggleFileDrawer();
  }

  setFileDrawerOpen(open: boolean): void {
    useWorkbenchLayoutStore.getState().setFileDrawerOpen(open);
  }
}
