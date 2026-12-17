// The store's slices (src/store, P6e): each provides its own members, none
// provides another's, and together they are the whole store, so composing
// them with spreads cannot silently overwrite a field or an action.
import { describe, expect, it, vi } from "vitest";

Object.assign(globalThis, { window: globalThis });
const { useAppStore } = await import("../src/store/index.ts");
const { StoreContext } = await import("../src/store/context.ts");
const { createRuntimeSlice } = await import("../src/store/runtime.ts");
const { createSessionsSlice } = await import("../src/store/sessions.ts");
const { createTranscriptSlice } = await import("../src/store/transcript.ts");
const { createUiSlice } = await import("../src/store/ui.ts");

describe("store slices", () => {
  it("shows the first goal result when its command starts the session", async () => {
    const { harnessRuntimes } = await import("../src/lib/harnessRuntime.ts");
    const { setState: set, getState: get } = useAppStore;
    const ctx = new StoreContext(set, get);
    const before = get();
    try {
      set({ runtimeId: "draft", sessionFile: null, messages: [], refreshSessions: async () => {} });
      const run = vi.spyOn(harnessRuntimes, "runCommand").mockResolvedValue({ handled: true, output: "新目标已创建" });
      vi.spyOn(harnessRuntimes, "sessionFileOf").mockReturnValue("harness:first");
      vi.spyOn(harnessRuntimes, "state").mockRejectedValue(new Error("state unavailable"));
      expect(await createTranscriptSlice(set, get, ctx).sendMessage("/goal 优化输入")).toBe(true);
      expect(run).toHaveBeenCalledWith("draft", "goal", "优化输入", { ensureSession: true });
      expect(get().sessionFile).toBe("harness:first");
      expect(get().messages.at(-1)).toMatchObject({ role: "notice", content: "新目标已创建" });
    } finally {
      vi.restoreAllMocks();
      set(before);
    }
  });

  it("does not retarget a queued send if the session changes while the model loads", async () => {
    const { setState: set, getState: get } = useAppStore;
    const ctx = new StoreContext(set, get);
    const before = get();
    try {
      set({ runtimeId: "a", isStreaming: true, sessionFile: "first" });
      ctx.pendingModelChange = { runtimeId: "a", promise: Promise.resolve() };
      const sent = createTranscriptSlice(set, get, ctx).sendMessage("private draft", [], "followUp");
      set({ runtimeId: "b", sessionFile: "second" });
      expect(await sent).toBe(false);
      expect(ctx.managedFollowUpsByRuntime.size).toBe(0);
    } finally {
      set(before);
    }
  });

  it("do not overlap and together make up the store", () => {
    const { setState: set, getState: get } = useAppStore;
    const ctx = new StoreContext(set, get);
    const slices = [createRuntimeSlice, createSessionsSlice, createTranscriptSlice, createUiSlice].map((create) => Object.keys(create(set, get, ctx)));
    const all = slices.flat();
    expect(new Set(all).size).toBe(all.length);
    expect(new Set(all)).toEqual(new Set(Object.keys(useAppStore.getState())));
    expect(slices[0]).toContain("gitReadError");
    expect(slices.map((keys) => keys.length)).toEqual([40, 18, 18, 15]);
  });
});
