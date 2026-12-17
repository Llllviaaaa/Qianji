/** One Bot asks another, or hands it a task; the chain of requests stops at a fixed depth. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { LlmRequest, StreamChunk } from "@qianji/llm";
import type { BotReplyNotice, BotRosterEntry, BotSnapshotResult } from "@qianji/protocol";
import { ScriptedProvider, textReply, toolReply } from "@qianji/testkit";
import { startE2eHost, type E2eHost } from "../packages/host/test/e2e-host.ts";
import { connectHarness, type HarnessConnection } from "../src/lib/harnessClient";

const token = "example-bot-peers-token";
type Responder = (request: LlmRequest) => Iterable<StreamChunk> | AsyncIterable<StreamChunk>;

let dataDir: string;
let provider: ScriptedProvider;
let respond: Responder;
let e2e: E2eHost;
let rpc: HarnessConnection;
let replies: BotReplyNotice[];

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "qianji-bot-peers-"));
  respond = () => textReply("好的");
  provider = new ScriptedProvider(Array.from({ length: 200 }, () => (request: LlmRequest) => respond(request)));
  e2e = await startE2eHost({ dataDir, pageOrigin: "http://127.0.0.1:5173", token, provider });
  rpc = await connectHarness({ baseUrl: e2e.baseUrl, token }, { name: "test", version: "1" }, { rpcPath: "bot-rpc" });
  replies = [];
  rpc.onNotification((method, params) => {
    if (method === "bot/replied") replies.push(params as BotReplyNotice);
  });
});

afterEach(async () => {
  rpc.close();
  await e2e.stop();
  rmSync(dataDir, { recursive: true, force: true });
});

const call = <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => rpc.call(method, params) as Promise<T>;
const snapshot = (botId?: string) => call<BotSnapshotResult>("bot.getSnapshot", botId ? { botId } : {});
const isRunning = async (sessionId: string) => (await call<{ status: { running: boolean } }>("session.get", { sessionId })).status.running;

async function until(check: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

async function create(displayName: string): Promise<BotRosterEntry> {
  const { bot } = await call<{ bot: BotRosterEntry }>("bot.roster.create", { displayName, purpose: `${displayName}负责的事。` });
  await until(async () => !(await isRunning(bot.mainSessionId)));
  return bot;
}

/** Which Bot a turn belongs to, from its system prompt. */
const whose = (request: LlmRequest) => /你是「([^」]+)」/.exec(request.system ?? "")?.[1];
const lastText = (request: LlmRequest) => JSON.stringify(request.messages.at(-1));
const turns = (name: string) => provider.requests.filter((r) => whose(r) === name && (r.system ?? "").includes("<companion_identity>"));

async function settle(sessionIds: () => Promise<string[]>): Promise<void> {
  await until(async () => {
    for (const id of await sessionIds()) if (await isRunning(id)) return false;
    return true;
  });
}

