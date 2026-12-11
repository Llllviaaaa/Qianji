import type {
  McpChangedNotification,
  McpGetPromptResult,
  McpPromptInfo,
  McpReadResourceResult,
  McpResourceInfo,
  McpServerStatus,
} from "@qianji/protocol";
import { harnessRuntimes, isRpcMethodNotFound } from "./harnessRuntime";

export const mcpClient = {
  async status(): Promise<McpServerStatus[]> {
    try {
      const { servers } = await harnessRuntimes.call("mcp.status");
      return servers;
    } catch (error) {
      if (isRpcMethodNotFound(error)) return [];
      throw error;
    }
  },

  async reconnect(serverId?: string): Promise<McpServerStatus[]> {
    try {
      const { servers } = await harnessRuntimes.call(
        "mcp.reconnect",
        serverId ? { serverId } : {},
      );
      return servers;
    } catch (error) {
      if (isRpcMethodNotFound(error)) return [];
      throw error;
    }
  },

  async resources(serverId?: string): Promise<McpResourceInfo[]> {
    try {
      const { resources } = await harnessRuntimes.call(
        "mcp.resources",
        serverId ? { serverId } : {},
      );
      return resources;
    } catch (error) {
      if (isRpcMethodNotFound(error)) return [];
      throw error;
    }
  },

  readResource(serverId: string, uri: string): Promise<McpReadResourceResult> {
    return harnessRuntimes.call("mcp.readResource", { serverId, uri });
  },

  async prompts(serverId?: string): Promise<McpPromptInfo[]> {
    try {
      const { prompts } = await harnessRuntimes.call(
        "mcp.prompts",
        serverId ? { serverId } : {},
      );
      return prompts;
    } catch (error) {
      if (isRpcMethodNotFound(error)) return [];
      throw error;
    }
  },

  getPrompt(serverId: string, name: string, args: Record<string, string> = {}): Promise<McpGetPromptResult> {
    return harnessRuntimes.call("mcp.getPrompt", {
      serverId,
      name,
      arguments: args,
    });
  },

  onChanged(listener: (payload: McpChangedNotification) => void): () => void {
    return harnessRuntimes.onNotification("mcp/changed", (params) => {
      listener(params as McpChangedNotification);
    });
  },
};
