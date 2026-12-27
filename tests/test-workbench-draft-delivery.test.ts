import { afterEach, expect, it, vi } from "vitest";
import { useAppStore } from "../src/store";
import { dispatchWorkbenchPrompt, selectDraftCommentsForCwd, useWorkbenchLayoutStore } from "../src/store/workbenchLayoutStore";

const initial = useAppStore.getState();
const cwd = "D:/alpha";
const layout = useWorkbenchLayoutStore.getState();
const comments = () => selectDraftCommentsForCwd(useWorkbenchLayoutStore.getState(), cwd);
const add = (id: string, body: string) => layout.upsertDraftComment(cwd, {
  id, file: "notes.txt", line: 2, side: "new", lineText: "note", body,
});

afterEach(() => {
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