describe("Bots asking each other", () => {
  it("asks another Bot, waits for its answer, and leaves the exchange in that Bot's chats", async () => {
    const reviewer = await create("代码审查");
    const primary = await snapshot();
    let asked = false;
    respond = (request) => {
      if (whose(request) === "代码审查") return textReply("第 12 行会空指针。");
      if (!asked) {
        asked = true;
        return toolReply([{ id: "a1", name: "bot_ask", args: { bot: "代码审查", question: "这段改动有问题吗？" } }]);
      }
      return textReply("代码审查说第 12 行会空指针。");
    };
    await call("session.prompt", { sessionId: primary.mainSessionId, content: [{ type: "text", text: "帮我问问代码审查" }] });
    await until(async () => !(await isRunning(primary.mainSessionId)));

    expect(turns("千机").at(0)?.system).toContain("<other_bots>");
    expect(turns("千机").at(0)?.tools?.map((t) => t.name)).toEqual(expect.arrayContaining(["bot_ask", "bot_handoff"]));
    expect(lastText(turns("千机").at(-1) as LlmRequest)).toContain("第 12 行会空指针。");

    const own = await snapshot(reviewer.id);
    const request = own.sideThreads.find((t) => t.from !== undefined);
    expect(request?.from).toMatchObject({ name: "千机", kind: "ask", depth: 1, fromSessionId: primary.mainSessionId });
    expect(request?.title).toContain("来自 千机");
    expect(turns("代码审查").some((r) => lastText(r).includes("千机 向你提问"))).toBe(true);
    // The user hears of the answer in their own chat, not of the exchange between the Bots
    await until(() => replies.some((r) => r.sessionId === primary.mainSessionId));
    expect(replies.find((r) => r.sessionId === primary.mainSessionId)).toMatchObject({ botName: "千机", where: "主聊天", text: "代码审查说第 12 行会空指针。" });
    expect(replies.some((r) => r.sessionId === request?.sessionId)).toBe(false);
  });

  it("hands a task over and brings the result back to the chat that asked", async () => {
    const writer = await create("写作搭档");
    const primary = await snapshot();
    let handed = false;
    respond = (request) => {
      if (whose(request) === "写作搭档") return textReply("周报写好了：本周完成三件事。");
      if (!handed) {
        handed = true;
        return toolReply([{ id: "h1", name: "bot_handoff", args: { bot: "写作搭档", task: "写一份周报" } }]);
      }
      return textReply(lastText(request).includes("交回的结果") ? "写作搭档已经写好周报了。" : "已经交给写作搭档。");
    };
    await call("session.prompt", { sessionId: primary.mainSessionId, content: [{ type: "text", text: "让写作搭档写周报" }] });
    await until(() => turns("千机").some((r) => lastText(r).includes("交回的结果")));
    await settle(async () => [primary.mainSessionId, ...(await snapshot(writer.id)).sideThreads.map((t) => t.sessionId)]);

    const report = turns("千机").find((r) => lastText(r).includes("交回的结果"));
    expect(lastText(report as LlmRequest)).toContain("周报写好了");
    const thread = (await snapshot(writer.id)).sideThreads.find((t) => t.from?.kind === "handoff");
    expect(thread?.title).toContain("转自 千机");
    const { events } = await call<{ events: Array<{ type: string; data: { content?: Array<{ text?: string }> } }> }>(
      "session.subscribe", { sessionId: primary.mainSessionId });
    expect(events.filter((e) => e.type === "user")).toHaveLength(1);
    expect(JSON.stringify(events.filter((e) => e.type === "assistant").at(-1))).toContain("写作搭档已经写好周报了。");
  });

  it("sends back what a handed-over Bot left when Qianji quit before it was done", async () => {
    await create("写作搭档");
    const primary = await snapshot();
    let handed = false;
    respond = (request) => {
      if (whose(request) === "写作搭档") {
        // It is still writing when the app quits
        return (async function* () {
          yield { type: "text-delta" as const, index: 0, text: "周报写了一半" };
          await new Promise(() => {});
        })();
      }
      if (!handed) {
        handed = true;
        return toolReply([{ id: "h1", name: "bot_handoff", args: { bot: "写作搭档", task: "写一份周报" } }]);
      }
      return textReply("已经交给写作搭档。");
    };
    await call("session.prompt", { sessionId: primary.mainSessionId, content: [{ type: "text", text: "让写作搭档写周报" }] });
    await until(() => provider.requests.some((r) => whose(r) === "写作搭档" && lastText(r).includes("把这件事交给你")));
    await until(async () => !(await isRunning(primary.mainSessionId)));

    rpc.close();
    await e2e.stop();
    provider = new ScriptedProvider(Array.from({ length: 20 }, () => (request: LlmRequest) =>
      (lastText(request).includes("重启时它可能还没做完") ? textReply("写作搭档没写完，我来接着跟进。") : textReply("{}"))));
    e2e = await startE2eHost({ dataDir, pageOrigin: "http://127.0.0.1:5173", token, provider });
    rpc = await connectHarness({ baseUrl: e2e.baseUrl, token }, { name: "test", version: "1" }, { rpcPath: "bot-rpc" });

    await until(() => provider.requests.some((r) => whose(r) === "千机" && lastText(r).includes("重启时它可能还没做完")));
    const report = provider.requests.find((r) => lastText(r).includes("重启时它可能还没做完"));
    expect(lastText(report as LlmRequest)).toContain("写一份周报");
    await until(async () => !(await isRunning(primary.mainSessionId)));
    const writer = (await call<{ bots: Array<{ id: string; displayName: string }> }>("bot.roster.list")).bots.find((b) => b.displayName === "写作搭档");
    const thread = (await snapshot(writer?.id)).sideThreads.find((t) => t.from?.kind === "handoff");
    expect(thread?.from?.returned).toBe(true);
  });

  it("stops a chain of requests at its depth limit and refuses to ask itself", async () => {
    await create("代码审查");
    const primary = await snapshot();
    // 千机 asks 代码审查 (depth 1), which asks 千机 back (depth 2); that chat may ask no one.
    respond = (request) => {
      const bot = whose(request);
      const offered = request.tools?.some((t) => t.name === "bot_ask") === true;
      const answered = JSON.stringify(request.messages).includes("tool-result");
      if (offered && !answered) {
        return toolReply([{ id: `x-${bot ?? ""}`, name: "bot_ask", args: { bot: bot === "千机" ? "代码审查" : "千机", question: "再问一层" } }]);
      }
      return textReply("答完了");
    };
    await call("session.prompt", { sessionId: primary.mainSessionId, content: [{ type: "text", text: "开始" }] });
    await until(async () => !(await isRunning(primary.mainSessionId)));
    const deepest = provider.requests.find((r) => lastText(r).includes("代码审查 向你提问"));
    expect(deepest?.tools?.some((t) => t.name === "bot_ask")).toBe(false);
    expect(deepest?.system).not.toContain("<other_bots>");

    let first = true;
    respond = (request) => {
      if (!first) return textReply("好");
      first = false;
      return toolReply([{ id: "n1", name: "bot_ask", args: { bot: whose(request) ?? "", question: "在吗" } }]);
    };
    provider.requests.length = 0;
    await call("session.prompt", { sessionId: primary.mainSessionId, content: [{ type: "text", text: "问自己" }] });
    await until(async () => !(await isRunning(primary.mainSessionId)));
    expect(JSON.stringify(provider.requests.map((r) => r.messages))).toContain("不能向自己提问");
  });
});

