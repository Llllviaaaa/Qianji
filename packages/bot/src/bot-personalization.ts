import type { Context } from "@deepseek-ai/cordis";
import { ErrorCode } from "@qianji/protocol";
import { asObject, RpcError } from "@qianji/rpc";
import type { BotStateStore } from "./store.ts";
import { readFileMtimeShortDate } from "./workspace-scanner.ts";

function contentOf(raw: unknown): string {
  const { content } = asObject(raw);
  if (typeof content !== "string") throw new RpcError(ErrorCode.InvalidParams, "content must be a string");
  return content;
}

export function registerBotSoul(ctx: Context, store: BotStateStore, notify: (reason: string) => void, signal?: AbortSignal) {
  ctx.rpc.method("bot.soul.get", async () => {
    const state = await store.ensureLoaded();
    signal?.throwIfAborted();
    return { content: store.readSoul(), updatedAt: state.soulUpdatedAt };
  });
  ctx.rpc.method("bot.soul.save", raw => {
    signal?.throwIfAborted();
    const saved = store.saveSoul(contentOf(raw));
    notify("soul-saved");
    return saved;
  });
}

export function registerBotMemory(ctx: Context, store: BotStateStore, notify: (reason: string) => void, signal?: AbortSignal) {
  ctx.rpc.method("bot.memory.get", () => {
    signal?.throwIfAborted();
    return { content: store.readMemory(), updatedAt: readFileMtimeShortDate(store.memoryFile) };
  });
  ctx.rpc.method("bot.memory.save", raw => {
    signal?.throwIfAborted();
    const saved = store.saveMemory(contentOf(raw));
    notify("memory-saved");
    return saved;
  });
}
