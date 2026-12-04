import { useEffect, useLayoutEffect, type RefObject } from "react";

export const MIN_MENU_TOP = 54;
export const MENU_BOTTOM_MARGIN = 8;

export interface SidebarMenuPlacement {
  readonly top: number;
  readonly anchorTop?: number;
  readonly left?: number;
}

/**
 * Resolve the nearest positioned sidebar layout container for a context menu popover.
 * Skips `display: contents` slot wrappers (whose `clientHeight` is always `0`) by
 * preferring `[data-slot='sidebar']`, then the first ancestor with `clientHeight > 0`.
 */
export function resolvePopoverContainer(element: HTMLElement | null): HTMLElement | null {
  if (element === null) return null;
  const sidebar =
    typeof element.closest === "function"
      ? element.closest<HTMLElement>("[data-slot='sidebar']")
      : null;
  if (sidebar !== null) return sidebar;
  let parent = element.parentElement;
  while (parent !== null) {
    if (parent.clientHeight > 0) return parent;
    parent = parent.parentElement;
  }
  return typeof HTMLElement !== "undefined" && element.offsetParent instanceof HTMLElement
    ? element.offsetParent
    : null;
}

/**
 * Clamp a sidebar context menu's `top` offset within its container, flipping it
 * `4px` above `anchorTop` when opening downward would overflow the bottom edge.
 */
export function clampPopoverTop({
  top,
  anchorTop,
  menuHeight,
  containerHeight,
  minTop = MIN_MENU_TOP,
  bottomMargin = MENU_BOTTOM_MARGIN,
}: {
  readonly top: number;
  readonly anchorTop?: number;
  readonly menuHeight: number;
  readonly containerHeight: number;
  readonly minTop?: number;
  readonly bottomMargin?: number;
}): number {
  if (containerHeight <= 0) return Math.max(minTop, top);
  const maxTop = containerHeight - menuHeight - bottomMargin;
  if (top > maxTop && anchorTop !== undefined) {
    const flipped = anchorTop - menuHeight - 4;
    if (flipped >= minTop) return flipped;
  }
  return Math.max(minTop, Math.min(top, maxTop));
}

export function useClampedPopover(
  ref: RefObject<HTMLDivElement | null>,
  placement: SidebarMenuPlacement | null,
  onClose: () => void,
): void {
  const top = placement?.top ?? null;
  const anchorTop = placement?.anchorTop;

  useLayoutEffect(() => {
    if (top === null) return;
    const element = ref.current;
    const container = resolvePopoverContainer(element);
    if (element === null || container === null) return;
    const clamped = clampPopoverTop({
      top,
      ...(anchorTop === undefined ? {} : { anchorTop }),
      menuHeight: element.offsetHeight,
      containerHeight: container.clientHeight,
    });
    element.style.top = `${clamped}px`;
  }, [anchorTop, ref, top]);

  useEffect(() => {
    if (top === null || typeof document === "undefined") return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (target !== null && ref.current !== null && ref.current.contains(target)) return;
      if (event.target instanceof Element && event.target.closest("[data-sidebar-menu-trigger]") !== null) {
        return;
      }
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose, ref, top]);
}
