import type { LlmRequest, StreamChunk } from "@qianji/llm";
import { BOT_CONNECTOR_PLUGIN_IDS as ids, type BotInboxItem } from "@qianji/protocol";
import { describe, expect, it, vi } from "vitest";
import { deferred, setup } from "./bot-feature-fixture.ts";

const inboxItem = (id: string, source: BotInboxItem["source"]): BotInboxItem => ({
  id, source, sender: id, subject: id, preview: id, timeLabel: "now", createdAt: Date.now(), unread: true,
});

describe("connector ownership outside the adapter", () => {
  it("sends an approval once and keeps the next draft to the same recipient while sending", async () => {
    const h = await setup();
    await h.store.configureProactive({ meetingsIm: { telegramPermission: "ask-write" } });
    const host = h.ctx.botFeatureRuntime.harnessHost;
    const draft = { kind: "send-telegram" as const, title: "Draft", summary: "Synthetic", recipient: "fixture" };
    const first = await host.stageOutboundApproval({ ...draft, draftBody: "first" });
    const started = deferred<void>();
    const gate = deferred<string>();
    const send = vi.spyOn(h.store.connectorsHub, "executeApprovedOutbound")
      .mockRejectedValue(new Error("Unexpected duplicate delivery"))
      .mockImplementationOnce(async () => {
        started.resolve(undefined);
        return gate.promise;
      });
    const delivery = h.store.resolveApproval(first.id, "approved");
    try {
      await Promise.race([started.promise, delivery]);
      expect(send).toHaveBeenCalledTimes(1);
      await expect(h.store.resolveApproval(first.id, "approved")).rejects.toThrow(/正在发送/);
      const next = await host.stageOutboundApproval({ ...draft, draftBody: "second" });
      expect(next.id).not.toBe(first.id);
    } finally {
      gate.resolve("sent");
      await delivery;
    }
    expect(send).toHaveBeenCalledTimes(1);
    expect((await h.store.ensureLoaded()).pendingApprovals.map(item => item.draftBody)).toEqual(["second"]);
  });

  it("requires separate approvals for outbound messages and shell commands", async () => {
    const h = await setup();
    await h.store.configureProactive({ meetingsIm: { telegramPermission: "ask-write" } });
    const state = await h.store.ensureLoaded();
    const before = state.pendingApprovals.slice();
    const host = h.ctx.botFeatureRuntime.harnessHost;
    await expect(host.stageOutboundApproval({
      kind: "send-telegram", title: "Draft", summary: "Synthetic", draftBody: "fixture", command: "echo fixture",
    })).rejects.toThrow(/分开申请/);
    expect(state.pendingApprovals).toEqual(before);
  });

  it("keeps the archive but excludes disabled senders from new prompts, ideas and editions", async () => {
    const h = await setup();
    const st = await h.store.ensureLoaded();
    const first = inboxItem("telegram-inactive", "telegram");
    const second = inboxItem("mail-gmail-prefix@example.org:2", "email");
    const third = inboxItem("mail-gmail-oauth:3", "email");
    st.inboxItems = [first, second, third];
    await h.toggle(ids.telegram, false);
    await h.toggle(ids.email, false);
    expect((await h.store.snapshot()).inboxItems).toEqual(st.inboxItems);
    expect(h.ctx.botFeatureRuntime.harnessHost.forPrompt?.(st).inboxItems).toEqual([third]);
    const requests: LlmRequest[] = [];
    h.ctx.llm.registerAdapter({ id: "fixture", name: "Context", api: "fixture", baseUrl: "http://mock.local" }, {
      async *stream(request: LlmRequest): AsyncIterable<StreamChunk> {
        requests.push(request);
        yield { type: "text-delta", index: 0, text: "[]" };
        yield { type: "finish", reason: "stop" };
      },
    });
    await h.store.refreshIdeas(h.ctx, { provider: "fixture", model: "mock" });
    expect(requests).toHaveLength(1);
    const text = JSON.stringify(requests[0].messages);
    expect(text).toContain(third.subject);
    expect(text).not.toContain(first.subject);
    expect(text).not.toContain(second.subject);
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ hits: [], items: [] })));
    const edition = await h.store.generateFeedEdition({ force: true, fetchFn });
    const rendered = JSON.stringify(edition);
    expect(rendered).toContain(third.subject);
    expect(rendered).not.toContain(first.subject);
    expect(rendered).not.toContain(second.subject);
    await h.toggle(ids.email, true);
    await h.toggle("bot-google-workspace", false);
    expect(h.ctx.botFeatureRuntime.harnessHost.forPrompt?.(st).inboxItems).toEqual([second]);
  });

  it("discards a late idea from a previous connector mount even when the model ignores cancellation", async () => {
    const h = await setup();
    const state = await h.store.ensureLoaded();
    state.inboxItems = [inboxItem("tg-55", "telegram")];
    const start = deferred<void>();
    const gate = deferred<void>();
    h.ctx.llm.registerAdapter({ id: "slow", name: "Slow", api: "slow", baseUrl: "http://mock.local" }, {
      async *stream(): AsyncIterable<StreamChunk> {
        start.resolve(undefined);
        await gate.promise;
        yield { type: "text-delta", index: 0, text: '[{"title":"old-idea","description":"old-idea","seedPrompt":"old-idea"}]' };
        yield { type: "finish", reason: "stop" };
      },
    });
    const pending = h.store.refreshIdeas(h.ctx, { provider: "slow", model: "mock" });
    const discarded = expect(pending).rejects.toThrow();
    await start.promise;
    try {
      await h.toggle(ids.telegram, false);
      await h.toggle(ids.telegram, true);
    } finally { gate.resolve(undefined); }
    await discarded;
    expect(JSON.stringify(state.ideaSections)).not.toContain("old-idea");
  });

  it("does not present another connector's cached calendar after the active account changes", async () => {
    const h = await setup();
    const state = await h.store.ensureLoaded();
    await h.store.configureProactive({ calendar: { enabled: false } });
    const awareness = state.awareness;
    if (!awareness) throw new Error("missing fixture awareness");
    awareness.calendarSource = "ics";
    awareness.nextMeetingLabel = "ICS fixture";
    awareness.conflictCount = 3;
    await h.toggle(ids.calendar, false);
    expect((await h.store.snapshot()).awareness).toMatchObject({ conflictCount: 0, todayEvents: [] });
    expect(h.ctx.botFeatureRuntime.harnessHost.forPrompt?.(state).awareness?.nextMeetingLabel).toBeUndefined();
    expect(awareness.conflictCount).toBe(3);
    await h.toggle(ids.calendar, true);
    await h.store.configureProactive({ calendar: { enabled: true } });
    awareness.calendarSource = "google";
    await h.toggle("bot-google-workspace", false);
    expect((await h.store.snapshot()).awareness.nextMeetingLabel).toBeUndefined();
    expect(awareness.nextMeetingLabel).toBe("ICS fixture");
  });
});
