import type { BotRpcClient } from "@qianji/client";

export function stdioFields(command: string, args: readonly string[]) {
  return { command, args: [...args] };
}

export async function reconnectBotMcp(rpc: BotRpcClient, serverId: string) {
  try {
    const result = await rpc.call("mcp.reconnect", { serverId });
    return result.servers.find((server) => server.id === serverId)?.connected === true;
  } catch {
    return false;
  }
}
