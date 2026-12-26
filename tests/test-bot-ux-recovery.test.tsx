import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Context } from "@deepseek-ai/cordis";
import { ClientSlotsService, SlotRegistry } from "@qianji/client-slots";
import type { BotRpcClient } from "@qianji/client";
import { registerFrontendServices } from "../src/kernel/services";
import {
  botDataStore, botUiStore, FALLBACK_BOT_SNAPSHOT, INITIAL_BOT_UI_STATE,
  patchBotUi, updateBotDraft, useBotController,
} from "../src/builtin-plugins/bot-mode/botStore";
import { sendBotDraft } from "../src/builtin-plugins/bot-mode/botDraftSend";
import { subscribeBotRuntime } from "../src/builtin-plugins/bot-mode/useBotRuntimeSync";
import { reconnectBotMcp, stdioFields } from "../src/builtin-plugins/bot-mode/botMcpConnection";
import { resolveBotMailStatus } from "../src/builtin-plugins/bot-mode/botMailStatus";
import { distinctRemoteHits, openBotSpaceHit } from "../src/builtin-plugins/bot-mode/BotSearchDialog";
import { readLocalIssues, saveLocalIssue } from "../src/builtin-plugins/bot-mode/BotIssueForm";
import { remoteNodeStatus } from "../src/builtin-plugins/bot-mode/BotVirtualServerConsole";
import { BotCompanionApprovalsTab } from "../src/builtin-plugins/bot-mode/BotCompanionApprovalsTab";
import { BotCreateSpaceView } from "../src/builtin-plugins/bot-mode/BotCreateSpaceView";
import { buildDefaultBotState } from "../packages/bot/src/defaults";
import { approvalSourceLabel, resolveBotApprovalRecord } from "../packages/bot/src/store-approvals";

const file = { fileName: "test.txt", path: "/fake/test.txt", size: 1, mimeType: "text/plain", kind: "text" as const };
const request = {
  id: "apr-12345678", title: "外部操作请求", commandSignature: "local_read://PRIVATE_PATH", summary: "",
  createdAt: 100, expiresAt: 101, sessionId: "PRIVATE_SESSION",
};

async function harness(reply: (method: string) => unknown = () => undefined) {
  const root = new Context();
  await root.plugin(ClientSlotsService, new SlotRegistry());
  await registerFrontendServices(root, { shortcutTarget: null });
  const calls = vi.spyOn(root.rpcService, "call").mockImplementation(async <T,>(method: string) => await reply(method) as T);
  const toast = vi.spyOn(root.navigationService, "showToast").mockImplementation(() => undefined);
  const controls: ReturnType<typeof useBotController>[] = [];
  function Probe() {
    controls.push(useBotController(root));
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  const controller = controls[0];
  if (!controller) throw new Error("No controller");
  return { root, controller, toast, calls };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  botUiStore.set(INITIAL_BOT_UI_STATE);
  botDataStore.set(FALLBACK_BOT_SNAPSHOT);
});

describe("Bot draft isolation and delivery", () => {
  it("keeps text, quote, apps and files with their chat, including late uploads and failed sends", async () => {
    patchBotUi({ composerDraft: "main", quotedText: "quote", composerApps: ["app"], stagingCount: 1 });
    patchBotUi({ activeSessionId: "side" });
    expect(botUiStore.get()).toMatchObject({ composerDraft: "", quotedText: null, composerApps: [], stagingCount: 0 });
    patchBotUi({ composerDraft: "side draft" });
    updateBotDraft(null, () => ({ composerAttachments: [file], stagingCount: 0 }));
    expect(botUiStore.get().composerAttachments).toEqual([]);
    patchBotUi({ activeSessionId: null });
    for (const send of [async () => false, async () => { throw new Error("offline"); }]) {
      await expect(sendBotDraft(botUiStore.get(), send)).resolves.toBe(false);
      expect(botUiStore.get()).toMatchObject({
        sendFailed: true, sending: false, composerDraft: "main", quotedText: "quote",
        composerAttachments: [file], composerApps: ["app"],
      });
    }
    const retry = sendBotDraft(botUiStore.get(), async () => true);
    patchBotUi({ activeSessionId: "side" });
    await retry;
    expect(botUiStore.get().composerDraft).toBe("side draft");
    patchBotUi({ activeSessionId: null });
    expect(botUiStore.get()).toMatchObject({ composerDraft: "", composerAttachments: [], quotedText: null, sendFailed: false });
  });

  it("does not clear edits made while a send is pending or accept duplicate clicks", async () => {
    patchBotUi({ composerDraft: "first", composerAttachments: [file] });
    const callback = vi.fn(async () => true);
    const pending = sendBotDraft(botUiStore.get(), callback);
    void sendBotDraft(botUiStore.get(), callback);
    patchBotUi({ composerDraft: "second", composerAttachments: [file, { ...file, fileName: "second" }] });
    await pending;
    expect(callback).toHaveBeenCalledTimes(1);
    expect(botUiStore.get()).toMatchObject({ composerDraft: "second", composerAttachments: [{ fileName: "second" }] });
  });
});

