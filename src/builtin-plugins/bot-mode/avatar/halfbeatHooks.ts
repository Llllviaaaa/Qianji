import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { easeInOutCubic, lerpVector, poseOf } from "./halfbeatMorph.ts";
import type { HalfbeatShapeId, HalfbeatState } from "./halfbeatData.ts";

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

export const HALFBEAT_MORPH_MS = 380;

/**
 * The pose vector to draw for a silhouette, which must not change over the life of the hook (key the
 * component by it). With `animate` it glides from wherever it is to the target
 * pose (a state change in mid-flight continues from the current frame); without it the
 * target pose is returned as is.
 */
export function useHalfbeatVector(
  shape: HalfbeatShapeId,
  target: HalfbeatState,
  animate: boolean,
  duration = HALFBEAT_MORPH_MS,
): readonly number[] {
  const [frame, setFrame] = useState<readonly number[]>(() => poseOf(shape, target));
  const latest = useRef<readonly number[]>(frame);

  useEffect(() => {
    if (!animate) return undefined;
    const from = latest.current;
    const to = poseOf(shape, target);
    if (from === to) return undefined;
    let handle = 0;
    let startedAt: number | undefined;
    const tick = (now: number) => {
      startedAt ??= now;
      const progress = Math.min(1, (now - startedAt) / duration);
      const next = progress >= 1 ? to : lerpVector(from, to, easeInOutCubic(progress));
      latest.current = next;
      setFrame(next);
      if (progress < 1) handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [shape, target, animate, duration]);

  return animate ? frame : poseOf(shape, target);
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
