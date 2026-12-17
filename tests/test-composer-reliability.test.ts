import { Context } from "@deepseek-ai/cordis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveChatEnterAction } from "../src/builtin-plugins/core-composer/composerKeys";
import { ComposerService } from "../src/kernel/services/composerService";
import { agent } from "../src/lib/agent";
import { useAppStore } from "../src/store";
import type { AttachmentPayload } from "../src/types";

const enter = { key: "Enter", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false };
const plain = { requireCtrlEnter: false };
const file = (path: string): AttachmentPayload => ({
  path, fileName: path, kind: "text", mimeType: "text/plain", size: 1,
});

function pendingFile() {
  let resolve: (value: AttachmentPayload) => void = () => {};
  const promise = new Promise<AttachmentPayload>(finish => { resolve = finish; });
  return { promise, resolve };
}

it("does not submit incomplete mentions or repeat submissions, and preserves reverse tab navigation", () => {
  const active = { ...plain, hasActiveSuggestion: true };
  const loading = { ...plain, suggestionLoading: true };
  expect(resolveChatEnterAction(enter, loading)).toBe("prevent");
  const ctrlSend = { requireCtrlEnter: true, suggestionLoading: true };
  expect(resolveChatEnterAction({ ...enter, ctrlKey: true }, ctrlSend)).toBe("prevent");
  expect(resolveChatEnterAction({ ...enter, metaKey: true }, ctrlSend)).toBe("prevent");
  expect(resolveChatEnterAction({ ...enter, ctrlKey: true, key: "\n" }, ctrlSend)).toBe("prevent");
  expect(resolveChatEnterAction({ ...enter, ctrlKey: true }, loading)).toBe("insert-newline");
  expect(resolveChatEnterAction({ ...enter, keyCode: 229 }, loading)).toBe("ignore");
  expect(resolveChatEnterAction({ ...enter, isComposing: true }, active)).toBe("ignore");
  expect(resolveChatEnterAction({ ...enter, shiftKey: true }, loading)).toBe("ignore");
  expect(resolveChatEnterAction({ ...enter, key: "Tab", shiftKey: true }, active)).toBe("ignore");
  expect(resolveChatEnterAction({ ...enter, repeat: true }, plain)).toBe("prevent");
  expect(resolveChatEnterAction({ ...enter, repeat: true }, active)).toBe("prevent");
  expect(resolveChatEnterAction({ ...enter, ctrlKey: true, repeat: true }, { requireCtrlEnter: true })).toBe("prevent");
});

