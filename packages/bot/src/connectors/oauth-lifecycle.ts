import type { McpHttpAuthProvider } from "@qianji/mcp";
import type { Tools } from "@qianji/tools";
import type { McpOAuthTokenStore } from "../mcp-oauth-store.ts";
import { untilUnmount } from "../bot-features.ts";
import type { NativeConnectors } from "./native.ts";
import { nativeVaultKey, presetOwner, validPresetTarget } from "./oauth-profiles.ts";

/** A manual MCP URL must never receive the native API account's bearer. */
export function mcpAuth(vault: McpOAuthTokenStore, native: NativeConnectors): McpHttpAuthProvider {
  const request = (method: "headers" | "onUnauthorized") => async (serverId: string, url: string) => {
    const id = serverId.trim();
    if (!validPresetTarget(id, url)) return;
    const provider = presetOwner(id);
    const owner = provider && native[provider]?.signal;
    if (provider && (!owner || owner.aborted)) return;
    const result = await vault[method](id, url);
    return owner?.aborted ? undefined : result;
  };
  return { headers: request("headers"), onUnauthorized: request("onUnauthorized") };
}

export function oauthTools(
  tools: Tools, pluginId: string, vault: McpOAuthTokenStore, lifetime: AbortSignal,
): Pick<Tools, "register"> {
  return {
    register(definition) {
      const key = definition.connectorId && nativeVaultKey(definition.connectorId);
      if (!key) throw new Error("Missing OAuth tool account " + definition.name);
      return tools.register({
        ...definition, pluginId,
        async execute(args, env) {
          const signal = AbortSignal.any([env.signal, lifetime, vault.lease(key)]);
          signal.throwIfAborted();
          const result = await untilUnmount(signal, Promise.resolve(definition.execute(args, { ...env, signal })));
          signal.throwIfAborted();
          return result;
        },
      });
    },
  };
}
