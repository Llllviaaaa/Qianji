/**
 * Stored sidebar size and pin state, and the global UI zoom.
 */

import { STORAGE_KEYS } from "./storageKeys";

export interface SizeBounds {
  min: number;
  max: number;
  /** Used when nothing was stored, or what was stored is unusable. */
  fallback: number;
}

export const SIDEBAR_BOUNDS: SizeBounds = { min: 200, max: 380, fallback: 240 };

export const SIDEBAR_WIDTH_KEY = STORAGE_KEYS.sidebarWidth;
export const SIDEBAR_PINNED_KEY = STORAGE_KEYS.sidebarPinned;

export function readStoredSidebarPinned(
  storage: Pick<Storage, "getItem"> | null | undefined = typeof window !== "undefined" ? window.localStorage : null,
): boolean {
  try {
    const raw = storage?.getItem(SIDEBAR_PINNED_KEY) ?? null;
    if (raw === "0" || raw === "false") return false;
    if (raw === "1" || raw === "true") return true;
    return true;
  } catch {
    return true;
  }
}

export function writeStoredSidebarPinned(
  pinned: boolean,
  storage: Pick<Storage, "setItem"> | null | undefined = typeof window !== "undefined" ? window.localStorage : null,
): void {
  try {
    storage?.setItem(SIDEBAR_PINNED_KEY, pinned ? "1" : "0");
  } catch {
    // Ignore storage errors when site data is blocked.
  }
}

export function clampSize(value: number, bounds: SizeBounds): number {
  if (!Number.isFinite(value)) return bounds.fallback;
  return Math.min(bounds.max, Math.max(bounds.min, value));
}

/**
 * A stored size is only honoured when it is a finite number inside the
 * bounds; anything else falls back, so a stale key from an older layout
 * cannot leave a panel off-screen.
 */
export function readStoredSize(storageKey: string, bounds: SizeBounds): number {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(storageKey);
  } catch {
    return bounds.fallback;
  }
  if (raw === null || raw.trim() === "") return bounds.fallback;
  const stored = Number(raw);
  if (!Number.isFinite(stored) || stored < bounds.min || stored > bounds.max) return bounds.fallback;
  return stored;
}

export function writeStoredSize(storageKey: string, value: number): void {
  try {
    window.localStorage.setItem(storageKey, String(value));
  } catch {
    // A viewer with site data blocked keeps the size for this session only.
  }
}

export function resolveUiScale(uiScale: number | undefined): number {
  const numeric = Number(uiScale ?? 100);
  const clamped = Number.isFinite(numeric) ? Math.min(150, Math.max(75, numeric)) : 100;
  return clamped / 100;
}

/**
 * Applies global UI zoom on `#root` without overriding its `100%` width/height.
 *
 * Standardized CSS `zoom` resolves percentage widths/heights directly against
 * the unzoomed containing block (`<body>`), so setting `width: 100/scale%` would
 * shrink `#root` when `scale > 1` and overflow the window when `scale < 1`.
 */
export function applyUiScale(
  documentRoot: Pick<HTMLElement, "style">,
  appRoot: Pick<HTMLElement, "style"> | null,
  uiScale: number | undefined,
): number {
  const scale = resolveUiScale(uiScale);
  documentRoot.style.setProperty("--ui-scale", String(scale));
  if (appRoot) {
    appRoot.style.zoom = scale === 1 ? "" : String(scale);
    appRoot.style.removeProperty("width");
    appRoot.style.removeProperty("height");
  }
  return scale;
}
