/**
 * Grounded 36px tile header with leading pane glyph and in-place quick pane switcher
 * (`src/builtin-plugins/core-workbench/WorkbenchPaneHeader.tsx`, ADR 0023).
 */
import {
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from "react";
import {
  Check,
  ChevronDown,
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
  SquareTerminal,
  X,
} from "lucide-react";
import type { WorkbenchService } from "@qianji/client";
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
  readonly splitControl: ReactElement | null;
  readonly menuOpen: boolean;
  readonly onMenuChange: (id: string | null) => void;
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
  splitControl,
  menuOpen,
  onMenuChange,
  paneMaximized,
  maxTitle,
  closeTitle,
  workbenchService,
  onRefreshGit,
  onPointerDown,
}: WorkbenchPaneHeaderProps): ReactElement {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const canSwitch = availablePanes.length > 1 && workbenchService !== undefined;
  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!menuOpen || !canSwitch || !trigger || !menu) return;
    // Keep the menu in the pane's focus order, above the grid's clipping boundaries.
    menu.showPopover?.();
    const anchor = trigger.getBoundingClientRect();
    const box = menu.getBoundingClientRect();
    const scale = box.width / menu.offsetWidth || 1;
    const margin = 6;
    const left = Math.max(margin, Math.min(anchor.left, window.innerWidth - box.width - margin));
    const below = window.innerHeight - anchor.bottom - margin;
    const above = anchor.top - margin;
    const placeAbove = below < box.height + 4 && above > below;
    menu.style.maxHeight = `${Math.max(0, (placeAbove ? above : below) - 4) / scale}px`;
    const top = placeAbove ? anchor.top - 4 - menu.getBoundingClientRect().height : anchor.bottom + 4;
    menu.style.left = `${left / scale}px`;
    menu.style.top = `${top / scale}px`;
    const dismiss = () => onMenuChange(null);
    const onOutside = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && !trigger.contains(target) && !menu.contains(target)) dismiss();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
        trigger.focus({ preventScroll: true });
      }
    };
    document.addEventListener("pointerdown", onOutside, true);
    document.addEventListener("focusin", onOutside);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("pointerdown", onOutside, true);
      document.removeEventListener("focusin", onOutside);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", dismiss);
      menu.hidePopover?.();
    };
  }, [canSwitch, menuOpen, onMenuChange]);

  const canSplitMore = activePanes.length < 4;

  return (
    <header className="pid-wb-pane-header" onPointerDown={onPointerDown}>
      <div className="pid-wb-pane-title-group">
        <div className="pid-wb-pane-title-anchor">
          {canSwitch ? (
            <button
              ref={triggerRef}
              type="button"
              className={`pid-wb-pane-switcher-btn${menuOpen ? " active" : ""}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title="切换当前面板或分屏打开"
              onClick={() => onMenuChange(menuOpen ? null : paneId)}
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

          {menuOpen && canSwitch && (
            <div ref={menuRef} popover="manual" className="pid-wb-switcher-popover" role="menu" aria-label="切换右侧面板">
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
                        onMenuChange(null);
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
                        title={`${activePanes.length === 1 ? "在下方分屏打开" : "分屏打开"}${item.label}`}
                        aria-label={`${activePanes.length === 1 ? "在下方分屏打开" : "分屏打开"}${item.label}`}
                        onClick={() => {
                          onMenuChange(null);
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
        {splitControl}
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
