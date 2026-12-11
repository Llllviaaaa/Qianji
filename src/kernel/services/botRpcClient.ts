/**
 * Isolated Bot Companion JSON-RPC client exposed as `rpcService.bot`.
 *
 * Connects to the independent Bot Host WebSocket (`/bot-rpc` via
 * `botHarnessRuntimes`) so Bot UI never shares RPC transport, notifications, or
 * reconnect status with the Agent workbench host (`/rpc`).
 */
import type { RpcCallResult, RpcListenerParams, RpcParamsOf } from "@qianji/protocol";
import type { Context } from "@deepseek-ai/cordis";
import { botHarnessRuntimes } from "../../lib/botHarnessRuntime";
import type { HostStatus } from "../../lib/harnessRuntime";
import type {
  RpcCallOptions,
  RpcNotificationOptions,
  RpcServiceSnapshot,
  RpcTransport,
} from "./rpcService";
import { ServiceEmitter, shallowEqualObject, trackContextEffect } from "./shared";

export interface BotRpcClient {
  getSnapshot(): RpcServiceSnapshot;
  getHostStatus(): HostStatus;
  subscribe(listener: () => void): () => void;
  call<T = never, M extends string = string>(
    method: M,
    params?: RpcParamsOf<M>,
    options?: RpcCallOptions,
  ): Promise<RpcCallResult<T, M>>;
  onNotification<T = never, M extends string = string>(
    method: M,
    handler: (params: RpcListenerParams<T, M>) => void,
    options?: RpcNotificationOptions,
  ): () => void;
  onReconnect(handler: () => void): () => void;
  reconnect(): void;
  restartHost(): Promise<void>;
}

export interface CreateBotRpcClientOptions {
  readonly transport?: RpcTransport;
  readonly onRestartHost: () => Promise<void>;
  readonly isParentCallMocked: () => boolean;
  readonly invokeParentCall: <T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    options?: RpcCallOptions,
  ) => Promise<T>;
}

export function createBotRpcClient(
  ctx: Context,
  options: CreateBotRpcClientOptions,
): BotRpcClient {
  const explicitTransport = options.transport;
  const transport: RpcTransport = explicitTransport ?? (botHarnessRuntimes as RpcTransport);
  const emitter = new ServiceEmitter("rpcService:bot");
  const reconnectEmitter = new ServiceEmitter("rpcService:bot:reconnect");
  let wasDisconnected = false;
  let snapshot: RpcServiceSnapshot = {
    hostStatus: "connected",
    connected: true,
    reconnectCount: 0,
  };

  const offStatus = transport.onHostStatus((status) => {
    const reconnected = status === "connected" && wasDisconnected;
    wasDisconnected = status !== "connected";
    const next: RpcServiceSnapshot = {
      hostStatus: status,
      connected: status === "connected",
      reconnectCount: reconnected ? snapshot.reconnectCount + 1 : snapshot.reconnectCount,
    };
    if (!shallowEqualObject(snapshot, next)) {
      snapshot = next;
      emitter.emit();
    }
    if (reconnected) {
      reconnectEmitter.emit();
    }
  });

  ctx.effect(() => () => {
    offStatus();
    emitter.clear();
    reconnectEmitter.clear();
  });

  return {
    getSnapshot: () => snapshot,
    getHostStatus: () => snapshot.hostStatus,
    subscribe(listener) {
      const rawUnsub = emitter.add(listener);
      return trackContextEffect(ctx, rawUnsub);
    },
    async call<T = never, M extends string = string>(
      method: M,
      rawParams?: RpcParamsOf<M>,
      callOptions?: RpcCallOptions,
    ): Promise<RpcCallResult<T, M>> {
      const params = rawParams as Record<string, unknown> | undefined;
      // Preserve Vitest unit-test spies on `root.rpcService.call` when no explicit botTransport is wired.
      if (explicitTransport === undefined && options.isParentCallMocked()) {
        return options.invokeParentCall<RpcCallResult<T, M>>(method, params, callOptions);
      }
      return transport.call<RpcCallResult<T, M>>(method, params, callOptions);
    },
    onNotification<T = never, M extends string = string>(
      method: M,
      handler: (params: RpcListenerParams<T, M>) => void,
      notifOptions?: RpcNotificationOptions,
    ): () => void {
      const safeHandler = (rawParams: unknown) => {
        try {
          handler(rawParams as RpcListenerParams<T, M>);
        } catch (error) {
          console.error(`[qianji-services:rpcService.bot] notification "${method}" handler failed:`, error);
        }
      };
      const rawDispose = transport.onNotification(method, safeHandler, notifOptions);
      return trackContextEffect(ctx, rawDispose);
    },
    onReconnect(handler) {
      const rawUnsub = reconnectEmitter.add(handler);
      return trackContextEffect(ctx, rawUnsub);
    },
    reconnect() {
      transport.reconnectNow();
    },
    async restartHost() {
      await options.onRestartHost();
    },
  };
}
