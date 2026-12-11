/**
 * JSON-RPC connection lifecycle, backoff reconnect loop, Host reachability
 * status, and Host notification fan-out for `HarnessRuntimes`
 * (`src/lib/harnessTransport.ts`).
 */
import { describeError } from "./errors";
import type { HarnessConnection } from "./harnessClient";

/** Whether the Host can be reached: `failed` once Rust stops restarting it. */
export type HostStatus = "connected" | "reconnecting" | "failed";

export type HarnessConnectFn = () => Promise<HarnessConnection>;

/** The waits between reconnect attempts; the last one repeats. */
export const RECONNECT_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000, 16_000, 30_000];

/** Rust's answer once the Host crashed too often to restart (src-tauri/src/harness_host.rs). */
const KEEPS_CRASHING = "keeps crashing";

export interface HarnessTransportHooks {
  onNotify: (method: string, params: unknown) => void;
  onResume: (connection: HarnessConnection) => Promise<void>;
  onReconnected?: (connection: HarnessConnection) => void;
  onHostStatusChange?: (status: HostStatus) => void;
}

export class HarnessRpcTransport {
  private connection: Promise<HarnessConnection> | undefined;
  private readonly notificationListeners = new Map<string, Set<(params: unknown) => void>>();
  private readonly statusListeners = new Set<(status: HostStatus) => void>();
  private hostStatus: HostStatus = "connected";
  private connectedBefore = false;
  private reconnecting = false;
  private closed = false;

  constructor(
    private readonly connect: HarnessConnectFn,
    private readonly reconnectDelaysMs: readonly number[],
    private readonly hooks: HarnessTransportHooks,
  ) {}

  getHostStatus(): HostStatus {
    return this.hostStatus;
  }

  isClosed(): boolean {
    return this.closed;
  }

  getActiveConnection(): Promise<HarnessConnection> | undefined {
    return this.connection;
  }

  /**
   * Hear a Host notification such as `schedule/run`. This connects at once,
   * so updates arrive before anything is asked.
   */
  onNotification(method: string, listener: (params: unknown) => void, options?: { eagerConnect?: boolean }): () => void {
    const listeners = this.notificationListeners.get(method) ?? new Set<(params: unknown) => void>();
    this.notificationListeners.set(method, listeners);
    listeners.add(listener);
    if (options?.eagerConnect !== false) void this.rpc().catch(() => undefined);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) this.notificationListeners.delete(method);
    };
  }

  /** Hear whether the Host can be reached; called at once with the current status. */
  onHostStatus(listener: (status: HostStatus) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.hostStatus);
    return () => this.statusListeners.delete(listener);
  }

  /** Try to reach the Host again now, after Rust was told to restart it. */
  reconnectNow(): void {
    void this.reconnect(true);
  }

  /** Stop reconnecting and close the active connection. */
  close(): void {
    this.closed = true;
    void this.connection?.then((connection) => connection.close(), () => undefined);
    this.connection = undefined;
  }

  /** Ensure a live JSON-RPC connection, catching up existing runtimes after reconnect. */
  rpc(): Promise<HarnessConnection> {
    if (this.closed) return Promise.reject(new Error("Harness 连接已关闭"));
    if (this.connection === undefined) {
      const connecting = this.connect().then(async (connection) => {
        connection.onNotification((method, params) => this.dispatchNotification(method, params));
        connection.onClose(() => this.lost(connecting));
        // Calls wait for the runtimes to catch up, so a prompt never lands before its session's backlog.
        const reconnected = this.connectedBefore;
        if (reconnected) await this.hooks.onResume(connection);
        this.connectedBefore = true;
        this.setHostStatus("connected");
        if (reconnected) this.hooks.onReconnected?.(connection);
        return connection;
      });
      this.connection = connecting;
      connecting.catch(() => {
        if (this.connection === connecting) this.connection = undefined;
      });
    }
    return this.connection;
  }

  /** Invoke a single JSON-RPC method on the active Host connection. */
  async call<T>(method: string, params?: Record<string, unknown>, options?: { timeoutMs?: number }): Promise<T> {
    return (await this.rpc()).call<T>(method, params, options) as Promise<T>;
  }

  private dispatchNotification(method: string, params: unknown): void {
    for (const listener of [...(this.notificationListeners.get(method) ?? [])]) {
      try {
        listener(params);
      } catch (error) {
        console.error(`[harnessRuntime] notification listener error (${method}):`, error);
      }
    }
    this.hooks.onNotify(method, params);
  }

  private lost(connection: Promise<HarnessConnection>): void {
    if (this.connection !== connection) return;
    this.connection = undefined;
    if (!this.closed) void this.reconnect(false);
  }

  private async reconnect(now: boolean): Promise<void> {
    if (this.reconnecting || this.closed) return;
    this.reconnecting = true;
    this.setHostStatus("reconnecting");
    try {
      for (let attempt = 0; !this.closed; attempt += 1) {
        if (!now || attempt > 0) {
          const delay = this.reconnectDelaysMs[Math.min(attempt, this.reconnectDelaysMs.length - 1)];
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
        try {
          await this.rpc();
          return;
        } catch (error) {
          if (describeError(error).includes(KEEPS_CRASHING)) {
            this.setHostStatus("failed");
            return;
          }
        }
      }
    } finally {
      this.reconnecting = false;
    }
  }

  private setHostStatus(status: HostStatus): void {
    if (this.hostStatus === status) return;
    this.hostStatus = status;
    this.hooks.onHostStatusChange?.(status);
    for (const listener of [...this.statusListeners]) {
      try {
        listener(status);
      } catch (error) {
        console.error("[harnessRuntime] hostStatus listener error:", error);
      }
    }
  }
}
