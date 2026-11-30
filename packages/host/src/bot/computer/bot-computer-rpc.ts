/**
 * JSON-RPC 2.0 `bot.computer.*` endpoints (`packages/host/src/bot/computer/bot-computer-rpc.ts`).
 *
 * Implements the 6 endpoints in `BotComputerRpcMethodMap`:
 * - `bot.computer.getSnapshot`
 * - `bot.computer.boxAction`
 * - `bot.computer.executionNode.save`
 * - `bot.computer.executionNode.test`
 * - `bot.computer.localPermission.set`
 * - `bot.computer.handoff`
 */
import type { Context } from "@deepseek-ai/cordis";
import {
  ErrorCode,
  type BotBoxActionKind,
  type BotExecutionNodeConfigInput,
  type LocalToolPermission,
} from "@qianji/protocol";
import { RpcError } from "@qianji/rpc";
import type { BotStateStore } from "../store.ts";
import { LocalPathGuardError } from "./local-path-guard.ts";

type Params = Record<string, unknown>;

const VALID_BOX_ACTIONS = new Set<BotBoxActionKind>(["start", "stop", "restart", "recreate"]);
const VALID_PERMISSIONS = new Set<LocalToolPermission>(["ask", "always", "never"]);

function asObject(raw: unknown): Params {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new RpcError(ErrorCode.InvalidParams, "params must be an object");
  }
  return raw as Params;
}

function parseExecutionNodeInput(p: Params): BotExecutionNodeConfigInput {
  return {
    ...(typeof p.enabled === "boolean" ? { enabled: p.enabled } : {}),
    ...(typeof p.name === "string" ? { name: p.name } : {}),
    ...(typeof p.url === "string" ? { url: p.url } : {}),
    ...(typeof p.privateNetwork === "boolean" ? { privateNetwork: p.privateNetwork } : {}),
    ...(typeof p.token === "string" ? { token: p.token } : {}),
    ...(typeof p.clearToken === "boolean" ? { clearToken: p.clearToken } : {}),
  };
}

function rethrowComputerError(err: unknown): never {
  if (err instanceof RpcError) throw err;
  if (err instanceof LocalPathGuardError) {
    throw new RpcError(ErrorCode.InvalidParams, err.message);
  }
  const message = err instanceof Error ? err.message : String(err);
  if (/Invalid execution node|Execution node .* required|Use HTTPS/i.test(message)) {
    throw new RpcError(ErrorCode.InvalidParams, message);
  }
  throw new RpcError(ErrorCode.InternalError, message);
}

export function registerBotComputerRpc(
  rpcCtx: Context,
  store: BotStateStore,
  notifyUpdated: (reason: string) => void,
): void {
  store.computer.attachBroadcaster((channel, payload) => {
    rpcCtx.rpc.broadcast(channel, payload);
  });
  rpcCtx.effect(() => () => {
    store.computer.attachBroadcaster(undefined);
  });

  rpcCtx.rpc.method("bot.computer.getSnapshot", async () => {
    return store.computer.getSnapshot().catch(rethrowComputerError);
  });

  rpcCtx.rpc.method("bot.computer.boxAction", async (raw) => {
    const p = asObject(raw);
    const action = p.action as BotBoxActionKind;
    if (typeof action !== "string" || !VALID_BOX_ACTIONS.has(action)) {
      throw new RpcError(ErrorCode.InvalidParams, `Invalid box action: ${String(p.action)}`);
    }
    const res = await store.computer.performBoxAction(action).catch(rethrowComputerError);
    notifyUpdated("computer-box-action");
    return res;
  });

  rpcCtx.rpc.method("bot.computer.setupLocal", async () => {
    const res = await store.computer.setupLocalBox().catch(rethrowComputerError);
    notifyUpdated("computer-setup-local");
    return res;
  });

  rpcCtx.rpc.method("bot.computer.executionNode.save", async (raw) => {
    const p = asObject(raw);
    const res = await store.computer
      .saveExecutionNode(parseExecutionNodeInput(p))
      .catch(rethrowComputerError);
    notifyUpdated("computer-execution-node-saved");
    return res;
  });

  rpcCtx.rpc.method("bot.computer.executionNode.test", async (raw) => {
    const p = asObject(raw);
    return store.computer
      .testExecutionNode(parseExecutionNodeInput(p))
      .catch(rethrowComputerError);
  });

  rpcCtx.rpc.method("bot.computer.localPermission.set", async (raw) => {
    const p = asObject(raw);
    const permission = p.permission as LocalToolPermission;
    if (typeof permission !== "string" || !VALID_PERMISSIONS.has(permission)) {
      throw new RpcError(ErrorCode.InvalidParams, `Invalid local permission: ${String(p.permission)}`);
    }
    const res = await store.computer.setLocalPermission(permission).catch(rethrowComputerError);
    notifyUpdated("computer-local-permission");
    return res;
  });

  rpcCtx.rpc.method("bot.computer.handoff", async (raw) => {
    const p = asObject(raw);
    const action = p.action;
    if (action !== "request" && action !== "start" && action !== "release") {
      throw new RpcError(ErrorCode.InvalidParams, 'action must be "request", "start", or "release"');
    }
    const res = await store.computer
      .handoff({
        action,
        ...(typeof p.instruction === "string" ? { instruction: p.instruction } : {}),
        ...(typeof p.reason === "string" ? { reason: p.reason } : {}),
        ...(typeof p.targetUrlOrApp === "string" ? { targetUrlOrApp: p.targetUrlOrApp } : {}),
        ...(typeof p.sessionId === "string" ? { sessionId: p.sessionId } : {}),
      })
      .catch(rethrowComputerError);
    notifyUpdated("computer-handoff");
    return res;
  });
}