describe("Bot acknowledgement and recovery", () => {
  it("shows a lost outbound receipt as a review-only item even after the pending click ends", async () => {
    const { root } = await harness();
    botDataStore.set({ ...FALLBACK_BOT_SNAPSHOT, pendingApprovals: [
      { ...request, kind: "send-email", deliveryStartedAt: Date.now() },
    ] });
    const html = renderToStaticMarkup(createElement(BotCompanionApprovalsTab, { ctx: root }));
    expect(html).toContain("尚未收到回执");
    expect(html).toMatch(/<button[^>]+disabled[^>]*>请勿重复发送/);
    expect(html).toContain("关闭此项");
    expect(html).not.toContain("批准并执行");
  });

  it.each(["rejected", "unconfirmed"])("retains pending approvals, memory and goals when %s", async (mode) => {
    const { controller, toast } = await harness(() => {
      if (mode === "rejected") throw new Error("offline");
      return {};
    });
    patchBotUi({ memoryContent: "old" });
    botDataStore.set({ ...FALLBACK_BOT_SNAPSHOT, pendingApprovals: [request], goals: [] });
    const resolving = controller.resolveApproval(request.id, "denied");
    expect(botUiStore.get().pendingActions).toContain("approval:" + request.id);
    await resolving;
    expect(botUiStore.get().pendingActions).toEqual([]);
    expect(botDataStore.get().pendingApprovals).toEqual([request]);
    expect(await controller.saveMemory("new")).toBe(false);
    expect(botUiStore.get().memoryContent).toBe("old");
    expect(await controller.createGoal("test", "test")).toBeNull();
    expect(botDataStore.get().goals).toEqual([]);
    expect(await controller.runPatrolNow()).toBeNull();
    expect(await controller.createSpace("test")).toBeNull();
    expect(await controller.configureBot({})).toBe(false);
    expect(toast.mock.calls).toHaveLength(6);
    expect(toast.mock.calls.every((call) => call[1] === "error")).toBe(true);
  });

  it("does not invite repeating space changes after only the index failed, or echo filesystem errors", async () => {
    const { controller, toast } = await harness((method) => {
      throw Object.assign(new Error("PRIVATE_PATH"), {
        data: method === "bot.spaces.create" ? "space-index-create" : "space-index-delete",
      });
    });
    expect(await controller.createSpace("项目")).toBeNull();
    await controller.deleteSpace("space-1234abcd");
    expect(toast.mock.calls).toEqual([
      [expect.stringMatching(/文档已创建.*索引保存失败.*不要重复创建/), "error"],
      [expect.stringMatching(/文档已删除.*索引保存失败.*不要重复删除/), "error"],
    ]);
    expect(JSON.stringify(toast.mock.calls)).not.toMatch(/PRIVATE_PATH|重试/);
    expect(botUiStore.get().pendingActions).toEqual([]);
  });

  it("updates only after a matching response, and reports no-op patrols accurately", async () => {
    const { controller, toast } = await harness((method) => {
      if (method === "bot.memory.save") return { content: "saved", updatedAt: "now" };
      if (method === "bot.patrol.runNow") return { snapshot: FALLBACK_BOT_SNAPSHOT, triggered: false, summary: "巡检正在运行中" };
      return {};
    });
    const pending = controller.saveMemory("saved");
    expect(botUiStore.get().memoryContent).not.toBe("saved");
    await pending;
    expect(botUiStore.get().memoryContent).toBe("saved");
    await controller.runPatrolNow();
    expect(toast).toHaveBeenLastCalledWith("巡检正在运行中", "info");
  });

  it("coalesces refreshes and duplicate notification IDs and releases subscriptions", async () => {
    vi.useFakeTimers();
    const handlers = new Map<string, (event: object) => void>();
    const rpc = { onNotification(key: string, fn: (event: object) => void) {
      handlers.set(key, fn);
      return () => handlers.delete(key);
    } } as unknown as BotRpcClient;
    const refresh = vi.fn(async () => undefined);
    const showToast = vi.fn();
    const stop = subscribeBotRuntime(rpc, refresh, { showToast });
    for (let i = 0; i < 5; ++i) {
      handlers.get("bot/desktopNotification")?.({ id: "test-repeat", title: "demo", body: "ok" });
      handlers.get("bot/updated")?.({});
    }
    await vi.advanceTimersByTimeAsync(100);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    handlers.get("plugin/changed")?.({});
    stop();
    await vi.advanceTimersByTimeAsync(100);
    expect(handlers.size).toBe(0);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("rejects a mixed outbound request before sending and still lets the user dismiss it", async () => {
    const state = buildDefaultBotState({ mainSessionId: request.sessionId, defaultCwd: "" });
    state.pendingApprovals = [{ ...request, commandSignature: "Telegram", kind: "send-telegram" }];
    const executeOutbound = vi.fn(async () => "sent");
    const params = { st: state, id: request.id, rawCmd: "echo fixture", botWorkspaceDir: "", executeOutbound };
    await expect(resolveBotApprovalRecord({ ...params, decision: "approved" })).rejects.toThrow(/分开申请/);
    expect(state.pendingApprovals).toHaveLength(1);
    await resolveBotApprovalRecord({ ...params, decision: "denied" });
    expect(executeOutbound).not.toHaveBeenCalled();
    expect(state.pendingApprovals).toHaveLength(0);
  });

  it("returns the latest command output to its caller without placing it in the history", async () => {
    const state = buildDefaultBotState({ mainSessionId: request.sessionId, defaultCwd: "" });
    state.pendingApprovals = [{ ...request, commandSignature: "local_exec://fake", expiresAt: Date.now() + 60_000 }];
    const computer = {
      localExec: {
        grantSession: vi.fn(),
        exec: vi.fn(async () => ({ exitCode: 0, stdout: "PRIVATE_RESULT", stderr: "" })),
      },
    } as unknown as Parameters<typeof resolveBotApprovalRecord>[0]["computer"];
    const response = await resolveBotApprovalRecord({
      st: state, id: request.id, decision: "approved", rawCmd: "fake command", botWorkspaceDir: "", computer,
    });
    expect(response.resolved.summary).toContain("PRIVATE_RESULT");
    expect(state.recentApprovals[0]?.summary).toContain("本机命令");
    expect(JSON.stringify(state.recentApprovals)).not.toContain("PRIVATE");
    expect(JSON.stringify(state.activityGroups)).not.toContain("PRIVATE_RESULT");
  });

  it("distinguishes old approval rows and masks command output, private paths and session ids", async () => {
    const { root } = await harness();
    const source = approvalSourceLabel(request);
    expect(source).toContain("本机读取 · 会话 #");
    expect(source).not.toContain("PRIVATE");
    botDataStore.set({ ...FALLBACK_BOT_SNAPSHOT, recentApprovals: ["apr-11111111", "apr-22222222"].map((id) => ({
      id, decision: "approved", title: "外部操作请求", summary: "刚刚 · 已批准执行（退出码 1：PRIVATE）",
      resolvedAt: 1234567890000, timeLabel: "已批准",
    })) });
    const html = renderToStaticMarkup(createElement(BotCompanionApprovalsTab, { ctx: root }));
    expect(html).toContain("11111111");
    expect(html).toContain("22222222");
    expect(html).toContain("执行失败");
    expect(html).not.toContain("PRIVATE");
  });
});

describe("Bot settings and search", () => {
  it("keeps STDIO program and argument boundaries with whitespace, slashes, quotes and empty arguments", () => {
    const command = "D:/My Programs/应用/mock.exe";
    const args = ["", "--file", "D:\\My Files\\中文", 'a "b" c', "   "];
    expect(stdioFields(command, args)).toEqual({ command, args });
  });

  it("checks the target server, not another successful connection", async () => {
    for (const call of [
      async () => ({ servers: [{ id: "target", connected: false }, { id: "other", connected: true }] }),
      async () => { throw new Error("offline"); },
    ]) expect(await reconnectBotMcp({ call } as unknown as BotRpcClient, "target")).toBe(false);
  });

  it("filters old and duplicate search results and opens space detail", () => {
    const hit = { sessionId: "main", name: "a", snippet: "" };
    const other = { ...hit, sessionId: "other" };
    const results = { query: "关键", hits: [hit, other, other] };
    expect(distinctRemoteHits("关键", results, ["session-main"])).toEqual([other]);
    expect(distinctRemoteHits("换词", results, [])).toEqual([]);
    const space = { id: "space", title: "关键", description: "", metricBadge: "", updatedAt: 0, updatedLabel: "" };
    openBotSpaceHit(space);
    expect(botUiStore.get()).toMatchObject({ activeSpace: space, modal: "space-detail" });
  });

  it("reads back local issue text and refuses a missing write or corrupt data", () => {
    let stored: string | null = null;
    const storage = { getItem: () => stored, setItem: (_key: string, value: string) => { stored = value; } };
    const records = saveLocalIssue(storage, "合成反馈");
    expect(readLocalIssues(storage)).toEqual(records);
    expect(records[0]?.text).toBe("合成反馈");
    expect(() => saveLocalIssue({ ...storage, setItem: () => undefined }, "unwritten")).toThrow();
    stored = "corrupt";
    expect(() => saveLocalIssue(storage, "unwritten")).toThrow();
    expect(stored).toBe("corrupt");
  });

  it("does not expose unsupported media in the space form", async () => {
    const { root } = await harness();
    const html = renderToStaticMarkup(createElement(BotCreateSpaceView, { ctx: root, cwd: "" }));
    expect(html).toContain("空间主题");
    expect(html).not.toMatch(/语音输入|通话|上传附件|type="file"/);
  });

  it("distinguishes an enabled local inbox from external sync and sync errors", () => {
    const local = { ...FALLBACK_BOT_SNAPSHOT, inboxEnabled: true };
    expect(resolveBotMailStatus(local, []).status).toBe("外部邮箱未连接");
    const email = { ...local.connectorConfigs.email, emailAddress: "demo@example.invalid", imapHost: "imap.invalid", enabled: true, lastError: "error" };
    const snapshot = { ...local, connectorConfigs: { ...local.connectorConfigs, email } };
    expect(resolveBotMailStatus(snapshot, []).status).toBe("外部邮箱同步失败");
  });

  it("preserves OAuth source and sync mode, while showing failed refreshes separately", () => {
    const cfg = FALLBACK_BOT_SNAPSHOT.connectorConfigs;
    const gmail = { connected: true, authKind: "oauth" as const, policy: "low-risk-auto" as const,
      accountLabel: "demo@example.invalid", backgroundSync: true, lastSyncAt: 12345 };
    const snapshot = { ...FALLBACK_BOT_SNAPSHOT, connectorConfigs: { ...cfg, appPolicies: { gmail } } };
    expect(resolveBotMailStatus(snapshot, [])).toMatchObject({
      address: gmail.accountLabel, method: "Google OAuth 自动同步",
    });
    const failed = { ...gmail, lastError: "offline", backgroundSync: false };
    const next = { ...snapshot, connectorConfigs: { ...cfg, appPolicies: { gmail: failed } } };
    expect(resolveBotMailStatus(next, [])).toMatchObject({ method: "Google OAuth 手动同步", status: "外部邮箱同步失败" });
  });

  it("shows a selected but disconnected remote node as unverified", () => {
    const node = { enabled: true, applied: true, url: "https://invalid", hasToken: true } as Parameters<typeof remoteNodeStatus>[0];
    const box = { source: "execution-node", state: "running" } as Parameters<typeof remoteNodeStatus>[1];
    expect(remoteNodeStatus(node, box)).toBe("已连接");
    expect(remoteNodeStatus({ ...node, enabled: false }, box)).toBe("未启用");
    expect(remoteNodeStatus({ ...node, hasToken: false }, box)).toBe("未配置");
    expect(remoteNodeStatus({ ...node, applied: false }, box)).toBe("未连接");
  });
});
