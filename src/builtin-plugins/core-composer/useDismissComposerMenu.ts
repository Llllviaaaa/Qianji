import { useEffect, type RefObject } from "react";

/**
 * While `open`, dismiss on a press outside `ref` or on Escape. Both are taken in the capture
 * phase and Escape goes no further, so closing a composer menu closes nothing behind it.
 */
export function useDismissComposerMenu(
  open: boolean,
  ref: RefObject<HTMLElement | null>,
  dismiss: (open: false) => void,
): void {
  useEffect(() => {
    if (!open || typeof document === "undefined") return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target !== null && ref.current !== null && ref.current.contains(target)) return;
      dismiss(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        dismiss(false);
        event.stopPropagation();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, ref, dismiss]);
}
