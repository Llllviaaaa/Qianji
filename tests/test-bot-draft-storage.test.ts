import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type BotRosterEntry } from "@qianji/protocol";
import { applyRoster, switchBot } from "../src/builtin-plugins/bot-mode/botRoster";
import { EMPTY_BOT_DRAFT, INITIAL_BOT_UI_STATE, patchBotUi, type BotUiState } from "../src/builtin-plugins/bot-mode/botUiAtoms";
import * as storage from "../src/builtin-plugins/bot-mode/botDraftStorage";

const local = { mainSessionId: "main-local", botCwd: "/east/support" };
const blank = INITIAL_BOT_UI_STATE;
const rows = new Map<string, string>();
const storageShim = {
  getItem: (key: string) => rows.get(key) ?? null,
  setItem: (key: string, text: string) => { rows.set(key, text); },
  removeItem: (key: string) => { rows.delete(key); },
};
const open = (host: typeof local, ui: BotUiState = blank) => ({
  ...ui, ...storage.openDraftScope(host, ui, EMPTY_BOT_DRAFT),
});
const remote = { ...local, mainSessionId: "main-remote" };
beforeEach(() => {
  rows.clear();
  vi.stubGlobal("window", { sessionStorage: storageShim });
  open(remote);
  open(local);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Bot drafts in this window", () => {
  it("deleting the active Bot clears its draft after switching to the primary Bot", () => {
    const main: BotRosterEntry = {
      ...local, id: "main", isPrimary: true, displayName: "support", archived: false, createdAt: 1, updatedAt: 1,
      sessionCount: 0, avatarPreset: "comet", status: "idle", pendingApprovals: 0,
    };
    const other = {
      ...main, id: "bot-other", isPrimary: false, mainSessionId: "other-session",
      sessions: [{ id: "thread", sessionId: "side", title: "side", updatedAt: 1 }],
    };
    applyRoster([main, other]);
    patchBotUi({ composerDraft: "keep me" });
    switchBot(other);
    patchBotUi({ composerDraft: "forget me" });
    patchBotUi({ activeSessionId: "side", composerDraft: "drop side" });
    expect([...rows.values()].join("")).toContain("forget me");
    applyRoster([main]);
    expect([...rows.values()].join("")).toContain("keep me");
    expect([...rows.values()].join("")).not.toContain("forget me");
    expect([...rows.values()].join("")).not.toContain("drop side");
  });

  it("restores only the unsent text, with a warning until edited, never the queued send or context", () => {
    storage.saveBotDrafts(blank, {
      ...blank, composerDraft: "ticket", quotedText: "private quote", composerApps: ["private app"],
      pendingAutoSendPrompt: "send this", sending: true, stagingCount: 2,
      composerAttachments: [{ fileName: "private file", path: "/private", size: 1, kind: "text", mimeType: "text/plain" }],
    });
    storage.saveGroupDraft("group", "handover");
    storage.imageDrafts.set("group", []);
    expect([...rows.values()].join("")).not.toMatch(/private|send this/);
    open(remote);
    const restored = open(local);
    expect(restored).toMatchObject({ ...EMPTY_BOT_DRAFT, composerDraft: "ticket" });
    expect(storage.restoredChatText(null, "ticket")).toBe(true);
    expect(storage.restoredGroupText("group")).toBe(true);
    expect(storage.imageDrafts.has("group")).toBe(false);
    storage.saveBotDrafts(restored, { ...restored, composerDraft: "new text" });
    storage.saveGroupDraft("group", "new text");
    expect(storage.restoredChatText(null, "ticket")).toBe(false);
    expect(storage.restoredGroupText("group")).toBe(false);
  });

  it("separates identical session and group ids by primary session and full workspace", () => {
    const active = { ...blank, composerDraft: "A", savedDrafts: new Map([["review", { ...EMPTY_BOT_DRAFT, composerDraft: "B" }]]) };
    storage.saveBotDrafts(blank, active);
    storage.saveGroupDraft("group", "C");
    for (const host of [remote, { ...local, botCwd: "/west/support" }]) {
      expect(open(host, active)).toMatchObject({ composerDraft: "", savedDrafts: new Map() });
      expect(storage.groupDraft("group")).toBe("");
    }
    const restored = open(local);
    expect(restored.composerDraft).toBe("A");
    expect(restored.savedDrafts.get("review")?.composerDraft).toBe("B");
    expect(storage.groupDraft("group")).toBe("C");
    storage.saveBotDrafts(restored, { ...restored, savedDrafts: new Map() });
    storage.saveGroupDraft("group", "");
    open(remote);
    expect(open(local).savedDrafts.size).toBe(0);
    expect(storage.groupDraft("group")).toBe("");
    storage.resetBotDrafts();
    expect(rows.size).toBe(0);
  });

  it("never persists recognized credentials or revives the older text they replaced", () => {
    const prior = { ...blank, composerDraft: "old" };
    storage.saveBotDrafts(blank, prior);
    storage.saveGroupDraft("group", "old");
    const secret = "Bearer " + "f".repeat(30);
    storage.saveBotDrafts(prior, { ...prior, composerDraft: secret });
    storage.saveGroupDraft("group", secret);
    expect(storage.groupDraft("group")).toBe(secret);
    expect(rows.size).toBe(0);
  });

  it("ignores damaged data and drops stale values when writes fail", () => {
    storage.saveGroupDraft("group", "old");
    for (const key of rows.keys()) rows.set(key, "{");
    open(remote);
    open(local);
    expect(storage.groupDraft("group")).toBe("");
    storage.saveGroupDraft("group", "old");
    vi.spyOn(storageShim, "setItem").mockImplementation(() => { throw new Error("full"); });
    storage.saveGroupDraft("group", "new");
    expect(storage.groupDraft("group")).toBe("new");
    expect(rows.size).toBe(0);
  });
});
