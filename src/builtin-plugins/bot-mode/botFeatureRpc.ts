import { useMemo } from "react";
import type { BotRpcClient } from "@qianji/client";
import type { BotConnectorPluginKey, RpcParamsOf } from "@qianji/protocol";
import { availableConnectors, connectorDependencies, mountedConnectors, noConnectors } from "./botConnectorPlugins";
import { backgroundModelAvailable, featuresOf, ideaFeatures, ideaUnavailable, noFeatures, type BotFeature } from "./botFeatures";
import { botDataStore, botFeatureEpoch, patchBotUi } from "./botUiAtoms";
import { botParams, BotSwitchedError, watchBotSwitch } from "./botScope";
import { accountDependencies, accountKeys, accountProviders, availableAccounts, type AccountProvider } from "./botAccountConnectors";

function requiredBy(method: string, params: unknown): BotFeature[] {
  const name = method.split(".");
  if (name[0] === "schedule") return ["schedule"];
  if (name[0] !== "bot") return [];
  if (method === "bot.computer.handoff") return ["liveView"];
  if (method === "bot.connector.test" && (params as { kind?: string })?.kind === "processes") return ["patrol"];
  if (method === "bot.configure") {
    const patch = params as { pacing?: object; processSensor?: object; modelConfig?: object };
    if (patch?.modelConfig && "patrol" in patch.modelConfig && !backgroundModelAvailable(featuresOf(botDataStore.get()))) {
      throw new Error("没有可用的分身后台插件");
    }
    return patch?.pacing || patch?.processSensor ? ["patrol"] : [];
  }
  if (method === "bot.ideas.launch") {
    const snapshot = botDataStore.get();
    const id = (params as { id?: string })?.id;
    const idea = snapshot.ideaSections.flatMap(section => section.items).find(item => item.id === id);
    const blocked = ideaUnavailable(snapshot, idea);
    if (blocked) throw new Error(blocked);
    return ideaFeatures(idea);
  }
  switch (name[1]) {
    case "soul": case "memory": return [name[1]];
    case "inbox": case "liveView": return [name[1]];
    case "files": case "feed": case "ideas": case "goals": case "spaces": case "patrol": return [name[1]];
    default: return [];
  }
}

const sources = new WeakMap<BotRpcClient, BotRpcClient>();
/** Guard stale callbacks and reject replies from an earlier activation, including off → on. */
export function guardedBotRpc(rpc: BotRpcClient): BotRpcClient {
  const guarded: BotRpcClient = {
    ...rpc,
    async call<T = never, M extends string = string>(method: M, input?: RpcParamsOf<M>, options?: Parameters<BotRpcClient["call"]>[2]) {
      const snapshot = botDataStore.get();
      const params = botParams(method, input);
      const left = watchBotSwitch(method);
      const required = [...requiredBy(method, params), ...connectorDependencies(method, params, snapshot),
        ...accountDependencies(method, params, snapshot)];
      if (!required.length) {
        const result = await rpc.call<T, M>(method, params, options);
        if (left?.()) throw new BotSwitchedError();
        return result;
      }
      const flags = { ...featuresOf(snapshot), ...availableConnectors(snapshot), ...availableAccounts(snapshot) };
      if (required.some(key => !flags[key])) throw new Error("此分身插件已停用或不可用");
      const epochs = required.map(botFeatureEpoch);
      const expired = () => required.some((key, i) => botFeatureEpoch(key) !== epochs[i]);
      const changed = () => new Error("分身插件状态已变化，请重新操作");
      // Stop waiting for an unmounted plugin even if its transport has not timed out yet.
      let unsubscribe: () => void = () => {};
      const unloaded = new Promise<never>((_, reject) => {
        unsubscribe = botDataStore.subscribe(() => {
          if (left?.()) reject(new BotSwitchedError());
          else if (expired()) reject(changed());
        });
      });
      try {
        const result = await Promise.race([rpc.call<T, M>(method, params, options), unloaded]);
        if (left?.()) throw new BotSwitchedError();
        if (expired()) throw changed();
        return result;
      } finally {
        unsubscribe();
      }
    },
  };
  sources.set(guarded, sources.get(rpc) ?? rpc);
  return guarded;
}

