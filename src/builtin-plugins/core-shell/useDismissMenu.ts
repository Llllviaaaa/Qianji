import { useEffect } from "react";

/**
 * While `open`, dismiss on a press outside every element matching `keepOpen`,
 * or on an Escape that no inner layer has already handled.
 */
export function useDismissMenu(open: boolean, keepOpen: string, dismiss: () => void): void {
  useEffect(() => {
    if (!open || typeof document === "undefined" || typeof window === "undefined") return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target !== null && !target.closest(keepOpen)) dismiss();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) dismiss();
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, keepOpen, dismiss]);
}
