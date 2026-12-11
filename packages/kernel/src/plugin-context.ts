/** Which plugin is mounting right now, so Tools and Connectors can attribute what it registers. */
import { AsyncLocalStorage } from "node:async_hooks";

const activePluginStorage = new AsyncLocalStorage<string>();

export function getCurrentMountingPluginId(): string | undefined {
  return activePluginStorage.getStore();
}

export function runWithPluginId<T>(pluginId: string, fn: () => T): T {
  return activePluginStorage.run(pluginId, fn);
}
