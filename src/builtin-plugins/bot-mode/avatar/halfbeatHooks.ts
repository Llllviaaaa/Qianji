import { useEffect, useState, useSyncExternalStore } from "react";
import type { HalfbeatState } from "./halfbeatData.ts";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(notify: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => undefined;
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

function reducedMotionNow(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(REDUCED_MOTION).matches;
}

/** Whether the system asks for less motion; follows changes while mounted. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, reducedMotionNow, () => false);
}

export const HALFBEAT_DONE_MS = 2600;

/** A run that just ended well: working dropped straight back to idle. */
export function celebrates(previous: HalfbeatState, next: HalfbeatState): boolean {
  return previous === "working" && next === "idle";
}

/**
 * Turns the end of a run into a short "done": when the base state drops from working to
 * idle the avatar shows the done pose for a moment, then settles.
 */
export function useHalfbeatCelebration(base: HalfbeatState, holdMs = HALFBEAT_DONE_MS): HalfbeatState {
  const [previous, setPrevious] = useState(base);
  const [celebrating, setCelebrating] = useState(false);
  if (previous !== base) {
    setPrevious(base);
    setCelebrating(celebrates(previous, base));
  }
  useEffect(() => {
    if (!celebrating) return undefined;
    const timer = setTimeout(() => setCelebrating(false), holdMs);
    return () => clearTimeout(timer);
  }, [celebrating, holdMs]);
  return base === "idle" && celebrating ? "done" : base;
}
