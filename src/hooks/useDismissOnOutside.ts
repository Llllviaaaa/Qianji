import { useEffect, type RefObject } from "react";

export interface DismissOptions {
  /**
   * For a popover nested inside another dismissable layer: listen for
   * `mousedown`, and take Escape in the capture phase so the outer layer
   * does not also close.
   */
  readonly nested?: boolean;
}

/** While `open`, dismiss on a press outside `ref` or on Escape. */
export function useDismissOnOutside(
  ref: RefObject<HTMLElement | null>,
  open: boolean,
  dismiss: (open: false) => void,
  { nested = false }: DismissOptions = {},
): void {
  useEffect(() => {
    if (!open) return;
    const pressEvent = nested ? "mousedown" : "pointerdown";
    const onPress = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) dismiss(false);
    };
    const onKeyDown = (event: Event) => {
      if ((event as KeyboardEvent).key !== "Escape") return;
      if (nested) event.stopPropagation();
      dismiss(false);
    };
    const keyTarget: EventTarget = nested ? document : window;
    document.addEventListener(pressEvent, onPress);
    keyTarget.addEventListener("keydown", onKeyDown, nested);
    return () => {
      document.removeEventListener(pressEvent, onPress);
      keyTarget.removeEventListener("keydown", onKeyDown, nested);
    };
  }, [ref, open, dismiss, nested]);
}