export function useFeatureRpc(client: BotRpcClient | undefined) {
  return useMemo(() => client && guardedBotRpc(client), [client]);
}

let request = 0;
let connectionEpoch = 0;
const latest = new WeakMap<BotRpcClient, { id: number; pending: ReturnType<typeof fetchSnapshot> }>();
let catalogRequest = 0;
export async function refreshBotConnectorCatalog(rpc: BotRpcClient) {
  const read = ++catalogRequest;
  const epochs = accountKeys.map(botFeatureEpoch);
  const result = await rpc.call("bot.connector.pluginCatalog", {}).catch(() => null);
  if (read !== catalogRequest || accountKeys.some((key, index) => epochs[index] !== botFeatureEpoch(key))) return;
  if (Array.isArray(result?.items)) patchBotUi({ pluginConnectors: result.items });
}
let failed = false;
export function needsBotSnapshot() { return failed; }
/** Another Bot is on screen now: reads of the previous one must not land. */
export function supersedeBotSnapshot() { request++; }
/** A feature can be unloaded while slower, unrelated refreshes are still in flight. */
export function withdrawBotFeature(key: BotFeature) {
  request++;
  botDataStore.set(prev => ({ ...prev, features: { ...featuresOf(prev), [key]: false } }));
}

export function withdrawConnector(key: BotConnectorPluginKey) {
  request++;
  botDataStore.set(prev => ({
    ...prev,
    connectorPlugins: { ...mountedConnectors(prev), [key]: false },
    pendingApprovals: prev.pendingApprovals.filter(item => item.connectorSource !== key),
  }));
}

export function withdrawAccount(key: AccountProvider) {
  request++;
  catalogRequest++;
  const marker = accountProviders[key].marker;
  const source = key === "google" ? "gmail" : "github";
  botDataStore.set(prev => ({
    ...prev, connectors: prev.connectors.filter(item => item.id !== marker),
    pendingApprovals: prev.pendingApprovals.filter(item => item.connectorSource !== source),
  }));
}

export function suspendBotFeatures() {
  request++;
  connectionEpoch++;
  failed = true;
  catalogRequest++;
  botDataStore.set(prev => ({ ...prev, features: noFeatures, connectorPlugins: noConnectors,
    connectors: prev.connectors.filter(item => !accountKeys.some(key => accountProviders[key].marker === item.id)),
    pendingApprovals: prev.pendingApprovals.filter(item => !item.connectorSource),
  }));
}

/** Read readiness before making any optional requests. Never join an earlier host's refresh. */
export function refreshBotSnapshot(rpc: BotRpcClient) {
  const id = ++request;
  const pending = fetchSnapshot(rpc, id);
  if (id === request) latest.set(sources.get(rpc) ?? rpc, { id, pending });
  return pending;
}

/** The feature center needs an authoritative read. Follow newer reads from this same live
 * connection instead of superseding them in turn when multiple panes refresh together. */
export async function readFeatureCenterSnapshot(rpc: BotRpcClient) {
  const epoch = connectionEpoch;
  const source = sources.get(rpc) ?? rpc;
  let pending = refreshBotSnapshot(rpc);
  for (;;) {
    const value = await pending;
    if (epoch !== connectionEpoch || !rpc.getSnapshot().connected) return null;
    const current = latest.get(source);
    if (!current || current.id !== request) return null;
    if (pending === current.pending) return value;
    pending = current.pending;
  }
}

async function fetchSnapshot(rpc: BotRpcClient, generation: number) {
  try {
    const result = await rpc.call("bot.getSnapshot", botParams("bot.getSnapshot", {}));
    if (generation !== request) return null;
    if (!result || typeof result.mainSessionId !== "string") throw new Error("缺少分身状态");
    botDataStore.set(result);
    failed = false;
    return result;
  } catch {
    if (generation === request) suspendBotFeatures();
    return null;
  }
}
