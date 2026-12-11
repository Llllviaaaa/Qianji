import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";

type StartDrag = (
  event: ReactPointerEvent<HTMLElement>,
  bodyClass: string,
  onMove: (event: PointerEvent) => void,
) => void;

/**
 * Starts a drag on a resize handle. The drag ends on release, on cancel, on
 * unmount or when the next one starts; `bodyClass` is on `<body>` while it lasts.
 */
export function usePointerDrag(): StartDrag {
  const endRef = useRef<(() => void) | null>(null);

  useEffect(
    () => () => {
      endRef.current?.();
    },
    [],
  );

  return useCallback<StartDrag>((event, bodyClass, onMove) => {
    event.preventDefault();
    endRef.current?.();
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    try {
      handle.setPointerCapture?.(pointerId);
    } catch {
      // Synthetic pointer events may not support capture.
    }
    document.body.classList.add(bodyClass);
    const end = () => {
      document.body.classList.remove(bodyClass);
      try {
        handle.releasePointerCapture?.(pointerId);
      } catch {
        // The capture is already gone.
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      endRef.current = null;
    };
    endRef.current = end;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }, []);
}
