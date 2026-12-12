/**
 * Built-in Agent plugin development tools (Phase 3):
 * - `qianji_inspect` (`readOnly: true`, always active): approval-free runtime introspection
 *   across Host services, Cordis events, live RPC methods, shared modules, client slots,
 *   `--qj-*` theme tokens, and live plugin status (including frontend `clientError` stacks).
 * - `plugin_manager` (`deferred: true, group: "plugin_dev"`): approval-free `list` & `verify`
 *   pre-flight compiler/manifest checks, plus confirmation-gated `scaffold`, `install_local`,
 *   `reload`, `enable`, `disable`, `configure`, and `remove`.
 */
import type { Context } from "@deepseek-ai/cordis";
import {
  CLIENT_SDK_EXPORTS,
  CORE_SLOT_CATALOG,
  CLIENT_SHARED_EXTERNALS,
} from "@qianji/protocol";
import { textOutput } from "@qianji/tools";
import "@qianji/permissions";
import "@qianji/session";
import "@qianji/ui";
import { HOST_SHARED_MODULES } from "./plugin-bridge.ts";
import {
  executePluginManagerAction,
  resolvePluginTypesDir,
  summarizePluginInfo,
  type PluginDevToolsConfig,
} from "./plugin-dev-actions.ts";
import {
  CORDIS_EVENTS_CATALOG,
  FEATURE_FACTORY_CATALOG,
  FEATURE_SLOT_CATALOG,
  HOST_SERVICE_CATALOG,
  INSPECT_TOPICS,
  THEME_TOKENS_CATALOG,
  type InspectTopic,
} from "./plugin-dev-catalog.ts";
import {
  buildCoreTopicsSummary,
  buildFrontendServicesInspection,
  buildPrimitivesInspection,
  buildSlotOwnersInspection,
  buildSlotTreeInspection,
} from "./plugin-inspect-core.ts";
import { PLUGIN_TEMPLATE_KINDS } from "./plugin-scaffold.ts";
import { registerPluginSearchTool } from "./plugin-search.ts";
import "./rpc.ts";

export const name = "qianji-plugin-dev-tools";
export const inject = ["tools", "sessions", "ui"];

export type { InspectTopic, PluginDevToolsConfig };
export type { PluginTemplateKind } from "./plugin-scaffold.ts";
export { PLUGIN_TEMPLATE_KINDS, scaffoldPluginFiles } from "./plugin-scaffold.ts";
export { verifyPluginDirectory, type PluginVerifyReport } from "./plugin-verify.ts";
export { CORDIS_EVENTS_CATALOG, HOST_SERVICE_CATALOG, INSPECT_TOPICS, THEME_TOKENS_CATALOG };

