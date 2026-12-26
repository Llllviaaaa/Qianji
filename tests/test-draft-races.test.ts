import { Context } from "@deepseek-ai/cordis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComposerService } from "../src/kernel/services/composerService";
import { WorkspaceService } from "../src/kernel/services/workspaceService";
import { agent } from "../src/lib/agent";
import { useAppStore } from "../src/store";
import type { AttachmentPayload } from "../src/types";

const initial = useAppStore.getState();
const attachment: AttachmentPayload = {
  path: "notes.txt", fileName: "notes.txt", kind: "text", mimeType: "text/plain", size: 4, text: "demo",
};

describe("draft changes during navigation", () => {
  let root: Context;

  beforeEach(async () => {
    useAppStore.setState({
      cwd: "/project-a", runtimeId: "preview", sessionId: null, sessionFile: null,
      connection: "running", composerPrefill: null,
    });
    root = new Context();
    await Promise.all([root.plugin(WorkspaceService), root.plugin(ComposerService)]);
    root.workspaceService.syncDraftWorkspace("/project-a");
  });

  afterEach(async () => {
    await root.fiber.dispose();
    vi.restoreAllMocks();
    useAppStore.setState(initial, true);
  });

  it("keeps edits and late attachments made before an opened history entry finishes loading", async () => {
    const composer = root.composerService;
    let finish: (item: AttachmentPayload) => void = () => {};
    vi.spyOn(agent, "readAttachment").mockReturnValue(new Promise(resolve => { finish = resolve; }));
    // connect() enables the input with a file before syncSession supplies its id.
    useAppStore.setState({ sessionFile: "harness:one", sessionId: null, connection: "starting" });
    useAppStore.setState({ runtimeId: "history", connection: "running" });
    const onFocus = vi.fn(() => true);
    composer.onFocusInput(onFocus);
    composer.focusInput("harness:one");
    expect(onFocus).toHaveBeenCalledWith("harness:one");
    composer.setDraft("editing before sync", "harness:one");
    const pending = composer.attachFiles([attachment.path], "harness:one");
    useAppStore.setState({ sessionId: "one" });
    finish(attachment);
    await pending;
    expect(composer.getSnapshot()).toMatchObject({
      draft: "editing before sync", attachments: [attachment], pendingAttachmentReads: 0,
    });
  });

  it("keeps text typed again for a follow-up when the first send is acknowledged late", () => {
    const composer = root.composerService;
    composer.setDraft("continue");
    composer.addAttachments([attachment]);
    const release = composer.acquireDraftSend();
    const commit = composer.prepareDraftCommit();
    useAppStore.setState({ sessionFile: "harness:one", sessionId: "one" });
    composer.setDraft("");
    composer.setDraft("continue");
    composer.removeAttachment(attachment.path);
    const replacement = { ...attachment, text: "next" };
    composer.addAttachments([replacement]);
    commit();
    release?.();
    expect(composer.getSnapshot()).toMatchObject({ draft: "continue", attachments: [replacement], sending: false });
  });

  it("keeps the same pending action independent in two projects and consumes it once in each", () => {
    const { composerService: composer, workspaceService: workspace } = root;
    useAppStore.setState({ composerPrefill: "review changes" });
    workspace.syncDraftWorkspace("/project-b");
    expect(composer.getSnapshot().prefill).toBeNull();
    useAppStore.setState({ composerPrefill: "review changes" });
    expect(composer.consumePrefill()).toBe("review changes");
    expect(composer.consumePrefill()).toBeNull();
    workspace.syncDraftWorkspace("/project-a");
    expect(composer.consumePrefill()).toBe("review changes");
    expect(composer.consumePrefill()).toBeNull();
  });

  it("never offers a pending prefill from another project over the next project's draft", () => {
    const { composerService: composer, workspaceService: workspace } = root;
    workspace.syncDraftWorkspace("/project-b");
    composer.setDraft("keep this in B");
    workspace.syncDraftWorkspace("/project-a");
    composer.prefill("project A comments");
    workspace.syncDraftWorkspace("/project-b");
    expect(composer.getSnapshot()).toMatchObject({ draft: "keep this in B", prefill: null });
    expect(composer.consumePrefill()).toBeNull();
    workspace.syncDraftWorkspace("/project-a");
    expect(composer.consumePrefill()).toBe("project A comments");
  });
});
