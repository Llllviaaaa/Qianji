import type { LlmRequest, StreamChunk } from "@qianji/llm";
import type { BotRosterEntry } from "@qianji/protocol";
import { expect, it } from "vitest";
import { setup } from "./bot-feature-fixture.ts";

it("keeps two support teams' saved habits separate after a Host restart", async () => {
  const h = await setup();
  const { bot } = await h.call("bot.roster.create", { displayName: "售后组" }) as { bot: BotRosterEntry };
  const sales = "报价单保留四十八小时";
  const returns = "签收退件后隔天回访";
  const previous = "签收退件后七天回访";
  h.store.saveMemory(sales);
  h.store.enterBot(bot.id, () => h.store.saveMemory(previous));
  h.store.enterBot(bot.id, () => h.store.saveMemory(returns));
  await h.restart();
  await h.toggle("bot-reflection", false);
  const { bots } = await h.call("bot.roster.list") as { bots: BotRosterEntry[] };
  expect(bots).toHaveLength(2);
  const model = { provider: "fixture", model: "test" };
  const requests: LlmRequest[] = [];
  h.ctx.llm.registerAdapter({ id: model.provider, name: "Local fixture", api: "fixture", baseUrl: "http://mock.local" }, {
    async *stream(req: LlmRequest): AsyncIterable<StreamChunk> {
      requests.push(req);
      yield { type: "text-delta", index: 0, text: "已核对交接规则" };
      yield { type: "finish", reason: "stop" };
    },
  });

  for (const entry of bots) {
    const [own, other] = entry.id === bot.id ? [returns, sales] : [sales, returns];
    const sessionId = entry.mainSessionId;
    const session = await h.ctx.sessions.get(sessionId);
    const harness = h.ctx.botHarness;
    if (!session || !harness) throw new Error("Missing Bot session");
    session.setModel(model);
    const cwd = entry.botCwd;
    // Normal chat, the shared prompt builder and desktop_memory each resolve
    // the owner independently. All three must expose the same current file.
    harness.prompt(session, [{ type: "text", text: "请检查本月交接规则" }]);
    await harness.idle(sessionId);
    const prompt = await h.ctx.systemPrompt.build({ sessionId, cwd, model, tools: [] });
    const memory = await h.ctx.tools.execute({ id: "read", name: "desktop_memory", args: { action: "read" } },
      { sessionId, cwd, signal: new AbortController().signal });
    for (const text of [requests.find(r => r.sessionId === sessionId)?.system, prompt, JSON.stringify(memory.content)]) {
      expect(text).toContain(own);
      expect(text).not.toContain(other);
      expect(text).not.toContain(previous);
    }
  }
  expect(requests).toHaveLength(2);
}, 20_000);
