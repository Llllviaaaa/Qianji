/**
 * Built-in right workbench container registered on `shell.workbench.right`
 * (`src/builtin-plugins/core-workbench/CoreWorkbenchRight.tsx`, ADR 0023).
 *
 * Delegates tiling grid rendering to `workbench.tilingGrid` and inspector
 * sections to `workbench.inspector.sections` with zero hardcoded feature gates.
 */
import {
  useCallback,
  useEffect,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from "react";
import { SlidersHorizontal, X } from "lucide-react";
import {
  useFrontendService,
  useNavigationState,
  useSessionState,
  useThemeState,
  useWorkbenchState,
  useWorkspaceState,
} from "@qianji/client";
import type {
  CoreWorkbenchRightProps,
  SlotComponentProps,
} from "@qianji/client-slots";
import {
  buildEffectiveTree,
  computeTileLayout,
  filterRegisteredPanes,
  maxRightWidth,
  MIN_RIGHT_WIDTH,
  WorkSurfaceWidth,
  useSlotRegistryVersion,
} from "./tilingHelpers";
import { useElementWidth } from "./useElementWidth";
import { usePointerDrag } from "./usePointerDrag";

export { CoreWorkbenchTilingGrid } from "./CoreWorkbenchTilingGrid";

const DEFAULT_RIGHT_WIDTH = 596;
const DEFAULT_SOLE_WIDTH = 284;
const MAX_SOLE_WIDTH = 480;

/** The nearest ancestor with a box of its own; slot wrappers use `display: contents`. */
function layoutParent(node: HTMLElement): HTMLElement | null {
  // Without a styling engine (unit tests) there is nothing to measure.
  if (typeof getComputedStyle !== "function") return null;
  let parent = node.parentElement;
  while (parent !== null && getComputedStyle(parent).display === "contents") parent = parent.parentElement;
  return parent;
}

function clampWidth(width: number, max: number): number {
  return Math.min(max, Math.max(MIN_RIGHT_WIDTH, Math.round(width)));
}

/** Right workbench shell registered on `shell.workbench.right`. */
export function CoreWorkbenchRight({
  cwd: propCwd,
  sessionFile: propSessionFile,
  open: propOpen,
  maximized: propMaximized,
  renderSlot,
  ctx,
}: SlotComponentProps<CoreWorkbenchRightProps, "session-maybe">): ReactElement | null {
  const workbench = useWorkbenchState(ctx);
  const workspace = useWorkspaceState(ctx);
  const session = useSessionState(ctx);
  const theme = useThemeState(ctx);
  const navigation = useNavigationState(ctx);
  const workbenchService = useFrontendService("workbenchService", ctx);
  const registry = ctx?.get("slots")?.registry;
  useSlotRegistryVersion(registry);

  const layoutScale = theme?.resolvedScale ?? 1;
  const [fallbackWidth, setFallbackWidth] = useState(DEFAULT_RIGHT_WIDTH);
  const [soleWidth, setSoleWidth] = useState(DEFAULT_SOLE_WIDTH);
  const panelWidth = workbench?.workspacePanelWidth ?? fallbackWidth;
  const setPanelWidth = useCallback(
    (next: number | ((prev: number) => number)) => {
      const current = workbenchService?.getSnapshot().workspacePanelWidth ?? panelWidth;
      const target = typeof next === "function" ? next(current) : next;
      if (workbenchService !== undefined) {
        workbenchService.setWorkspacePanelWidth(target);
      } else {
        setFallbackWidth(target);
      }
    },
    [panelWidth, workbenchService],
  );
  const startDrag = usePointerDrag();
  // The workbench shares its parent with the conversation, so that is the space to divide.
  const [surface, setSurface] = useState<HTMLElement | null>(null);
  const measureSurface = useCallback(
    (node: HTMLElement | null) => setSurface(node === null ? null : layoutParent(node)),
    [],
  );
  const surfaceWidth = useElementWidth(surface);
  const overlay = !workbench?.tiled && surfaceWidth > 0 && surfaceWidth < 900;
  const maxAllowedWidth = overlay ? Math.max(MIN_RIGHT_WIDTH, surfaceWidth - 12) : maxRightWidth(surfaceWidth);
  // Leave room for the composer by default. A deliberate resize can use the full range.
  const preferredWidth = !workbench?.tiled && !overlay && surfaceWidth && panelWidth === DEFAULT_RIGHT_WIDTH
    ? Math.min(panelWidth, surfaceWidth - 426) : panelWidth;

  const rightOpen = propOpen ?? workbench?.rightOpen ?? false;
  const rightMaximized = propMaximized ?? workbench?.rightMaximized ?? false;
  const inspectorOpen = workbench?.inspectorOpen ?? false;
  const maximizedPaneId = workbench?.maximizedPaneId ?? null;
  const cwd = propCwd ?? workspace?.cwd ?? "";
  const sessionFile = propSessionFile !== undefined ? propSessionFile : (session?.sessionFile ?? null);

  const activePanes = filterRegisteredPanes(
    workbench?.openPanes ?? [],
    registry,
  );
  const effectiveTree = buildEffectiveTree(workbench?.layoutTree ?? null, activePanes);
  const tileLayout = computeTileLayout(effectiveTree);
  const isPaneMaximized = maximizedPaneId !== null && activePanes.includes(maximizedPaneId);
  const fullMaximized = rightMaximized || isPaneMaximized;
  const horizontal = workbench?.tiled && tileLayout.hasHorizontalSplit;
  const isFloatingInspector = rightOpen && !fullMaximized && inspectorOpen && activePanes.length > 0 &&
    (horizontal || overlay || !workbench?.tiled);
  const visible = rightOpen && (inspectorOpen || activePanes.length > 0);
  const [visitedPersistentPane, setVisitedPersistentPane] = useState(false);
  if (!visitedPersistentPane && activePanes.some(id => id === "terminal" || id === "side-chat")) setVisitedPersistentPane(true);

  useEffect(() => {
    if (!visible || isFloatingInspector || navigation?.settingsOpen || navigation?.hubView ||
      navigation?.shellMode === "bot" || !workbenchService) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing ||
        event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      if (event.target instanceof Element &&
        event.target.closest('.xterm, .cm-editor, [role="dialog"], [role="menu"], [data-contain-focus]')) return;
      if (document.querySelector('dialog[open], [aria-modal="true"], [popover]:popover-open')) return;
      event.preventDefault();
      workbenchService.collapseRight();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [visible, isFloatingInspector, navigation?.settingsOpen, navigation?.hubView, navigation?.shellMode, workbenchService]);

  useEffect(() => {
    if (!isFloatingInspector || workbenchService === undefined) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target !== null && target.closest(".pid-wb-inspector-popover, .pid-wb-topbar-controls") !== null) return;
      workbenchService.setInspectorOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      workbenchService.setInspectorOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isFloatingInspector, workbenchService]);

  const inspectorMode = fullMaximized
    ? "closed"
    : !inspectorOpen
      ? "closed"
      : activePanes.length === 0
        ? "sole"
        : isFloatingInspector
          ? "floating"
          : "docked";

  const maxSoleAllowed = Math.min(MAX_SOLE_WIDTH, maxAllowedWidth);
  const clampSoleWidth = useCallback((width: number) => clampWidth(width, maxSoleAllowed), [maxSoleAllowed]);
  const effectiveWidth =
    inspectorMode === "sole"
      ? clampSoleWidth(soleWidth)
      : horizontal
        ? Math.min(maxAllowedWidth, Math.max(panelWidth, 780))
        : inspectorMode === "docked"
          ? Math.min(maxAllowedWidth, Math.max(panelWidth, 720))
          : clampWidth(preferredWidth, maxAllowedWidth);

  const beginWidthResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const startX = event.clientX;
    const startWidth = effectiveWidth;
    const scale = layoutScale > 0 ? layoutScale : 1;
    const resizingSole = inspectorMode === "sole";
    startDrag(event, "workspace-is-resizing", (moveEvent) => {
      const next = startWidth + (startX - moveEvent.clientX) / scale;
      if (resizingSole) {
        setSoleWidth(clampSoleWidth(next));
      } else {
        setPanelWidth(clampWidth(next, maxAllowedWidth));
      }
    });
  };

  // Keep the PTY host mounted while a different conversation or a collapsed rail is on screen.
  if (!visible && activePanes.length === 0 && !visitedPersistentPane) return null;

  const renderInspector = (): ReactElement => (
    <div className="pid-wb-pane pid-wb-inspector-pane">
      <header className="pid-wb-inspector-header">
        <span className="pid-wb-pane-title-group">
          <SlidersHorizontal size={13} strokeWidth={1.75} className="pid-wb-pane-glyph" aria-hidden="true" />
          <span className="pid-wb-pane-title">环境与上下文</span>
        </span>
        <button
          type="button"
          className="pid-wb-icon-btn small"
          title="关闭环境与上下文栏"
          aria-label="关闭环境与上下文栏"
          onClick={() => workbenchService?.setInspectorOpen(false)}
        >
          <X size={13} />
        </button>
      </header>
      <div className="pid-wb-scroll pid-wb-inspector-scroll">
        {renderSlot("workbench.inspector.sections", { cwd, sessionFile })}
      </div>
    </div>
  );

  return (
    <>
      {visible && !fullMaximized && overlay && (
        <button type="button" className="qj-workbench-scrim" aria-label="返回主对话"
          onClick={() => workbenchService?.setRightOpen(false)} />
      )}
      {visible && !fullMaximized && (
        <div
          className={`pid-right-resizer${overlay ? " is-overlay" : ""}`}
          style={overlay ? { right: effectiveWidth - 2 } : undefined}
          role="separator"
          aria-orientation="vertical"
          aria-label="调整右侧工作台宽度"
          title="拖拽调整宽度（双击恢复默认）"
          aria-valuemin={MIN_RIGHT_WIDTH}
          aria-valuemax={inspectorMode === "sole" ? maxSoleAllowed : maxAllowedWidth}
          aria-valuenow={effectiveWidth}
          tabIndex={0}
          onPointerDown={beginWidthResize}
          onDoubleClick={() => {
            if (inspectorMode === "sole") {
              setSoleWidth(DEFAULT_SOLE_WIDTH);
            } else {
              setPanelWidth(DEFAULT_RIGHT_WIDTH);
            }
          }}
          onKeyDown={(event) => {
            const step = event.shiftKey ? 48 : 16;
            if (event.key === "ArrowLeft") {
              event.preventDefault();
              if (inspectorMode === "sole") setSoleWidth((prev) => clampSoleWidth(prev + step));
              else setPanelWidth(clampWidth(effectiveWidth + step, maxAllowedWidth));
            } else if (event.key === "ArrowRight") {
              event.preventDefault();
              if (inspectorMode === "sole") setSoleWidth((prev) => clampSoleWidth(prev - step));
              else setPanelWidth(clampWidth(effectiveWidth - step, maxAllowedWidth));
            }
          }}
        />
      )}
      <aside
        ref={measureSurface}
        className={`pid-right-workbench is-mode-${inspectorMode}${fullMaximized && visible ? " maximized" : ""}${overlay && !fullMaximized ? " is-overlay" : ""}`}
        hidden={!visible}
        data-core-workbench="right"
        data-rightbar-col={visible ? "" : undefined}
        style={fullMaximized ? undefined : { width: `${effectiveWidth}px` }}
        aria-label="右侧工作台"
      >
        {inspectorMode === "floating" && (
          <div className="pid-wb-inspector-popover" role="region" aria-label="环境与上下文检查器">
            {renderInspector()}
          </div>
        )}
        <div className="pid-wb-stage">
          {inspectorMode === "sole" && <div className="pid-wb-inspector-sole">{renderInspector()}</div>}
          {inspectorMode === "docked" && (
            <div className="pid-wb-inspector-docked" aria-label="环境与上下文检查器">
              {renderInspector()}
            </div>
          )}
          <div className="qj-workbench-deck" hidden={!activePanes.length}>
          <WorkSurfaceWidth.Provider value={surfaceWidth}>
            {renderSlot("workbench.tilingGrid", {
              cwd,
              sessionFile,
              openPanes: activePanes,
              maximizedPaneId,
            })}
          </WorkSurfaceWidth.Provider>
          </div>
        </div>
      </aside>
    </>
  );
}
