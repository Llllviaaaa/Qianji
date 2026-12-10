/** Calls `onMove` until the pointer is released or the system cancels it, then `onEnd`. */
export function followPointer(onMove: (event: PointerEvent) => void, onEnd?: () => void): void {
  const end = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    onEnd?.();
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}