describe("asynchronous composer attachments", () => {
  let root: Context;
  beforeEach(async () => {
    useAppStore.setState({ runtimeId: "draft-runtime", sessionId: null, sessionFile: null });
    root = new Context();
    await root.plugin(ComposerService);
  });
  afterEach(async () => {
    await root.fiber.dispose();
    useAppStore.setState({ runtimeId: null, sessionId: null, sessionFile: null, showToast: useAppStore.getInitialState().showToast });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("holds one send across remounts and session assignment, then releases only its own lock", () => {
    const composer = root.composerService;
    composer.setDraft("first message");
    const release = composer.acquireDraftSend();
    expect(release).toBeDefined();
    expect(composer.acquireDraftSend("__draft__")).toBeUndefined();
    useAppStore.setState({ sessionId: "assigned", sessionFile: "harness:assigned" });
    expect(composer.getSnapshot().sending).toBe(true);
    expect(composer.acquireDraftSend("harness:assigned")).toBeUndefined();
    release?.();
    expect(composer.getSnapshot().sending).toBe(false);
    const retry = composer.acquireDraftSend("assigned");
    expect(retry).toBeDefined();
    release?.();
    expect(composer.getSnapshot().sending).toBe(true);
    retry?.();
    expect(composer.getDraft()).toBe("first message");
  });

  it("keeps a Home draft and pending attachments out of history while its old preview runtime is still alive", async () => {
    const composer = root.composerService;
    const previous = useAppStore.getState().connection;
    const late = pendingFile();
    vi.spyOn(agent, "readAttachment").mockReturnValue(late.promise);
    try {
      useAppStore.setState({ connection: "running" });
      composer.setDraft("private home draft");
      const pending = composer.attachFiles(["private.txt"]);
      expect(composer.acquireDraftSend()).toBeUndefined();
      useAppStore.setState({ connection: "starting", sessionFile: "harness:history" });
      expect(composer.getSnapshot()).toMatchObject({ draft: "", pendingAttachmentReads: 0 });
      useAppStore.setState({ runtimeId: "historical", connection: "running", sessionId: "history" });
      late.resolve(file("private.txt"));
      await pending;
      expect(composer.getSnapshot()).toMatchObject({ draft: "", attachments: [] });
      expect(composer.getSnapshot("__draft__")).toMatchObject({
        draft: "private home draft", attachments: [file("private.txt")],
      });
    } finally {
      useAppStore.setState({ connection: previous });
    }
  });

  it("ties parallel reads to the original draft, even when a typed session is assigned then switched", async () => {
    const composer = root.composerService;
    composer.setDraft("explain");
    const late = pendingFile();
    vi.spyOn(agent, "readAttachment").mockImplementation(path => path === "late" ? late.promise : Promise.resolve(file(path)));
    const first = composer.attachFiles(["late"]);
    const second = composer.attachFiles(["early"]);
    expect(composer.getSnapshot().pendingAttachmentReads).toBe(2);
    useAppStore.setState({ sessionId: "assigned", sessionFile: "harness:assigned" });
    await second;
    expect(composer.getSnapshot().pendingAttachmentReads).toBe(1);
    useAppStore.setState({ sessionId: "another", sessionFile: "harness:another" });
    expect(composer.getSnapshot().pendingAttachmentReads).toBe(0);
    late.resolve(file("late"));
    await first;
    expect(composer.getSnapshot().attachments).toEqual([]);
    expect(composer.getSnapshot("assigned")).toMatchObject({
      pendingAttachmentReads: 0, attachments: [file("early"), file("late")], draft: "explain",
    });
  });

  it("does not leak a closed side chat's late results into a new draft with the same ID", async () => {
    const composer = root.composerService;
    const key = "side-chat:temporary";
    composer.getSnapshot(key);
    const late = pendingFile();
    vi.spyOn(agent, "readAttachment").mockReturnValue(late.promise);
    const pending = composer.attachFiles(["private.txt"], key);
    composer.releaseTemporaryDraft(key);
    composer.setDraft("another conversation", key);
    late.resolve(file("private.txt"));
    await pending;
    expect(composer.getSnapshot(key)).toMatchObject({ attachments: [], pendingAttachmentReads: 0 });
  });

  it("bounds reads, skips duplicate paths and preserves selection order even after partial failure", async () => {
    const pending = pendingFile();
    const toast = vi.spyOn(useAppStore.getState(), "showToast").mockImplementation(() => undefined);
    const read = vi.spyOn(agent, "readAttachment").mockImplementation(async path => {
      if (path === "a") return pending.promise;
      if (path === "b") throw new Error("missing file");
      return file(path);
    });
    const adding = root.composerService.attachFiles(["a", "b", "c", "c", "d", "e", "f"]);
    expect(read).toHaveBeenCalledTimes(4);
    pending.resolve(file("a"));
    await adding;
    expect(read).toHaveBeenCalledTimes(6);
    expect(root.composerService.getSnapshot().attachments.map(item => item.path)).toEqual(["a", "c", "d", "e", "f"]);
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("missing file"), "error");
  });

  it("keeps readable images when other pasted images fail, are empty or exceed the size limit", async () => {
    const toast = vi.spyOn(useAppStore.getState(), "showToast").mockImplementation(() => undefined);
    vi.stubGlobal("FileReader", class {
      result = "data:image/png;base64,eA==";
      onload?: () => void;
      onabort?: () => void;
      readAsDataURL(image: File) {
        if (image.name === "bad.png") this.onabort?.();
        else this.onload?.();
      }
    });
    const image = (name: string, data: string | Uint8Array<ArrayBuffer> = "x") => new File([data], name, { type: "image/png" });
    await root.composerService.attachImages([
      image("bad.png"), image("ok.png"), image("empty.png", ""), image("large.png", new Uint8Array(12 * 1024 * 1024 + 1)),
    ]);
    expect(root.composerService.getSnapshot()).toMatchObject({
      attachments: [{ fileName: "ok.png", data: "eA==" }], pendingAttachmentReads: 0,
    });
    expect(toast).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("3 个附件未添加"), "error");
  });
});
