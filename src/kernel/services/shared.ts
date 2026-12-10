/**
 * Shared lifecycle and subscription helpers for Qianji's frontend Cordis Service mesh (ADR 0023).
 */
import type { Context } from "@deepseek-ai/cordis";

/**
 * Bind a synchronous disposer to a Cordis Context's Fiber so cleanup runs
 * automatically when the calling plugin unloads, while also returning an
 * idempotent manual unsubscribe function compatible with `useSyncExternalStore`.
 */
const NOOP_DISPOSE = (): void => undefined;

export function trackContextEffect(ctx: Context, dispose: () => void): () => void {
  let disposed = false;
  const once = () => {
    if (disposed) return;
    disposed = true;
    dispose();
  };
  const fiber = (ctx as { fiber?: { uid?: unknown; state?: unknown } }).fiber;
  if (fiber !== undefined && (fiber.uid === null || fiber.state === 4 || fiber.state === 5)) {
    once();
    return NOOP_DISPOSE;
  }
  try {
    const detach = ctx.effect(() => once);
    return () => {
      once();
      void detach();
    };
  } catch {
    once();
    return NOOP_DISPOSE;
  }
}

/** One idempotent disposer that runs every disposer in `disposers`, in order, on its first call. */
export function combineDisposers(disposers: ReadonlyArray<() => void>): () => void {
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    for (const dispose of disposers) dispose();
  };
}

/** Lightweight fan-out listener hub with per-listener error isolation. */
export class ServiceEmitter {
  private readonly listeners = new Set<() => void>();
  private readonly label: string;

  constructor(label: string) {
    this.label = label;
  }

  add(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        console.error(`[qianji-services:${this.label}] subscriber error:`, error);
      }
    }
  }

  clear(): void {
    this.listeners.clear();
  }

  get size(): number {
    return this.listeners.size;
  }
}

/**
 * Replace `state.snapshot` with `next` and notify `state.emitter` subscribers,
 * unless `next` is shallowly equal to the current snapshot. Returns whether it published.
 */
export function publishSnapshot<T extends object>(state: { snapshot: T; readonly emitter: ServiceEmitter }, next: T): boolean {
  if (shallowEqualObject(state.snapshot, next)) return false;
  state.snapshot = next;
  state.emitter.emit();
  return true;
}

export function isTauriEnvironment(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function shallowEqualArray<T>(left: readonly T[], right: readonly T[]): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (!Object.is(left[i], right[i])) return false;
  }
  return true;
}

export function shallowEqualObject<T extends object>(left: T, right: T): boolean {
  if (left === right) return true;
  const leftKeys = Object.keys(left) as Array<keyof T>;
  const rightKeys = Object.keys(right) as Array<keyof T>;
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (!Object.prototype.hasOwnProperty.call(right, key)) return false;
    if (!Object.is(left[key], right[key])) return false;
  }
  return true;
}
