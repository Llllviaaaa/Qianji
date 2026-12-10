import { useEffect, useRef, type RefObject } from "react";

/** Default ceiling for an auto-grown composer textarea, in CSS pixels. */
export const COMPOSER_TEXTAREA_MAX_HEIGHT_PX = 160;

/**
 * Grow `textareaRef` to fit its content (up to `maxHeightPx`) whenever `text`
 * changes, measuring once per animation frame.
 */
export function useTextareaAutoGrow(
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  text: string,
  maxHeightPx = COMPOSER_TEXTAREA_MAX_HEIGHT_PX,
): void {
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    const element = textareaRef.current;
    if (element === null || typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") return;
    if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      element.style.height = "auto";
      element.style.height = `${Math.min(element.scrollHeight, maxHeightPx)}px`;
    });
  }, [text, textareaRef, maxHeightPx]);

  useEffect(() => () => {
    if (frameRef.current !== null && typeof window !== "undefined") window.cancelAnimationFrame(frameRef.current);
  }, []);
}
