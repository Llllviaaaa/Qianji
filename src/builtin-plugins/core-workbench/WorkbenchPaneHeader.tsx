/**
 * Grounded 36px tile header with leading pane glyph and in-place quick pane switcher
 * (`src/builtin-plugins/core-workbench/WorkbenchPaneHeader.tsx`, ADR 0023).
 */
import {
  useEffect,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from "react";
import {
  Check,
  ChevronDown,
  Columns2,
  FileCode2,
  GitCompareArrows,
  Globe,
  Hexagon,
  Layers,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelRight,
  Plus,
  Puzzle,
  RefreshCw,
  Rows2,
  SquareTerminal,
  X,
} from "lucide-react";
import type { WorkbenchService, WorkbenchSplitDirection } from "@qianji/client";
import type { AvailableWorkbenchPaneItem } from "./tilingHelpers";

export function renderWorkbenchPaneGlyph(paneId: string, size = 13.5): ReactElement {
  switch (paneId) {
    case "files":
    case "editor":
    case "code":
      return <FileCode2 size={size} strokeWidth={1.75} className="pid-wb-pane-glyph" aria-hidden="true" />;
    case "review":
      return <GitCompareArrows size={size} strokeWidth={1.75} className="pid-wb-pane-glyph" aria-hidden="true" />;
    case "terminal":
      return <SquareTerminal size={size} strokeWidth={1.75} className="pid-wb-pane-glyph" aria-hidden="true" />;
    case "side-chat":
      return <MessageSquare size={size} strokeWidth={1.75} className="pid-wb-pane-glyph" aria-hidden="true" />;
    case "intelligent-ui-canvas":
      return <Layers size={size} strokeWidth={1.75} className="pid-wb-pane-glyph" aria-hidden="true" />;
    case "swarm":
      return <Hexagon size={size} strokeWidth={1.75} className="pid-wb-pane-glyph" aria-hidden="true" />;
    case "preview":
      return <Globe size={size} strokeWidth={1.75} className="pid-wb-pane-glyph" aria-hidden="true" />;
    default:
      return <Puzzle size={size} strokeWidth={1.75} className="pid-wb-pane-glyph" aria-hidden="true" />;
  }
}

export interface WorkbenchPaneHeaderProps {
  readonly paneId: string;
  readonly title: string;
  readonly activePanes: readonly string[];
  readonly availablePanes: readonly AvailableWorkbenchPaneItem[];
  readonly reviewCount: number;
  readonly isGitRepository: boolean;
  readonly fileDrawerOpen: boolean;
  readonly twoPaneDirection: WorkbenchSplitDirection;
  readonly paneMaximized: boolean;
  readonly maxTitle: string;
  readonly closeTitle: string;
  readonly workbenchService: WorkbenchService | undefined;
  readonly onRefreshGit: () => void;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
}

export function WorkbenchPaneHeader({
  paneId,
  title,
  activePanes,
  availablePanes,
  reviewCount,
  isGitRepository,
  fileDrawerOpen,
  twoPaneDirection,
  paneMaximized,
  maxTitle,
  closeTitle,
  workbenchService,
  onRefreshGit,
  onPointerDown,
}: WorkbenchPaneHeaderProps): ReactElement {
  const [menuOpen, setMenuOpen] = useState(false);
  const [prevPaneId, setPrevPaneId] = useState(paneId);

  if (prevPaneId !== paneId) {
    setPrevPaneId(paneId);
    if (menuOpen) setMenuOpen(false);
  }

  useEffect(() => {
    if (!menuOpen || typeof document === "undefined" || typeof window === "undefined") {
      return undefined;
    }
    const onOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target !== null && target.closest(".pid-wb-pane-title-anchor") !== null) return;
      setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        setMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onOutsidePointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onOutsidePointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const canSwitch = availablePanes.length > 1 && workbenchService !== undefined;
  const canSplitMore = activePanes.length < 4;

  return (
    <header className="pid-wb-pane-header" onPointerDown={onPointerDown}>
      <div className="pid-wb-pane-title-group">
        <div className="pid-wb-pane-title-anchor">
          {canSwitch ? (
            <button
              type="button"
              className={`pid-wb-pane-switcher-btn${menuOpen ? " active" : ""}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title="切换当前面板或分屏打开"
              onClick={() => setMenuOpen((open) => !open)}
            >
              {renderWorkbenchPaneGlyph(paneId)}
              <span className="pid-wb-pane-title">{title}</span>
              {paneId === "review" && reviewCount > 0 && <span className="pid-wb-pane-count">{reviewCount}</span>}
              <ChevronDown size={12} className="pid-wb-pane-switcher-caret" aria-hidden="true" />
            </button>
          ) : (
            <span className="pid-wb-pane-title-static">
              {renderWorkbenchPaneGlyph(paneId)}
              <span className="pid-wb-pane-title">{title}</span>
              {paneId === "review" && reviewCount > 0 && <span className="pid-wb-pane-count">{reviewCount}</span>}
            </span>
          )}

          {menuOpen && (
            <div className="pid-wb-pane-popover pid-wb-switcher-popover" role="menu" aria-label="切换右侧面板">
              <div className="pid-wb-popover-label">切换当前面板</div>
              {availablePanes.map((item) => {
                const isCurrent = item.id === paneId;
                const isSiblingOpen = !isCurrent && activePanes.includes(item.id);
                return (
                  <div key={item.id} className="pid-wb-switcher-row">
                    <button
                      type="button"
                      role="menuitem"
                      className={`pid-wb-switcher-item${isCurrent ? " active" : ""}`}
                      onClick={() => {
                        setMenuOpen(false);
                        if (!isCurrent) workbenchService?.replacePane(paneId, item.id);
                      }}
                    >
                      {renderWorkbenchPaneGlyph(item.id, 13)}
                      <span className="pid-wb-switcher-label">{item.label}</span>
                      {isCurrent && <Check size={12} className="pid-wb-switcher-check" aria-hidden="true" />}
                      {isSiblingOpen && <span className="pid-wb-switcher-hint">互换</span>}
                    </button>
                    {!isCurrent && !isSiblingOpen && canSplitMore && (
                      <button
                        type="button"
                        className="pid-wb-switcher-split-btn"
                        title={`分屏并排打开${item.label}`}
                        aria-label={`分屏并排打开${item.label}`}
                        onClick={() => {
                          setMenuOpen(false);
                          workbenchService?.openPane(item.id);
                        }}
                      >
                        <Plus size={12} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {paneId === "terminal" && (
          <button
            type="button"
            className="pid-wb-icon-btn"
            title="新建终端标签页"
            aria-label="新建终端标签页"
            onClick={() => workbenchService?.bumpTerminalCreateNonce()}
          >
            <Plus size={14} />
          </button>
        )}
      </div>

      <div className="pid-wb-pane-actions">
        {paneId === "review" && isGitRepository && (
          <button
            type="button"
            className="pid-wb-icon-btn"
            title="刷新 Git 变更"
            aria-label="刷新 Git 变更"
            onClick={onRefreshGit}
          >
            <RefreshCw size={12.5} />
          </button>
        )}
        {(paneId === "files" || paneId === "editor" || paneId === "code") && (
          <button
            type="button"
            className={`pid-wb-icon-btn${fileDrawerOpen ? " active" : ""}`}
            title={fileDrawerOpen ? "收起文件树" : "展开文件树"}
            aria-label={fileDrawerOpen ? "收起文件树" : "展开文件树"}
            aria-pressed={fileDrawerOpen}
            onClick={() => workbenchService?.toggleFileDrawer()}
          >
            <PanelRight size={13.5} />
          </button>
        )}
        {activePanes.length === 2 && !paneMaximized && (
          <button
            type="button"
            className="pid-wb-icon-btn"
            title={twoPaneDirection === "horizontal" ? "切换为上下分屏" : "切换为左右分屏"}
            aria-label={twoPaneDirection === "horizontal" ? "切换为上下分屏" : "切换为左右分屏"}
            onClick={() =>
              workbenchService?.setTwoPaneDirection(
                twoPaneDirection === "horizontal" ? "vertical" : "horizontal",
              )
            }
          >
            {twoPaneDirection === "horizontal" ? <Rows2 size={13} /> : <Columns2 size={13} />}
          </button>
        )}
        <button
          type="button"
          className="pid-wb-icon-btn"
          title={maxTitle}
          aria-label={maxTitle}
          aria-pressed={paneMaximized}
          onClick={() => workbenchService?.toggleMaximizePane(paneId)}
        >
          {paneMaximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </button>
        <button
          type="button"
          className="pid-wb-icon-btn"
          title={closeTitle}
          aria-label={closeTitle}
          onClick={() => workbenchService?.closePane(paneId)}
        >
          <X size={13} />
        </button>
      </div>
    </header>
  );
}
