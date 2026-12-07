/**
 * Small plugins that only the Host mounts, with no package of their own;
 * `builtinPluginDefinitions` (agent-plugins.ts) wires them in.
 */
import type { Context } from "@deepseek-ai/cordis";
import type { SecretStore } from "@qianji/llm";
import "@qianji/permissions";
import "@qianji/session";
import * as toolBash from "@qianji/tool-bash";
import "@qianji/tools";
import { fileSecretStore, type SecretCodec } from "./secrets.ts";

export type SecretStorePluginConfig =
  | { file: string; codec: SecretCodec }
  | { store: SecretStore };

/** Registers secrets.dat (or a pre-built SecretStore) for `{ secret }` refs and plugin secrets. */
export const secretStore = {
  name: "qianji-secret-store",
  inject: ["credentials"],
  apply(ctx: Context, config: SecretStorePluginConfig) {
    const store = "store" in config ? config.store : fileSecretStore(config.file, config.codec);
    ctx.effect(() => ctx.credentials.registerStore(store), "secret store: secrets.dat");
  },
};

/** Exposes `config.reload` when an RPC gateway is attached. */
export const configRpcPlugin = {
  name: "qianji-config-rpc",
  inject: ["rpc"],
  apply(ctx: Context, config: { reload: () => Promise<string[]> }) {
    ctx.effect(
      () => ctx.rpc.method("config.reload", async () => ({ reloaded: await config.reload() })),
      "config.reload",
    );
  },
};

/** Reloadable lightweight sandbox policy for `bash` (M4.3). */
export const bashSandboxPlugin = {
  name: "qianji-bash-sandbox",
  inject: ["tools", "sessions"],
  apply(ctx: Context) {
    ctx.plugin(toolBash.BashSandbox, { enabled: true });
    ctx.on("tools/pre-execute", async (call, env) => {
      if (call.name !== "bash" && call.name !== "powershell") return undefined;
      const botHarness = ctx.get("botHarness") as { ownsSession?: (id: string) => boolean } | undefined;
      if (botHarness?.ownsSession?.(env.sessionId) === true) return undefined;
      const permissions = ctx.get("permissions");
      if (permissions !== undefined) {
        const session = await ctx.sessions.get(env.sessionId);
        const effective = session === undefined ? permissions.defaultModes().effective : permissions.modes(session).effective;
        if (effective === "full-access") return undefined;
      }
      const command = typeof call.args.command === "string" ? call.args.command : "";
      const violation = toolBash.inspectSandboxedCommand(command);
      return violation === undefined ? undefined : { deny: true, reason: violation };
    });
  },
};
