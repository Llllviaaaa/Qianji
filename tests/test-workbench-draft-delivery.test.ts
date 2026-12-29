import { afterEach, expect, it, vi } from "vitest";
import { useAppStore } from "../src/store";
import { insertComposerText } from "../src/lib/insertComposerText";
import { rewindController } from "../src/lib/rewindController";
import { keptDraftKey, readKept, updateKept } from "../src/kernel/services/keptDraft";
import { dispatchWorkbenchPrompt, selectDraftCommentsForCwd, useWorkbenchLayoutStore } from "../src/store/workbenchLayoutStore";

const initial = useAppStore.getState();
const cwd = "D:/alpha";
const layout = useWorkbenchLayoutStore.getState();
const comments = () => selectDraftCommentsForCwd(useWorkbenchLayoutStore.getState(), cwd);
const add = (id: string, body: string) => layout.upsertDraftComment(cwd, {
  id, file: "notes.txt", line: 2, side: "new", lineText: "note", body,
});

afterEach(() => {
  vi.unstubAllGlobals();
  layout.clearDraftComments(cwd);
  useAppStore.setState(initial, true);
});

it("does not fill the next project's input when a review send fails", async () => {
  let finish: (sent: boolean) => void = () => {};
  const sendMessage = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
  useAppStore.setState({ cwd, connection: "running", sendMessage, showToast: vi.fn() });
  add("one", "alpha only");
  const sent = dispatchWorkbenchPrompt("alpha only", { cwd });
  useAppStore.setState({ cwd: "D:/beta", composerPrefill: "beta only" });
  finish(false);
  expect(await sent).toBe(false);
  expect(await dispatchWorkbenchPrompt("alpha only", { cwd })).toBe(false);
  expect(sendMessage).toHaveBeenCalledTimes(1);
  expect(useAppStore.getState().composerPrefill).toBe("beta only");
  expect(comments().map(item => item.body)).toEqual(["alpha only"]);
});

it("leaves offline reviews in place until the user asks to fill the composer", async () => {
  useAppStore.setState({ cwd, connection: "starting", composerPrefill: null, showToast: vi.fn() });
  expect(await dispatchWorkbenchPrompt("review", { cwd })).toBe(false);
  expect(useAppStore.getState().composerPrefill).toBeNull();
  expect(await dispatchWorkbenchPrompt("review", { cwd, prefillOnly: true })).toBe(true);
  expect(useAppStore.getState().composerPrefill).toBe("review");
});

it("clears only the submitted revisions when a review is acknowledged", () => {
  add("one", "before");
  add("two", "sent");
  const submitted = comments();
  add("one", "edited before receipt");
  add("three", "new");
  layout.clearDraftComments(cwd, submitted);
  expect(comments().map(item => item.body)).toEqual(["edited before receipt", "new"]);
});

it("keeps original text, in-window attachments and retained text when inserting reviews, templates and skills", async () => {
  const rows = new Map<string, string>();
  vi.stubGlobal("window", { localStorage: {
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => rows.set(key, value),
  } });
  useAppStore.setState({ cwd, showToast: vi.fn() });
  const key = keptDraftKey(cwd, "weekly");
  const original = " 周报\n  保留空格 \n";
  let text = original;
  let kept = updateKept(key, text);
  const setAttachments = vi.fn();
  const off = rewindController.bindTextBridge({
    getText: () => text,
    setText: next => { text = next; kept = updateKept(key, text, kept); },
  });
  const offAttachments = rewindController.bindAttachmentBridge({ getAttachments: () => [], setAttachments });
  try {
    for (let i = 0; i < 2; i++) expect(await dispatchWorkbenchPrompt("批注", { cwd, prefillOnly: true })).toBe(true);
    expect(insertComposerText("模板")).toBe("merged");
    expect(insertComposerText("模板")).toBe("unchanged");
    expect(insertComposerText("/skill:qa ", "skill")).toBe("merged");
    expect(insertComposerText("/skill:qa ", "skill")).toBe("unchanged");
    expect(setAttachments).not.toHaveBeenCalled();
  } finally {
    offAttachments();
    off();
  }
  expect(readKept(key)?.text).toBe("/skill:qa " + original + "\n\n批注\n\n模板");
});
