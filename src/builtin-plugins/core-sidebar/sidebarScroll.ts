/**
 * One wheel gesture across the sidebar's two scrollers, in DeepSeek Harness'
 * order: scrolling down moves the navigation away before the session list
 * moves; scrolling up returns the list to its top before the navigation
 * reappears.
 */

/** Scroll by `delta`; the browser clamps the write, and the moved distance is returned. */
function scrollClamped(element: HTMLElement, delta: number): number {
  const before = element.scrollTop;
  element.scrollTop = before + delta;
  return element.scrollTop - before;
}

export function handleSidebarWheel(viewport: HTMLElement, event: WheelEvent): void {
  const list = viewport.querySelector<HTMLElement>(".sidebar-scroll");
  if (list === null || event.defaultPrevented || !event.cancelable) return;
  if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.deltaY === 0) return;
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
  const delta = event.deltaY * unit;
  const navigationGone = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop < 1;
  // The list can take this step alone, so native scrolling keeps it.
  if (navigationGone && list.contains(event.target as Node | null) && (delta > 0 || list.scrollTop + delta >= 0)) return;
  event.preventDefault();
  const [first, second] = delta > 0 ? [viewport, list] : [list, viewport];
  const rest = delta - scrollClamped(first, delta);
  if (rest !== 0) scrollClamped(second, rest);
  // Row menus are placed by offset; the list closes them when it hears a scroll.
  list.dispatchEvent(new Event("scroll"));
}

export function bindSidebarScroll(viewport: HTMLElement): () => void {
  const onWheel = (event: WheelEvent): void => handleSidebarWheel(viewport, event);
  viewport.addEventListener("wheel", onWheel, { passive: false });
  return () => viewport.removeEventListener("wheel", onWheel);
}
