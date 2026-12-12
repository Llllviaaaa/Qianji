import type { Context } from "@deepseek-ai/cordis";
import { BOT_CONNECTOR_PLUGIN_IDS, BOT_FEATURE_IDS, type BotConnectorPluginKey, type PluginDependency } from "@qianji/protocol";
import type { RpcMethodTable } from "@qianji/rpc";
import { profiles, profileKeys } from "./connectors/legacy-profiles.ts";
import { connectorFactories } from "./connectors/standard-providers.ts";
import { ConnectorHub } from "./connectors/connector-hub.ts";
import type { ProcessProbeFn } from "./connectors/process-sensor.ts";

/** Direct library users get the same adapters without a Cordis plugin manager. */
export function createConnectorHub(probe: ProcessProbeFn | undefined, managed: boolean) {
  return new ConnectorHub(probe, managed ? undefined : connectorFactories);
}

function connector(key: BotConnectorPluginKey, name: string, description: string) {
  const id = BOT_CONNECTOR_PLUGIN_IDS[key];
  const create = connectorFactories[key];
  const plugin = {
    name: id,
    inject: ["botConnectorRuntime", "rpc", "connectors"],
    apply(ctx: Context) {
      const { store, notifyUpdated } = ctx.botConnectorRuntime;
      const connectorId = "builtin:" + key;
      ctx.connectors.register({
        id: connectorId, pluginId: id, name, tagline: description, dedicatedSettings: true,
        mount(signal) {
          store.connectorsHub.mount(key, signal, create);
          signal.addEventListener("abort", () => notifyUpdated("connector-unmounted", { pluginId: id }), { once: true });
        },
      });
      const owner = ctx.connectors.get(connectorId);
      if (!owner) throw new Error("Connector failed to mount " + id);
      const method = `bot.connector.${key}.test` as const;
      const test: NonNullable<RpcMethodTable<[]>[typeof method]> = async () => {
        owner.signal.throwIfAborted();
        const result = await store.testConnector(key, owner.signal);
        owner.signal.throwIfAborted();
        notifyUpdated("connector-tested", { pluginId: id });
        return result;
      };
      ctx.rpc.method(method, test);
      notifyUpdated("connector-mounted", { pluginId: id });
    },
  };
  const dependencies: PluginDependency[] = key === "processes"
    ? [{ id: BOT_FEATURE_IDS.patrol, required: true, reason: "进程感知和进程监听工具需要自动巡检" }]
    : [];
  return { id, name, description, plugin, dependencies };
}

export const botConnectorPlugins = profileKeys.map(key => connector(key, profiles[key].name, profiles[key].description));
