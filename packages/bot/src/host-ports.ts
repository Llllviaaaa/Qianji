/**
 * What Bot needs from the process hosting it. `@qianji/host` passes its
 * `PluginManager` and `WebServer`, which satisfy these.
 */
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { PluginConnectorManifest, PluginInfo, PluginModeScopes, PluginTargetMode } from "@qianji/protocol";

export interface BotPluginCandidate {
  tier?: PluginInfo["tier"];
  name: string;
  enabled: boolean;
  targets: PluginTargetMode[];
  scopes: PluginModeScopes;
  connectors?: PluginConnectorManifest[];
  configSchema?: Record<string, unknown>;
  publicConfig?: Record<string, unknown>;
}

export interface BotPluginDirectory {
  getCandidate(id: string): BotPluginCandidate | undefined;
  isPluginEnabledForMode(id: string, mode: PluginTargetMode): boolean;
  list(): Promise<PluginInfo[]>;
  setScope(id: string, mode: PluginTargetMode, modeEnabled: boolean): Promise<unknown>;
}

export interface BotUpgradeServer {
  boundPort(): number | null;
  registerUpgrade(route: {
    path: string;
    handler: (req: IncomingMessage, socket: Duplex, head: Buffer) => void | Promise<void>;
  }): () => void;
}
