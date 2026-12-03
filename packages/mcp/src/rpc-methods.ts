/**
 * JSON-RPC method registration (`mcp.*`) and `mcp/changed` notifications for
 * `@qianji/mcp`.
 */
import type { Context } from "@deepseek-ai/cordis";
import {
  ErrorCode,
  errorMessage,
  isRecord,
  type McpGetPromptResult,
  type McpPromptsResult,
  type McpReadResourceResult,
  type McpResourcesResult,
  type McpServerStatus,
  type McpStatusResult,
} from "@qianji/protocol";
import { RpcError } from "@qianji/rpc";
import type { Mcp } from "./index.ts";

function recordOf(params: unknown): Record<string, unknown> {
  if (params === undefined || params === null) return {};
  if (!isRecord(params)) {
    throw new RpcError(ErrorCode.InvalidParams, "params must be an object");
  }
  return params;
}

function optionalStr(p: Record<string, unknown>, key: string): string | undefined {
  const raw = p[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") throw new RpcError(ErrorCode.InvalidParams, `${key} must be a string`);
  const trimmed = raw.trim();
  return trimmed === "" ? undefined : trimmed;
}

function requiredStr(p: Record<string, unknown>, key: string): string {
  const value = optionalStr(p, key);
  if (value === undefined) throw new RpcError(ErrorCode.InvalidParams, `${key} must be a non-empty string`);
  return value;
}

export function registerMcpRpcMethods(ctx: Context, mcp: Mcp, isClosed: () => boolean): void {
  ctx.inject(["rpc"], (rpcCtx) => {
    let rpcActive = true;
    rpcCtx.effect(() => () => {
      rpcActive = false;
    }, "mcp: rpc scope");

    const formatMcpStatuses = (): McpServerStatus[] =>
      mcp.statuses().map(({ config, connected, toolCount, protocolVersion, hasResources, hasPrompts, error }) => ({
        id: config.id,
        name: config.name || config.id,
        transport: config.transport,
        connected,
        toolCount,
        ...(protocolVersion === undefined ? {} : { protocolVersion }),
        resources: hasResources === true,
        prompts: hasPrompts === true,
        ...(error === undefined ? {} : { error }),
      }));

    const broadcastChanged = () => {
      if (rpcActive && !isClosed()) {
        rpcCtx.rpc.broadcast("mcp/changed", { servers: formatMcpStatuses() });
      }
    };

    rpcCtx.on("mcp/changed", broadcastChanged);
    void mcp.ready.then(broadcastChanged);

    const methods: Record<string, (params: unknown) => unknown> = {
      "mcp.status": async (): Promise<McpStatusResult> => {
        await mcp.ready;
        return { servers: formatMcpStatuses() };
      },

      "mcp.reconnect": async (params): Promise<McpStatusResult> => {
        const p = recordOf(params);
        const serverId = optionalStr(p, "serverId");
        try {
          await mcp.reconnect(serverId);
        } catch (error) {
          throw new RpcError(ErrorCode.InvalidParams, errorMessage(error));
        }
        return { servers: formatMcpStatuses() };
      },

      "mcp.resources": async (params): Promise<McpResourcesResult> => {
        const p = recordOf(params);
        const serverId = optionalStr(p, "serverId");
        try {
          const resources = await mcp.listAllResources(serverId);
          return { resources };
        } catch (error) {
          throw new RpcError(ErrorCode.InvalidParams, errorMessage(error));
        }
      },

      "mcp.readResource": async (params): Promise<McpReadResourceResult> => {
        const p = recordOf(params);
        const serverId = optionalStr(p, "serverId");
        const uri = requiredStr(p, "uri");
        try {
          return await mcp.readServerResource(serverId, uri);
        } catch (error) {
          throw new RpcError(ErrorCode.InvalidParams, errorMessage(error));
        }
      },

      "mcp.prompts": async (params): Promise<McpPromptsResult> => {
        const p = recordOf(params);
        const serverId = optionalStr(p, "serverId");
        try {
          const prompts = await mcp.listAllPrompts(serverId);
          return { prompts };
        } catch (error) {
          throw new RpcError(ErrorCode.InvalidParams, errorMessage(error));
        }
      },

      "mcp.getPrompt": async (params): Promise<McpGetPromptResult> => {
        const p = recordOf(params);
        const serverId = optionalStr(p, "serverId");
        const name = requiredStr(p, "name");
        const rawArgs = p.arguments;
        const args: Record<string, string> = {};
        if (rawArgs !== undefined) {
          if (!isRecord(rawArgs)) {
            throw new RpcError(ErrorCode.InvalidParams, "arguments must be a string map");
          }
          for (const [key, value] of Object.entries(rawArgs)) {
            if (typeof value === "string") args[key] = value;
          }
        }
        try {
          return await mcp.getServerPrompt(serverId, name, args);
        } catch (error) {
          throw new RpcError(ErrorCode.InvalidParams, errorMessage(error));
        }
      },
    };

    for (const [method, handler] of Object.entries(methods)) {
      rpcCtx.effect(() => rpcCtx.rpc.method(method, handler), `mcp: ${method}`);
    }
  });
}
