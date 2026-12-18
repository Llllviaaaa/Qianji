import { useEffect, type RefObject } from "react";

/**
 * While `open`, dismiss on Escape or on a press outside the menu's anchor,
 * given as a ref or as a CSS selector.
 */
export function useDismissMenu(
  open: boolean,
  anchor: string | RefObject<HTMLElement | null>,
  dismiss: () => void,
): void {
  useEffect(() => {
    if (!open || typeof document === "undefined" || typeof window === "undefined") return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target === null) return;
      const inside =
        typeof anchor === "string" ? target.closest(anchor) !== null : (anchor.current?.contains(target) ?? true);
      if (!inside) dismiss();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, anchor, dismiss]);
}

/**
 * A sidebar menu is placed once, so scrolling the sidebar under it closes it.
 * Other scrollers, such as a reply streaming in the chat, leave it open.
 */
export function useCloseOnScroll(open: boolean, menu: string, close: () => void): void {
  useEffect(() => {
    if (!open || typeof document === "undefined") return undefined;
    const onScroll = (event: Event) => {
      const scrolled = event.target;
      const element = document.querySelector(menu);
      if (scrolled instanceof Element && scrolled !== element && element !== null && scrolled.contains(element)) close();
    };
    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  }, [open, menu, close]);
}
