import type { ClientContextLike, ClientFiberLike, MountedClientPlugin } from "./clientPluginLoader";

type ClientMounts = ReadonlyMap<string, Pick<MountedClientPlugin<unknown>, "id" | "fiber">>;

interface Pending {
  readonly identity: string;
  readonly controller: AbortController;
  readonly done: Promise<void>;
}

/** Parallel downloads and startup across plugins, with one cancellable owner per plugin ID. */
export class ClientPluginActivations {
  // The Host catalog alone says nothing about whether this particular window
  // has finished activating a replacement. Standalone coordinators have no map.
  private static readonly liveByRoot = new WeakMap<object, ClientMounts>();
  private static readonly localReconciliations = new WeakMap<object, () => Promise<void>>();
  private readonly pending = new Map<string, Pending>();
  private readonly retiring = new Map<string, Promise<void>>();
  private readonly released = new WeakMap<ClientFiberLike, Promise<void>>();

  constructor(root: object, mounted: ClientMounts) {
    ClientPluginActivations.liveByRoot.set(root, mounted);
  }

  static mounted(root: object, id: string): boolean | undefined {
    const live = ClientPluginActivations.liveByRoot.get(root);
    if (!live) return undefined;
    // Cordis ACTIVE = 2. Older adapters expose no state after successful startup.
    for (const item of live.values()) if (item.id === id) return item.fiber.state === undefined || item.fiber.state === 2;
    return false;
  }

  /** A dependency can turn a pending Fiber active or suspend a live one later. */
  static observe<P>(root: ClientContextLike<P>, changed: () => void, current: () => Promise<void>): () => void {
    this.localReconciliations.set(root, current);
    const stop = root.on?.("internal/status", fiber => {
      const live = ClientPluginActivations.liveByRoot.get(root);
      if (!live) return;
      // Cordis returns a thenable wrapping the underlying status event Fiber.
      for (const item of live.values()) {
        if (item.fiber === fiber || Object.getPrototypeOf(item.fiber) === fiber) return changed();
      }
    });
    return () => {
      stop?.();
      if (this.localReconciliations.get(root) === current) this.localReconciliations.delete(root);
    };
  }

  /** Include the local builtin handoff triggered by metadata in the same sync. */
  static settled(root: object): Promise<void> | undefined {
    return this.localReconciliations.get(root)?.();
  }

  run(id: string, identity: string, start: (signal: AbortSignal) => Promise<void>): Promise<void> {
    const existing = this.pending.get(id);
    if (existing?.identity === identity) return existing.done;
    this.cancel(id);
    const controller = new AbortController();
    const { signal } = controller;
    const stopped = new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    const work = Promise.resolve(this.retiring.get(id)).then(() => signal.aborted ? undefined : start(signal));
    const done = Promise.race([work, stopped]).finally(() => {
      if (this.pending.get(id)?.controller === controller) this.pending.delete(id);
    });
    this.pending.set(id, { controller, identity, done });
    return done;
  }

  cancel(id: string): void {
    const current = this.pending.get(id);
    if (!current) return;
    this.pending.delete(id);
    current.controller.abort();
  }

  cancelExcept(keep: ReadonlySet<string>): void {
    for (const id of [...this.pending.keys()]) if (!keep.has(id)) this.cancel(id);
  }

  /** Own a fiber from its first registration, even when startup has not settled yet. */
  retire(id: string, fiber: ClientFiberLike): Promise<void> {
    const existing = this.released.get(fiber);
    if (existing) return existing;
    let resolve: () => void = () => {};
    const released = new Promise<void>(done => { resolve = done; });
    this.released.set(fiber, released);
    const cleanup = Promise.all([this.retiring.get(id), released]).then(() => {
      if (this.retiring.get(id) === cleanup) this.retiring.delete(id);
    });
    this.retiring.set(id, cleanup);
    // Start disposal synchronously so a Safe Mode hotkey never waits for another request.
    try { void Promise.resolve(fiber.dispose()).then(resolve, resolve); } catch { resolve(); }
    return released;
  }

  async drain(): Promise<void> {
    await Promise.all(this.retiring.values());
  }
}
