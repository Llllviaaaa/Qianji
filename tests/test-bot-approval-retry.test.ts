import { Context } from "@deepseek-ai/cordis";
import { Sessions } from "@qianji/session";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotStateStore } from "../packages/bot/src/store";

const draft = {
  kind: "send-email", recipient: "reader@example.invalid", subject: "Progress", draftBody: "One update",
  title: "Review email", summary: "Project update", commandSignature: "Send project update",
} as const;

describe("approval retry boundaries", () => {
  let dataDir: string;
  let ctx: Context;
  let store: BotStateStore;
  const send = vi.fn(async () => "sent");
  const secrets = new Map<string, string>();

  async function start() {
    const instance = new BotStateStore(ctx.sessions, { dataDir, managedFeatures: true });
    vi.spyOn(instance.vault, "get").mockImplementation(async id => secrets.get(id));
    vi.spyOn(instance.vault, "set").mockImplementation(async (id, value) => { if (value) secrets.set(id, value); });
    instance.connectorsHub.mount("email", new AbortController().signal, () => ({ read: () => ({ message: "" }), send }));
    const st = await instance.ensureLoaded();
    if (!st.connectorConfigs) throw new Error("Missing connector config");
    st.connectorConfigs.email.enabled = true;
    return instance;
  }

  beforeEach(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "approval-retry-"));
    ctx = new Context();
    await ctx.plugin(Sessions);
    store = await start();
  });

  afterEach(async () => {
    await ctx.fiber.dispose();
    vi.restoreAllMocks();
    send.mockClear();
    secrets.clear();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("rejects cross-Bot decisions, denial replays and expired emails before dispatch", async () => {
    const other = new BotStateStore(ctx.sessions, { dataDir }, undefined, "second", store);
    const item = await store.enqueueApproval(draft);
    await expect(other.resolveApproval(item.id, "approved")).rejects.toThrow("已失效");
    await store.resolveApproval(item.id, "denied");
    await expect(store.resolveApproval(item.id, "approved")).rejects.toThrow("已处理");
    const expired = await store.enqueueApproval(draft, undefined, 0);
    await expect(store.resolveApproval(expired.id, "approved")).rejects.toThrow("过期");
    await store.resolveApproval(expired.id, "denied");
    expect(send).not.toHaveBeenCalled();
    expect((await store.ensureLoaded()).pendingApprovals).toEqual([]);
  });

  it("sends a single reviewed email if approval and denial race a running send", async () => {
    const item = await store.enqueueApproval(draft);
    let release = () => {};
    send.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve("sent"); }));
    const delivery = store.resolveApproval(item.id, "approved");
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    await expect(store.resolveApproval(item.id, "approved")).rejects.toThrow("正在发送");
    await expect(store.resolveApproval(item.id, "denied")).rejects.toThrow("正在发送");
    await expect(store.enqueueApproval(draft)).rejects.toThrow("正在发送");
    expect((await store.ensureLoaded()).pendingApprovals).toEqual([item]);
    release();
    await expect(delivery).resolves.toMatchObject({ id: item.id, decision: "approved" });
    await expect(store.resolveApproval(item.id, "approved")).rejects.toThrow("已处理");
    expect(send).toHaveBeenCalledOnce();
  });

  it("prevents another send if the provider lost the receipt, even after reopening the store", async () => {
    const item = await store.enqueueApproval(draft);
    send.mockRejectedValueOnce(new Error("receipt lost"));
    await expect(store.resolveApproval(item.id, "approved")).rejects.toThrow("核对");
    const saved = JSON.parse(readFileSync(store.stateFile, "utf8"));
    expect(saved.pendingApprovals[0].deliveryStartedAt).toBeTypeOf("number");
    expect(saved.recentApprovals).toHaveLength(0);
    await expect(store.resolveApproval(item.id, "approved")).rejects.toThrow("核对");
    const restored = await start();
    await expect(restored.resolveApproval(item.id, "approved")).rejects.toThrow("核对");
    await expect(restored.enqueueApproval(draft)).rejects.toThrow("核对");
    expect((await restored.ensureLoaded()).pendingApprovals).toHaveLength(1);
    expect(send).toHaveBeenCalledOnce();
    const closed = await restored.resolveApproval(item.id, "denied");
    expect(closed.summary).toContain("核对");
    expect((await restored.ensureLoaded()).pendingApprovals).toHaveLength(0);
    expect((await restored.enqueueApproval(draft)).id).not.toBe(item.id);
  });

  it("blocks the same unconfirmed draft after its deadline but still allows a different draft", async () => {
    const item = await store.enqueueApproval(draft);
    send.mockRejectedValueOnce(new Error("no receipt"));
    await expect(store.resolveApproval(item.id, "approved")).rejects.toThrow("核对");
    vi.spyOn(Date, "now").mockReturnValue(item.expiresAt + 1);
    await expect(store.enqueueApproval(draft)).rejects.toThrow("核对");
    const other = await store.enqueueApproval({ ...draft, draftBody: "Unrelated update" });
    expect(other.id).not.toBe(item.id);
    expect((await store.ensureLoaded()).pendingApprovals).toEqual([other, item]);
    expect(send).toHaveBeenCalledOnce();
  });

  it("does not dispatch if the pre-send record cannot be persisted", async () => {
    const item = await store.enqueueApproval(draft);
    vi.spyOn(store, "persist").mockImplementationOnce(() => { throw new Error("disk full"); });
    await expect(store.resolveApproval(item.id, "approved")).rejects.toThrow("disk full");
    expect(send).not.toHaveBeenCalled();
    await store.resolveApproval(item.id, "approved");
    expect(send).toHaveBeenCalledOnce();
  });

  it("does not count an account or policy preflight rejection as a dispatch", async () => {
    const item = await store.enqueueApproval(draft);
    const st = await store.ensureLoaded();
    if (!st.connectorConfigs) throw new Error("Missing connector config");
    st.connectorConfigs.email.permission = "read-only";
    await expect(store.resolveApproval(item.id, "approved")).rejects.toThrow("read-only");
    expect(send).not.toHaveBeenCalled();
    st.connectorConfigs.email.permission = "ask-write";
    await store.resolveApproval(item.id, "approved");
    expect(send).toHaveBeenCalledOnce();
  });

  it("does not transfer an old approval if the recipient or body changes", async () => {
    const item = await store.enqueueApproval(draft);
    item.recipient = "another@example.invalid";
    await expect(store.resolveApproval(item.id, "approved")).rejects.toThrow("已变更");
    item.recipient = draft.recipient;
    item.draftBody = "changed";
    await expect(store.resolveApproval(item.id, "approved")).rejects.toThrow("已变更");
    expect(send).not.toHaveBeenCalled();
  });

  it("does not grant local permissions from an expired card or affirmative chat reply", async () => {
    const { mainSessionId } = await store.ensureLoaded();
    const item = await store.enqueueApproval({
      kind: "shell", title: "read", summary: "read", commandSignature: "local_read://example", sessionId: mainSessionId,
    }, undefined, 0);
    expect(await store.approvePendingForSession(mainSessionId)).toEqual([]);
    await expect(store.resolveApproval(item.id, "approved")).rejects.toThrow("过期");
    await store.resolveApproval(item.id, "denied");
    expect(store.computer.localExec.hasSessionGrant(mainSessionId)).toBe(false);
  });

  it("keeps one card without applying an old click or a stale command to a replacement read", async () => {
    const state = await store.ensureLoaded();
    const exec = vi.spyOn(store.computer.localExec, "exec").mockResolvedValue({ stdout: "", stderr: "", exitCode: 0 });
    const base = { kind: "shell", title: "request", summary: "", sessionId: state.mainSessionId } as const;
    const previous = await store.enqueueApproval({ ...base, commandSignature: "local_exec://first" }, "mock command");
    const current = await store.enqueueApproval({ ...base, commandSignature: "local_read://second" });
    expect(state.pendingApprovals).toEqual([current]);
    await expect(store.resolveApproval(previous.id, "approved")).rejects.toThrow("已失效");
    await store.resolveApproval(current.id, "approved");
    expect(exec).not.toHaveBeenCalled();
  });
});