describe("chips for a turn's requests", () => {
  it("shows who is being asked while the turn still runs", async () => {
    const { filterVisibleBotMessages } = await import("../src/builtin-plugins/bot-mode/botChatMessageFilter");
    const shown = filterVisibleBotMessages([
      { role: "user", content: "问问" },
      { role: "assistant", content: "我去问一下", toolCalls: [{ name: "bot_ask", args: { bot: "代码审查" } }] },
    ], true);
    expect(shown.at(-1)).toMatchObject({ content: "", peerRequests: [{ kind: "ask", bot: "代码审查" }] });
  });

  it("lists each Bot asked or handed work once, in order", async () => {
    const { filterVisibleBotMessages } = await import("../src/builtin-plugins/bot-mode/botChatMessageFilter");
    const shown = filterVisibleBotMessages([
      { role: "user", content: "问问" },
      { role: "assistant", content: "", toolCalls: [{ name: "bot_ask", args: { bot: "代码审查" } }, { name: "read", args: { path: "a" } }] },
      { role: "assistant", content: "", toolCalls: [{ name: "bot_ask", args: { bot: "代码审查" } }, { name: "bot_handoff", args: { bot: "写作搭档" } }] },
      { role: "assistant", content: "都安排好了。" },
    ], false);
    expect((shown.at(-1) as { peerRequests?: unknown }).peerRequests).toEqual([
      { kind: "ask", bot: "代码审查" },
      { kind: "handoff", bot: "写作搭档" },
    ]);
  });
});
