import { Context } from "@deepseek-ai/cordis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComposerService, DRAFT_COMPOSER_KEY } from "../src/kernel/services/composerService";
import { WorkspaceService } from "../src/kernel/services/workspaceService";
import { agent } from "../src/lib/agent";
import { useAppStore } from "../src/store";
import type { AttachmentPayload } from "../src/types";

const initial = useAppStore.getState();
const alpha = "D:/projects/one";
const beta = "D:/projects/two";
const attachment: AttachmentPayload = {
  path: "draft.md", fileName: "draft.md", kind: "text", mimeType: "text/markdown", size: 4, text: "demo",
};

describe("workspace-bound Home drafts", () => {
  let root: Context;

  async function mount() {
    root = new Context();
    await Promise.all([root.plugin(WorkspaceService), root.plugin(ComposerService)]);
  }

  beforeEach(async () => {
    useAppStore.setState({ cwd: "", runtimeId: "preview", sessionId: null, sessionFile: null, connection: "running" });
    await mount();
  });

  afterEach(async () => {
    await root.fiber.dispose();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    useAppStore.setState(initial, true);
  });

  it("reports unsent content for the correct session without claiming pending sends", () => {
    const composer = root.composerService;
    composer.setDraft(" ", "one");
    expect(composer.hasUnsentDraft("harness:one")).toBe(false);
    composer.addAttachments([attachment], "one");
    expect(composer.hasUnsentDraft("harness:one")).toBe(true);
    expect(composer.hasUnsentDraft("two")).toBe(false);
    const release = composer.acquireDraftSend("one");
    expect(composer.hasUnsentDraft("one")).toBe(false);
    release?.();
    expect(composer.hasUnsentDraft("one")).toBe(true);
    composer.prepareDraftCommit("one")();
    expect(composer.hasUnsentDraft("one")).toBe(false);
  });

  it("changes the Home scope immediately, before the preview runtime catches up", () => {
    const { workspaceService: ws, composerService: composer } = root;
    ws.syncDraftWorkspace(alpha);
    useAppStore.setState({ cwd: alpha });
    composer.setDraft("one only", DRAFT_COMPOSER_KEY);
    composer.addAttachments([attachment]);
    const observed: string[] = [];
    composer.subscribe(() => observed.push(composer.getDraft()));
    ws.syncDraftWorkspace(beta);
    expect(composer.getSnapshot()).toMatchObject({ sessionKey: "__draft__", draft: "", attachments: [] });
    expect(observed.at(-1)).toBe("");
    composer.setDraft("two only", "active");
    useAppStore.setState({ cwd: beta });
    ws.syncDraftWorkspace("d:\\projects\\ONE\\");
    expect(observed.at(-1)).toBe("one only");
    expect(composer.getSnapshot("__draft__")).toMatchObject({ draft: "one only", attachments: [attachment] });
    ws.syncDraftWorkspace(beta);
    expect(composer.getSnapshot("active")).toMatchObject({ draft: "two only", attachments: [] });
  });

  it("does not share pending text or files between case-sensitive project names or the root folder", () => {
    const { workspaceService: ws, composerService: composer } = root;
    ws.syncDraftWorkspace("/home/me/Client");
    composer.setDraft("client A");
    composer.addAttachments([attachment]);
    ws.syncDraftWorkspace("/home/me/client");
    expect(composer.getSnapshot()).toMatchObject({ draft: "", attachments: [] });
    composer.setDraft("client B");
    ws.syncDraftWorkspace("/home/me/Client/");
    expect(composer.getSnapshot()).toMatchObject({ draft: "client A", attachments: [attachment] });
    ws.syncDraftWorkspace("/");
    composer.setDraft("root only");
    ws.clearDraftWorkspace();
    expect(composer.getDraft()).toBe("");
  });

  it("keeps the public draft key for focus listeners and same-project settings changes", () => {
    const { workspaceService: ws, composerService: composer } = root;
    ws.syncDraftWorkspace(alpha);
    composer.setDraft("before configuring models", "active");
    composer.addAttachments([attachment], "__draft__");
    const focus = vi.fn();
    composer.onFocusInput(focus);
    useAppStore.setState({ connection: "starting", runtimeId: null, cwd: alpha });
    useAppStore.setState({ connection: "running", runtimeId: "next-preview" });
    composer.focusInput();
    expect(focus).toHaveBeenCalledWith("__draft__");
    expect(composer.getSnapshot()).toMatchObject({
      draft: "before configuring models", attachments: [attachment], sessionKey: "__draft__",
    });
  });

  it("keeps a populated destination when the first folder already has a draft", () => {
    const { workspaceService: ws, composerService: composer } = root;
    ws.syncDraftWorkspace(alpha);
    composer.setDraft("existing question");
    ws.clearDraftWorkspace();
    composer.setDraft("not linked yet");
    ws.syncDraftWorkspace(alpha);
    expect(composer.getDraft()).toBe("existing question");
    ws.clearDraftWorkspace();
    expect(composer.getDraft()).toBe("not linked yet");
  });

  it("adopts a new unbound draft once and keeps a late attachment in the first workspace", async () => {
    const { workspaceService: ws, composerService: composer } = root;
    let finish: (value: AttachmentPayload) => void = () => {};
    vi.spyOn(agent, "readAttachment").mockReturnValue(new Promise(resolve => { finish = resolve; }));
    composer.setDraft("first question");
    const pending = composer.attachFiles([attachment.path]);
    ws.syncDraftWorkspace(alpha);
    expect(composer.getSnapshot()).toMatchObject({ draft: "first question", pendingAttachmentReads: 1 });
    ws.syncDraftWorkspace(beta);
    expect(composer.getSnapshot()).toMatchObject({ draft: "", pendingAttachmentReads: 0 });
    finish(attachment);
    await pending;
    expect(composer.getSnapshot().attachments).toEqual([]);
    ws.syncDraftWorkspace(alpha);
    expect(composer.getSnapshot()).toMatchObject({ draft: "first question", pendingAttachmentReads: 0, attachments: [attachment] });
  });

  it("only acknowledges the source bucket after a first send is assigned a session", () => {
    const { workspaceService: ws, composerService: composer } = root;
    ws.syncDraftWorkspace(alpha);
    composer.setDraft("one");
    composer.addAttachments([attachment]);
    const release = composer.acquireDraftSend();
    const commit = composer.prepareDraftCommit("__draft__");
    ws.syncDraftWorkspace(beta);
    expect(composer.getSnapshot()).toMatchObject({ sending: false, attachments: [], draft: "" });
    composer.setDraft("two");
    ws.syncDraftWorkspace(alpha);
    useAppStore.setState({ cwd: alpha, sessionFile: "harness:new", sessionId: "new" });
    expect(composer.getSnapshot("harness:new")).toMatchObject({ draft: "one", sending: true, attachments: [attachment] });
    commit();
    release?.();
    expect(composer.getSnapshot("new")).toMatchObject({ draft: "", sending: false, attachments: [] });
    useAppStore.setState({ sessionFile: null, sessionId: null });
    ws.syncDraftWorkspace(beta);
    expect(composer.getDraft()).toBe("two");
  });

  it("does not attach the next project's draft to a late session allocation from the old preview", () => {
    const { workspaceService: ws, composerService: composer } = root;
    ws.syncDraftWorkspace(alpha);
    useAppStore.setState({ cwd: alpha });
    composer.setDraft("first turn");
    const release = composer.acquireDraftSend();
    const commit = composer.prepareDraftCommit();
    ws.syncDraftWorkspace(beta);
    composer.setDraft("private to beta");
    composer.addAttachments([attachment]);
    useAppStore.setState({ sessionFile: "harness:alpha", sessionId: "alpha" });
    expect(composer.getSnapshot("alpha")).toMatchObject({ draft: "", attachments: [] });
    commit();
    release?.();
    useAppStore.setState({ cwd: beta, sessionFile: null, sessionId: null, runtimeId: "beta-preview" });
    expect(composer.getSnapshot()).toMatchObject({ draft: "private to beta", attachments: [attachment] });
    ws.syncDraftWorkspace(alpha);
    expect(composer.getSnapshot()).toMatchObject({ draft: "", sending: false, attachments: [] });
  });

  it("restores only text in the selected project after reload without serializing attachment data", async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: (key: string) => saved.get(key) ?? null,
        setItem: (key: string, value: string) => saved.set(key, value),
        removeItem: (key: string) => saved.delete(key),
      },
      setTimeout: () => 0,
    });
    root.workspaceService.syncDraftWorkspace(alpha);
    root.composerService.setDraft("first");
    root.composerService.addAttachments([attachment]);
    root.workspaceService.syncDraftWorkspace(beta);
    root.composerService.setDraft("second");
    expect([...saved.values()]).toEqual(["first", "second"]);
    await root.fiber.dispose();
    await mount();
    root.workspaceService.syncDraftWorkspace(beta);
    expect(root.composerService.getSnapshot()).toMatchObject({ draft: "second", attachments: [] });
    root.workspaceService.syncDraftWorkspace(alpha);
    expect(root.composerService.getSnapshot()).toMatchObject({ draft: "first", attachments: [] });
  });
});
