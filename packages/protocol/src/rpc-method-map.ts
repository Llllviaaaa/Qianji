/**
 * The JSON-RPC methods whose shapes are declared (ADR 0027).
 *
 * The Host's `ctx.rpc.method` checks a handler's result against this map, and
 * the renderer's `call` checks params and types the result. `params` is what a
 * caller sends; the Host still validates it at runtime. Each domain declares its
 * own `*RpcMethodMap` beside its types and is listed here.
 */
import type { BotComputerRpcMethodMap } from "./bot-computer.ts";
import type { BotConnectorRpcMethodMap } from "./bot-connector-methods.ts";
import type { BotCoreRpcMethodMap } from "./bot-core-methods.ts";
import type { BotDiscoveryRpcMethodMap } from "./bot-discovery.ts";
import type { BotFilesRpcMethodMap } from "./bot-files.ts";
import type { BotThreadsRpcMethodMap } from "./bot-methods.ts";
import type { BotGroupsRpcMethodMap } from "./bot-groups.ts";
import type { BotRosterRpcMethodMap } from "./bot-roster.ts";
import type { FeatureRpcMethodMap } from "./feature-methods.ts";
import type { IntelligentUiRpcMethodMap } from "./intelligent-ui-spec.ts";
import type { PluginRpcMethodMap } from "./plugin-methods.ts";
import type { ProviderRpcMethodMap } from "./provider-methods.ts";
import type { SessionRpcMethodMap } from "./session-rpc-map.ts";
import type { SwarmRpcMethodMap } from "./swarm-methods.ts";

export interface RpcMethodMap
  extends BotComputerRpcMethodMap,
    BotConnectorRpcMethodMap,
    BotCoreRpcMethodMap,
    BotDiscoveryRpcMethodMap,
    BotFilesRpcMethodMap,
    BotRosterRpcMethodMap,
    BotGroupsRpcMethodMap,
    BotThreadsRpcMethodMap,
    FeatureRpcMethodMap,
    IntelligentUiRpcMethodMap,
    PluginRpcMethodMap,
    ProviderRpcMethodMap,
    SessionRpcMethodMap,
    SwarmRpcMethodMap {}

export type RpcMethodName = keyof RpcMethodMap;

/** What a caller sends. A method that is not declared takes any object. */
export type RpcParamsOf<M extends string> = M extends RpcMethodName ? RpcMethodMap[M]["params"] : Record<string, unknown>;

/** What the Host answers: `unknown` for a method that is not declared. */
export type RpcResultOf<M extends string> = M extends RpcMethodName ? RpcMethodMap[M]["result"] : unknown;

/**
 * A call's result: the type argument if the caller wrote one, else the declared
 * result. Renderer `call` signatures default `T` to `never` to tell them apart.
 */
export type RpcCallResult<T, M extends string> = [T] extends [never] ? RpcResultOf<M> : T;
