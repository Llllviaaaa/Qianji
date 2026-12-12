/** One identity for the Bot directory, policy checks, and write approvals. */
import { createHash } from "node:crypto";
import type { PluginConnectorManifest } from "@qianji/protocol";
import type { ToolDefinition } from "@qianji/tools";
import type { BotPluginDirectory } from "../host-ports.ts";
import type { HostConnectorsService } from "../plugin-connectors.ts";

export function pluginBinding(pluginId: string, config: Record<string, unknown> = {}) {
  return createHash("sha256").update(JSON.stringify([pluginId, config])).digest("hex");
}

export function listConnectorsForPlugin(
  pluginId: string,
  pluginName: string,
  manifestConnectors: readonly PluginConnectorManifest[] | undefined,
  connectorsSvc: HostConnectorsService | undefined,
): PluginConnectorManifest[] {
  const byId = new Map<string, PluginConnectorManifest>();
  for (const m of manifestConnectors ?? []) {
    byId.set(m.id, m);
  }
  for (const reg of connectorsSvc?.listByPlugin(pluginId) ?? []) {
    if (reg.dedicatedSettings) continue;
    const existing = byId.get(reg.id);
    const runtimeManifest = connectorsSvc?.toManifest(reg, pluginName);
    if (runtimeManifest) {
      byId.set(reg.id, existing ? { ...runtimeManifest, ...existing } : runtimeManifest);
    }
  }
  return [...byId.values()];
}

export function resolvePluginConnectorIdForTool(
  def: ToolDefinition,
  manager: BotPluginDirectory | undefined,
  connectorsSvc: HostConnectorsService | undefined,
): string | undefined {
  if (def.connectorId) return def.connectorId;
  if (!def.pluginId) return undefined;
  const candidate = manager?.getCandidate(def.pluginId);
  const connectors = listConnectorsForPlugin(
    def.pluginId,
    candidate?.name ?? def.pluginId,
    candidate?.connectors,
    connectorsSvc,
  );
  return connectors.length === 1 ? connectors[0]?.id : undefined;
}
