/**
 * JSON-RPC 2.0 `bot.computer.*` endpoints.
 *
 * Implements the 6 endpoints in `BotComputerRpcMethodMap`:
 * - `bot.computer.getSnapshot`
 * - `bot.computer.boxAction`
 * - `bot.computer.executionNode.save`
 * - `bot.computer.executionNode.test`
 * - `bot.computer.localPermission.set`
 * - `bot.computer.localSandbox.set`
 */
import type { Context } from "@deepseek-ai/cordis";
import {
  ErrorCode,
  type BotBoxActionKind,
  type BotExecutionNodeConfigInput,
  type LocalSandboxMode,
  type LocalToolPermission,
} from "@qianji/protocol";
import { asObject, rethrowRpcError, RpcError, type RpcParams } from "@qianji/rpc";
import { untilUnmount } from "../bot-features.ts";
import type { BotStateStore } from "../store.ts";
import { LocalPathGuardError } from "./local-path-guard.ts";

const VALID_BOX_ACTIONS = new Set<BotBoxActionKind>(["start", "stop", "restart", "recreate"]);
const VALID_PERMISSIONS = new Set<LocalToolPermission>(["ask", "always", "never"]);
const VALID_SANDBOX_MODES = new Set<LocalSandboxMode>(["sandboxed", "unsandboxed"]);

function parseExecutionNodeInput(p: RpcParams): BotExecutionNodeConfigInput {
  return {
    ...(typeof p.enabled === "boolean" ? { enabled: p.enabled } : {}),
    ...(typeof p.name === "string" ? { name: p.name } : {}),
    ...(typeof p.url === "string" ? { url: p.url } : {}),
    ...(typeof p.privateNetwork === "boolean" ? { privateNetwork: p.privateNetwork } : {}),
    ...(typeof p.token === "string" ? { token: p.token } : {}),
    ...(typeof p.clearToken === "boolean" ? { clearToken: p.clearToken } : {}),
  };
}

const classifyComputerError = (err: unknown, message: string): number | undefined => {
  if (err instanceof LocalPathGuardError) return ErrorCode.InvalidParams;
  if (/Invalid execution node|Execution node .* required|Use HTTPS/i.test(message)) {
    return ErrorCode.InvalidParams;
  }
  return undefined;
};

const handleComputerError = (err: unknown): never => rethrowRpcError(err, classifyComputerError);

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
    return store.computer.getSnapshot().catch(handleComputerError);
  });

  rpcCtx.rpc.method("bot.computer.boxAction", async (raw) => {
    const p = asObject(raw);
    const action = p.action as BotBoxActionKind;
    if (typeof action !== "string" || !VALID_BOX_ACTIONS.has(action)) {
      throw new RpcError(ErrorCode.InvalidParams, `Invalid box action: ${String(p.action)}`);
    }
    const res = await store.computer.performBoxAction(action).catch(handleComputerError);
    notifyUpdated("computer-box-action");
    return res;
  });

  rpcCtx.rpc.method("bot.computer.executionNode.save", async (raw) => {
    const p = asObject(raw);
    const res = await store.computer
      .saveExecutionNode(parseExecutionNodeInput(p))
      .catch(handleComputerError);
    notifyUpdated("computer-execution-node-saved");
    return res;
  });

  rpcCtx.rpc.method("bot.computer.executionNode.test", async (raw) => {
    const p = asObject(raw);
    return store.computer
      .testExecutionNode(parseExecutionNodeInput(p))
      .catch(handleComputerError);
  });

  rpcCtx.rpc.method("bot.computer.localPermission.set", async (raw) => {
    const p = asObject(raw);
    const permission = p.permission as LocalToolPermission;
    if (typeof permission !== "string" || !VALID_PERMISSIONS.has(permission)) {
      throw new RpcError(ErrorCode.InvalidParams, `Invalid local permission: ${String(p.permission)}`);
    }
    const res = await store.computer.setLocalPermission(permission).catch(handleComputerError);
    notifyUpdated("computer-local-permission");
    return res;
  });

  rpcCtx.rpc.method("bot.computer.localSandbox.set", async (raw) => {
    const p = asObject(raw);
    const sandboxMode = p.sandboxMode as LocalSandboxMode;
    if (typeof sandboxMode !== "string" || !VALID_SANDBOX_MODES.has(sandboxMode)) {
      throw new RpcError(ErrorCode.InvalidParams, `Invalid local sandbox mode: ${String(p.sandboxMode)}`);
    }
    const res = await store.computer.setLocalSandboxMode(sandboxMode).catch(handleComputerError);
    notifyUpdated("computer-local-sandbox");
    return res;
  });

}

export function registerBotHandoff(rpcCtx: Context, store: BotStateStore, notifyUpdated: (reason: string) => void, signal: AbortSignal): void {
  rpcCtx.rpc.method("bot.computer.handoff", async (raw) => {
    const p = asObject(raw);
    const action = p.action;
    if (action !== "request" && action !== "start" && action !== "release") {
      throw new RpcError(ErrorCode.InvalidParams, 'action must be "request", "start", or "release"');
    }
    signal.throwIfAborted();
    const res = await untilUnmount(signal, store.computer
      .handoff({
        action,
        ...(typeof p.instruction === "string" ? { instruction: p.instruction } : {}),
        ...(typeof p.reason === "string" ? { reason: p.reason } : {}),
        ...(typeof p.targetUrlOrApp === "string" ? { targetUrlOrApp: p.targetUrlOrApp } : {}),
        ...(typeof p.sessionId === "string" ? { sessionId: p.sessionId } : {}),
      })
      .catch(handleComputerError));
    signal.throwIfAborted();
    notifyUpdated("computer-handoff");
    return res;
  });
}
