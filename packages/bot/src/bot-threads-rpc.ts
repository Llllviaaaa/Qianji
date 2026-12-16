/**
 * JSON-RPC 2.0 `bot.sideChat.*`, `bot.sideGroup.*` & `bot.activity.getTrace` endpoints.
 */
import type { Context } from "@deepseek-ai/cordis";
import type {
  BotActivityGetTraceResult,
  BotChannelColor,
  BotSideChatUpdateResult,
} from "@qianji/protocol";
import { asObject, reqString } from "@qianji/rpc";
import type { BotStateStore } from "./store.ts";
import { createSideGroup, deleteSideGroup, renameSideGroup } from "./store-channels.ts";

export function registerBotThreadsRpc(
  rpcCtx: Context,
  store: BotStateStore,
  notifyUpdated: (reason: string) => void,
): void {
  rpcCtx.rpc.method("bot.sideChat.create", async (raw) => {
    const p = asObject(raw);
    const thread = await store.createSideChat(typeof p.title === "string" ? p.title : undefined, p.kind === "session" ? "session" : undefined);
    notifyUpdated("side-chat-created");
    return { thread };
  });

  rpcCtx.rpc.method("bot.sideChat.update", async (raw): Promise<BotSideChatUpdateResult> => {
    const p = asObject(raw);
    const id = reqString(p, "id");
    const thread = await store.updateSideChat({
      id,
      ...(typeof p.title === "string" ? { title: p.title } : {}),
      ...(typeof p.pinned === "boolean" ? { pinned: p.pinned } : {}),
      ...(typeof p.archived === "boolean" ? { archived: p.archived } : {}),
      ...(typeof p.instructions === "string" ? { instructions: p.instructions } : {}),
      // Unknown colors are rejected by the store.
      ...(typeof p.color === "string" ? { color: p.color as BotChannelColor | "" } : {}),
      ...(typeof p.groupId === "string" ? { groupId: p.groupId } : {}),
    });
    if (thread !== null) {
      notifyUpdated("side-chat-updated");
    }
    return { thread };
  });

  rpcCtx.rpc.method("bot.sideChat.delete", async (raw) => {
    const p = asObject(raw);
    await store.deleteSideChat(reqString(p, "id"));
    notifyUpdated("side-chat-deleted");
    return { ok: true };
  });

  rpcCtx.rpc.method("bot.sideGroup.create", async (raw) => {
    const name = reqString(asObject(raw), "name");
    const group = await store.editState((st) => createSideGroup(st, name));
    notifyUpdated("side-group-created");
    return { group };
  });

  rpcCtx.rpc.method("bot.sideGroup.update", async (raw) => {
    const p = asObject(raw);
    const id = reqString(p, "id");
    const name = reqString(p, "name");
    const group = await store.editState((st) => renameSideGroup(st, id, name));
    if (group !== null) notifyUpdated("side-group-updated");
    return { group };
  });

  rpcCtx.rpc.method("bot.sideGroup.delete", async (raw) => {
    const id = reqString(asObject(raw), "id");
    await store.editState((st) => deleteSideGroup(st, id));
    notifyUpdated("side-group-deleted");
    return { ok: true };
  });

  rpcCtx.rpc.method("bot.activity.getTrace", async (raw): Promise<BotActivityGetTraceResult> => {
    const p = asObject(raw);
    return store.getActivityTrace({
      ...(typeof p.activityId === "string" && p.activityId.trim() !== "" ? { activityId: p.activityId.trim() } : {}),
      ...(typeof p.sessionId === "string" && p.sessionId.trim() !== "" ? { sessionId: p.sessionId.trim() } : {}),
    });
  });
}
