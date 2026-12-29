import { afterEach, expect, it, vi } from "vitest";
import { createStore } from "zustand";
import { splitAttachedFiles } from "@qianji/protocol";
import { harnessRuntimes } from "../src/lib/harnessRuntime";
import { StoreContext } from "../src/store/context";
import { createTranscriptSlice } from "../src/store/transcript";
import { useAppStore, type AppState } from "../src/store";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function conversation() {
  vi.stubGlobal("window", globalThis);
  const store = createStore<AppState>(() => useAppStore.getInitialState());
  const ctx = new StoreContext(store.setState, store.getState);
  vi.spyOn(ctx, "toast").mockImplementation(() => undefined);
  vi.spyOn(ctx, "raise").mockImplementation(() => undefined);
  vi.spyOn(ctx, "refreshStats").mockResolvedValue(undefined);
  const prompt = vi.spyOn(harnessRuntimes, "prompt").mockResolvedValue(undefined);
  const abort = vi.spyOn(harnessRuntimes, "abort").mockResolvedValue(undefined);
  store.setState({
    ...createTranscriptSlice(store.setState, store.getState, ctx),
    refreshSessions: async () => {},
    refreshGit: async () => {},
    runtimeId: "a",
    isStreaming: true,
  });
  const activate = (runtimeId: string) => store.setState({
    runtimeId,
    isStreaming: true,
    managedFollowUpQueue: ctx.managedFollowUpsByRuntime.get(runtimeId) ?? [],
  });
  const { sendMessage, handleEvent } = store.getState();
  const end = async (runtimeId = "a", outcome = "done") => {
    handleEvent(runtimeId, { type: "turn-end", outcome });
    await Promise.resolve();
    await Promise.resolve();
  };
  return { get: store.getState, queue: (text: string) => sendMessage(text, [], "followUp"), activate, prompt, abort, end };
}

it("holds stopped items across a late turn-end and runtime changes, while new items still drain", async () => {
  const { get, queue, activate, prompt, abort, end } = conversation();
  let finish = () => {};
  abort.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
  await queue("old");
  await queue("also old");
  const stop = get().abort();
  expect(await queue("racing send")).toBe(false);
  activate("b");
  await queue("other task");
  finish();
  await stop;
  await end("a");
  expect(get().managedFollowUpQueue.map((item) => item.text)).toEqual(["other task"]);
  await end("b");
  activate("a");
  expect(get().managedFollowUpQueue.map((item) => item.paused)).toEqual([true, true]);
  await queue("new");
  await end();
  expect(prompt.mock.calls.map(([runtime, input]) => [runtime, input.message])).toEqual([["b", "other task"], ["a", "new"]]);
  await get().steerManagedFollowUp(get().managedFollowUpQueue[1].id);
  await end();
  expect(prompt.mock.calls.map(([, input]) => input.message)).toEqual(["other task", "new", "also old"]);
  get().removeManagedFollowUp(get().managedFollowUpQueue[0].id);
  expect(get().managedFollowUpQueue).toEqual([]);
});

it.each(["error", "aborted", "max-turns", "interrupted"])("keeps follow-ups on hold after %s", async (outcome) => {
  const { get, queue, prompt, end } = conversation();
  await queue("on hold");
  if (outcome === "interrupted") get().handleEvent("a", { type: "turn-interrupted" });
  await end("a", outcome === "interrupted" ? "done" : outcome);
  await end();
  expect(get().managedFollowUpQueue[0]).toMatchObject({ text: "on hold", paused: true });
  expect(prompt).not.toHaveBeenCalled();
});

it("does not drain after a turn ends without a confirmed outcome", async () => {
  const { get, queue, prompt, end } = conversation();
  await queue("check before sending");
  get().handleEvent("a", { type: "turn-end" });
  await end();
  expect(get().managedFollowUpQueue[0]?.paused).toBe(true);
  expect(prompt).not.toHaveBeenCalled();
});

it("retains a failed automatic or explicit send without retrying it on another turn", async () => {
  const { get, queue, prompt, end } = conversation();
  await queue("first");
  await queue("second");
  prompt.mockRejectedValue(new Error("offline"));
  await end();
  expect(get().managedFollowUpQueue.map((item) => item.paused)).toEqual([true, true]);
  const [first, second] = get().managedFollowUpQueue;
  await get().steerManagedFollowUp(first.id);
  await end();
  expect(get().managedFollowUpQueue).toEqual([first, second]);
  expect(prompt).toHaveBeenCalledTimes(2);
});

it("keeps the queue text separate from the file reference and sends the reference only once", async () => {
  const { get, prompt, end } = conversation();
  await get().sendMessage("read", [{
    path: "/demo/a.txt", fileName: "a.txt", mimeType: "text/plain", size: 5, kind: "text", text: "hello",
  }], "followUp");
  expect(get().managedFollowUpQueue[0].text).toBe("read");
  await end();
  expect(splitAttachedFiles(prompt.mock.calls[0][1].message)).toEqual({
    text: "read", files: [{ fileName: "a.txt", path: "/demo/a.txt" }],
  });
});
