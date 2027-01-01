import type { MouseEvent as ReactMouseEvent } from "react";
import type { SidebarMenuPlacement } from "./sidebarPopover";

function resolveMenuAnchor(event: ReactMouseEvent<HTMLElement>): Element | null {
  const targetCandidate = event.target as { closest?: Element["closest"] } | null;
  return (
    event.currentTarget ??
    (typeof Element !== "undefined" && event.target instanceof Element
      ? event.target
      : targetCandidate !== null && typeof targetCandidate?.closest === "function"
        ? (targetCandidate as Element)
        : null)
  );
}

export function computeMenuPlacement(
  event: ReactMouseEvent<HTMLElement>,
  mode: "button" | "context",
): SidebarMenuPlacement {
  const anchor = resolveMenuAnchor(event);
  const sidebar = anchor?.closest<HTMLElement>("[data-slot='sidebar']") ?? null;
  const sidebarRect = sidebar?.getBoundingClientRect();
  const sidebarTop = sidebarRect?.top ?? 0;
  const sidebarLeft = sidebarRect?.left ?? 0;
  const sidebarWidth = sidebarRect?.width ?? 0;

  if (mode === "button") {
    if (anchor !== null && typeof anchor.getBoundingClientRect === "function") {
      const anchorRect = anchor.getBoundingClientRect();
      if (anchorRect.height > 0) {
        return {
          top: Math.max(54, Math.round(anchorRect.bottom - sidebarTop + 4)),
          anchorTop: Math.round(anchorRect.top - sidebarTop),
        };
      }
    }
    return { top: Math.max(54, Math.round(event.clientY - sidebarTop - 7)) };
  }

  const top = Math.max(54, Math.round(event.clientY - sidebarTop + 2));
  const left =
    sidebarWidth > 0
      ? Math.max(8, Math.min(Math.round(event.clientX - sidebarLeft), Math.max(8, Math.round(sidebarWidth - 204))))
      : undefined;
  return left === undefined ? { top } : { top, left };
}
