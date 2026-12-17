import { useCallback, useEffect, useRef, type RefObject } from "react";

/** Default ceiling for an auto-grown composer textarea, in CSS pixels. */
export const COMPOSER_TEXTAREA_MAX_HEIGHT_PX = 160;

const nativeSizing = typeof CSS !== "undefined" && CSS.supports("field-sizing", "content");

/** Prefer native wrapping and resizing. Only older WebViews need a layout read. */
export function useTextareaAutoGrow(
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  text: string,
  maxHeightPx = COMPOSER_TEXTAREA_MAX_HEIGHT_PX,
): void {
  const frameRef = useRef<number | null>(null);
  const fallbackText = nativeSizing && maxHeightPx === COMPOSER_TEXTAREA_MAX_HEIGHT_PX ? null : text;
  const needsFallback = fallbackText !== null;

  const measure = useCallback(() => {
    const element = textareaRef.current;
    if (element === null || typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") return;
    if (frameRef.current !== null) return;
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      element.style.height = "auto";
      element.style.height = `${Math.min(element.scrollHeight, maxHeightPx)}px`;
    });
  }, [textareaRef, maxHeightPx]);

  useEffect(() => {
    if (fallbackText !== null) measure();
  }, [fallbackText, measure]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!needsFallback || !el) return;
    let width = 0;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(([entry]) => {
      if (!entry || entry.contentRect.width === width) return;
      width = entry.contentRect.width;
      measure();
    });
    observer?.observe(el);
    return () => {
      observer?.disconnect();
      if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, [measure, needsFallback, textareaRef]);
}
