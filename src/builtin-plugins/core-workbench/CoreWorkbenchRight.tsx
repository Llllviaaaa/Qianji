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

const DEFAULT_RIGHT_WIDTH = 460;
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
  const maxAllowedWidth = maxRightWidth(surfaceWidth);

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
  const isFloatingInspector = !fullMaximized && inspectorOpen && tileLayout.hasHorizontalSplit;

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
        : tileLayout.hasHorizontalSplit
          ? "floating"
          : "docked";

  const maxSoleAllowed = Math.min(MAX_SOLE_WIDTH, maxAllowedWidth);
  const clampSoleWidth = useCallback((width: number) => clampWidth(width, maxSoleAllowed), [maxSoleAllowed]);
  const effectiveWidth =
    inspectorMode === "sole"
      ? clampSoleWidth(soleWidth)
      : tileLayout.hasHorizontalSplit
        ? Math.min(maxAllowedWidth, Math.max(panelWidth, 780))
        : inspectorMode === "docked"
          ? Math.min(maxAllowedWidth, Math.max(panelWidth, 720))
          : clampWidth(panelWidth, maxAllowedWidth);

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

  if (!rightOpen || (!inspectorOpen && activePanes.length === 0)) return null;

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
      {!fullMaximized && (
        <div
          className="pid-right-resizer"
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
              else setPanelWidth((prev) => clampWidth(prev + step, maxAllowedWidth));
            } else if (event.key === "ArrowRight") {
              event.preventDefault();
              if (inspectorMode === "sole") setSoleWidth((prev) => clampSoleWidth(prev - step));
              else setPanelWidth((prev) => clampWidth(prev - step, maxAllowedWidth));
            }
          }}
        />
      )}
      <aside
        ref={measureSurface}
        className={`pid-right-workbench is-mode-${inspectorMode}${fullMaximized ? " maximized" : ""}`}
        data-core-workbench="right"
        data-rightbar-col=""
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
          <WorkSurfaceWidth.Provider value={surfaceWidth}>
            {renderSlot("workbench.tilingGrid", {
              cwd,
              sessionFile,
              openPanes: activePanes,
              maximizedPaneId,
            })}
          </WorkSurfaceWidth.Provider>
        </div>
      </aside>
    </>
  );
}
