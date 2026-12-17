/** The Host's `bot.group.*` methods over {@link BotGroups}. */
import type { Context } from "@deepseek-ai/cordis";
import { isRecord, type BotGroupReply } from "@qianji/protocol";
import { asObject, reqString } from "@qianji/rpc";
import type { BotGroups } from "./bot-groups.ts";
import { refused } from "./bot-roster.ts";

function replyOf(raw: unknown): BotGroupReply | undefined {
  if (!isRecord(raw)) return undefined;
  if (raw.mode === "all" || raw.mode === "mentions") return { mode: raw.mode };
  if (raw.mode === "bot" && typeof raw.botId === "string") return { mode: "bot", botId: raw.botId };
  return undefined;
}

export function registerBotGroupsRpc(ctx: Context, groups: BotGroups, notify: (reason: string) => void): void {
  const changed = () => {
    notify("group-changed");
    return groups.list();
  };
  ctx.rpc.method("bot.group.list", () => ({ groups: groups.list() }));
  ctx.rpc.method("bot.group.get", (raw) => refused(() => ({ group: groups.view(reqString(asObject(raw), "id")) })));
  ctx.rpc.method("bot.group.create", async (raw) => {
    const p = asObject(raw);
    const reply = replyOf(p.reply);
    const group = await refused(() => groups.create({ name: reqString(p, "name"), memberIds: p.memberIds, ...(reply ? { reply } : {}) }));
    return { group, groups: changed() };
  });
  ctx.rpc.method("bot.group.update", async (raw) => {
    const p = asObject(raw);
    const reply = replyOf(p.reply);
    await refused(() => groups.update(reqString(p, "id"), {
      ...(typeof p.name === "string" ? { name: p.name } : {}),
      ...(p.memberIds !== undefined ? { memberIds: p.memberIds } : {}),
      ...(reply ? { reply } : {}),
    }));
    return { groups: changed() };
  });
  ctx.rpc.method("bot.group.delete", async (raw) => {
    await refused(() => groups.delete(reqString(asObject(raw), "id")));
    return { groups: changed() };
  });
  ctx.rpc.method("bot.group.send", async (raw) => {
    const p = asObject(raw);
    const group = await refused(() => groups.send(reqString(p, "id"), typeof p.text === "string" ? p.text : "", p.images));
    notify("group-changed");
    return { group };
  });
  ctx.rpc.method("bot.group.search", (raw) => {
    const p = asObject(raw);
    return { hits: groups.search(reqString(p, "query"), typeof p.limit === "number" ? p.limit : undefined), chats: groups.groupChats() };
  });
  ctx.rpc.method("bot.group.retry", async (raw) => {
    const p = asObject(raw);
    const group = await refused(() => groups.retry(reqString(p, "id"), reqString(p, "messageId")));
    notify("group-changed");
    return { group };
  });
  ctx.rpc.method("bot.group.image", (raw) => {
    const p = asObject(raw);
    return refused(() => groups.image(reqString(p, "id"), reqString(p, "imageId")));
  });
  ctx.rpc.method("bot.group.stop", async (raw) => ({ group: await refused(() => groups.stop(reqString(asObject(raw), "id"))) }));
}
