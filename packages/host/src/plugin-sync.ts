import type { PluginManager } from "./plugin-manager.ts";

/** `manager.sync` that logs which plugins it loaded; both Host harnesses boot and reload through it. */
export function loggedPluginSync(manager: PluginManager, logger: { info(format: string, ...args: unknown[]): void }) {
  return async (options?: Parameters<PluginManager["sync"]>[0]) => {
    const changed = await manager.sync(options);
    if (changed.length > 0) logger.info("loaded %s", changed.join(", "));
    return changed;
  };
}
