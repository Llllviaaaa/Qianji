/**
 * Shared JSON-RPC registration contract (`ctx.rpc`).
 *
 * Plugins inject `rpc` (either directly or optionally via `ctx.inject(["rpc"], ...)`)
 * to register and dispose their own JSON-RPC methods and broadcast notifications
 * without coupling to `@qianji/host` or a monolithic router. `params.ts` is the
 * single home of method parameter validation (`asObject`, `reqString`, `optCwd`, ...).
 */
import type {} from "@deepseek-ai/cordis";
import type { RpcMethodMap, RpcMethodName, RpcNotificationMap, RpcNotificationName } from "@qianji/protocol";

declare module "@deepseek-ai/cordis" {
  interface Context {
    rpc: RpcService;
  }
}

export { RpcError } from "./error.ts";
export * from "./params.ts";

export interface RpcCall {
  /** Aborted when the connection that sent the request closes. */
  signal: AbortSignal;
  /** Send a notification to the connection that sent the request, while it is open. */
  notify(method: string, params?: unknown): void;
}

export type RpcHandler = (params: unknown, call: RpcCall) => unknown;

/** A handler of a method declared in `RpcMethodMap`: it must answer with the declared result. */
export type RpcDeclaredHandler<M extends RpcMethodName, A extends unknown[] = [params: unknown, call: RpcCall]> = (
  ...args: A
) => RpcMethodMap[M]["result"] | Promise<RpcMethodMap[M]["result"]>;

/**
 * Handlers registered together from one object, each declared one checked
 * against its result. `A` is what the registering loop passes them.
 */
export type RpcMethodTable<A extends unknown[] = [params: unknown, call: RpcCall]> = {
  [M in RpcMethodName]?: RpcDeclaredHandler<M, A>;
} & Record<string, (...args: A) => unknown>;

/** Runs a call, or refuses it by throwing. `next` answers with the handler's result. */
export type RpcAround = (method: string, params: unknown, next: () => unknown) => unknown;

export interface RpcService {
  /** Register a JSON-RPC method; returns a disposer that unregisters it. */
  method<M extends RpcMethodName>(name: M, handler: RpcDeclaredHandler<M>): () => void;
  /** A method that is not declared. A declared name does not match this overload. */
  method<M extends string>(name: M extends RpcMethodName ? never : M, handler: RpcHandler): () => void;
  /** Pass every call whose method starts with `prefix` through `around`. One per prefix; returns a disposer. */
  around(prefix: string, around: RpcAround): () => void;
  /** The method names this host currently answers, `initialize` included. */
  methods(): string[];
  /** Send a JSON-RPC notification to every initialized connection. */
  broadcast<M extends RpcNotificationName>(method: M, params: RpcNotificationMap[M]): void;
  /** A notification that is not declared. A declared name does not match this overload. */
  broadcast<M extends string>(method: M extends RpcNotificationName ? never : M, params?: unknown): void;
}