export function apply(ctx: Context, config: PluginDevToolsConfig): void {
  registerPluginSearchTool(ctx, config.manager);
  ctx.tools.register({
    name: "qianji_inspect",
    description:
      "Read-only runtime introspection of Qianji's plugin architecture: active Host/Client Cordis services, events, live JSON-RPC methods, shared modules, client slots & their hierarchical `slot_tree`, `frontend_services`, `slot_owners` & Safe Mode rules, `@qianji/client-primitives`, `--qj-*` CSS tokens, and live plugin states.",
    readOnly: true,
    parameters: {
      type: "object",
      properties: {
        topic: {
          type: "string",
          description: `Inspection topic: ${INSPECT_TOPICS.map((item) => `"${item}"`).join(" | ")}`,
        },
        pluginId: {
          type: "string",
          description: "Optional plugin ID filter when topic is 'plugins' or 'all'",
        },
      },
    },
    async execute(args, env) {
      const rawTopic = typeof args.topic === "string" && args.topic.trim() !== "" ? args.topic.trim() : "all";
      const validTopics = new Set<InspectTopic>(INSPECT_TOPICS);
      if (!validTopics.has(rawTopic as InspectTopic)) {
        return textOutput(
          `Unknown topic "${rawTopic}". Expected one of: ${INSPECT_TOPICS.join(", ")}.`,
          true,
        );
      }
      const topic = rawTopic as InspectTopic;
      const pluginIdFilter = typeof args.pluginId === "string" && args.pluginId.trim() !== ""
        ? args.pluginId.trim()
        : undefined;

      const payload: Record<string, unknown> = {};

      if (topic === "all" || topic === "services") {
        const mountedHostServices = HOST_SERVICE_CATALOG
          .filter((item) => item.plane === "host" && ctx.get(item.name) !== undefined)
          .map((item) => item.name);
        payload.services = {
          mountedOnHost: mountedHostServices,
          catalog: HOST_SERVICE_CATALOG,
          registeredToolsCount: ctx.tools.listDefinitions().length,
        };
      }
      if (topic === "all" || topic === "events") payload.events = CORDIS_EVENTS_CATALOG;
      if (topic === "all" || topic === "rpc_methods") {
        const rpc = ctx.get("rpc");
        payload.rpcMethods = rpc !== undefined ? rpc.methods() : [];
      }
      if (topic === "all" || topic === "shared_modules") {
        payload.sharedModules = {
          host: Object.keys(HOST_SHARED_MODULES).sort(),
          client: [...CLIENT_SHARED_EXTERNALS],
          pluginTypesDir: resolvePluginTypesDir(config) ?? null,
        };
      }
      if (topic === "all" || topic === "client_slots") {
        payload.clientSlots = {
          slots: CORE_SLOT_CATALOG, featureSlots: FEATURE_SLOT_CATALOG,
          featureFactories: FEATURE_FACTORY_CATALOG, sdk: CLIENT_SDK_EXPORTS,
        };
      }
      if (topic === "slot_tree") payload.slotTree = buildSlotTreeInspection();
      if (topic === "frontend_services") payload.frontendServices = buildFrontendServicesInspection();
      if (topic === "primitives") payload.primitives = buildPrimitivesInspection();
      if (topic === "all" || topic === "theme_tokens") payload.themeTokens = THEME_TOKENS_CATALOG;

      const needsPluginList = topic === "all" || topic === "plugins" || topic === "slot_owners";
      const manager = needsPluginList ? config.manager() : undefined;
      const listedPlugins = manager !== undefined ? await manager.list(env.cwd) : undefined;
      const externalClients = (listedPlugins ?? [])
        .filter((item) => item.tier !== "builtin" && item.hasClient && item.enabled)
        .map(summarizePluginInfo);

      if (topic === "slot_owners") {
        payload.slotOwners = buildSlotOwnersInspection(externalClients);
      } else if (topic === "all") {
        Object.assign(payload, buildCoreTopicsSummary(externalClients));
      }

      if (topic === "all" || topic === "plugins") {
        if (listedPlugins === undefined) {
          payload.plugins = { available: false, items: [] };
        } else {
          const filtered = pluginIdFilter === undefined
            ? listedPlugins
            : listedPlugins.filter((item) => item.id === pluginIdFilter);
          payload.plugins = {
            available: true,
            count: filtered.length,
            items: filtered.map(summarizePluginInfo),
          };
        }
      }

      const pretty = JSON.stringify(payload, null, 2);
      return textOutput(pretty.length > 45_000 ? JSON.stringify(payload) : pretty);
    },
  });

  ctx.tools.register({
    name: "plugin_manager",
    description:
      "Manage and verify Qianji plugins. Actions `list` and `verify` are read-only and approval-free (always run `verify` before `install_local`). Mutating actions (`scaffold`, `install_local`, `reload`, `enable`, `disable`, `configure`, `remove`) request user confirmation unless in Full Access mode.",
    deferred: true,
    group: "plugin_dev",
    groupDescription: "Scaffold, pre-flight compile-check (`verify`), hot-link (`install_local`), reload, and configure Qianji plugins",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          description:
            'Action to execute: "list" | "verify" | "scaffold" | "install_local" | "reload" | "enable" | "disable" | "configure" | "remove"',
        },
        id: {
          type: "string",
          description: "Plugin identifier (required for scaffold, enable, disable, configure, remove; optional for reload/list)",
        },
        dir: {
          type: "string",
          description: "Plugin directory path (relative to workspace or absolute) for verify, scaffold, or install_local",
        },
        target: {
          type: "string",
          description: "Alias of `dir` (plugin directory path for verify, scaffold, or install_local)",
        },
        link: {
          type: "boolean",
          description: "For `install_local`: link directory in place for live HMR (default true)",
        },
        watch: {
          type: "boolean",
          description: "For `install_local`: watch source files for live HMR (default true)",
        },
        template: {
          type: "string",
          description: `Scaffold template: ${PLUGIN_TEMPLATE_KINDS.map((item) => `"${item}"`).join(" | ")} (default "fullstack-panel")`,
        },
        name: {
          type: "string",
          description: "Human-readable plugin display title for `scaffold`",
        },
        description: {
          type: "string",
          description: "Short plugin description for `scaffold`",
        },
        config: {
          type: "object",
          description: "Configuration object for `configure`",
        },
      },
      required: ["action"],
    },
    execute: (args, env) => executePluginManagerAction(ctx, config, args, env),
  });
}
