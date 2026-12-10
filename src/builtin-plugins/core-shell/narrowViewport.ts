/** Below this layout width the sidebar leaves the layout and floats over the page instead. */
export const SIDEBAR_NARROW_BREAKPOINT = 760;

/**
 * Whether a viewport is genuinely narrow. Windows reports a 0x0 surface while
 * the window is minimized; that must never collapse the sidebar.
 */
export function isCollapsibleNarrowViewport(width: number, height: number, scale = 1): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return false;
  }
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return width / safeScale <= SIDEBAR_NARROW_BREAKPOINT;
}
