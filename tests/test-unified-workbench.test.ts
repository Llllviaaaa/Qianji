import { Context } from "@deepseek-ai/cordis";
import { ErrorCode } from "@qianji/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { agent } from "../src/lib/agent";
import { SlotRegistry } from "../src/kernel/slots";
import { BetterSidebarCompatService } from "../src/lib/clientPluginBootstrap";
import { HarnessRpcError, type HarnessConnection } from "../src/lib/harnessClient";
import { HarnessRuntimes } from "../src/lib/harnessRuntime";
import {
  applyWorkbenchOpenNotification,
  useWorkbenchStore,
} from "../src/store/workbenchStore";

afterEach(() => {
  useWorkbenchStore.getState().resetForTest();
  vi.restoreAllMocks();
});

describe("betterSidebar compatibility shim", () => {
  it("maps tabs onto the right and bottom workbench slots and removes them with the plugin", async () => {
    const slots = new SlotRegistry();
    const ctx = new Context();
    await ctx.plugin(BetterSidebarCompatService, slots);

    const compatFiber = ctx.plugin({
      name: "legacy-sidebar-plugin",
      inject: ["betterSidebar"],
      apply(compatCtx: Context) {
        compatCtx.betterSidebar.registerTab({
          id: "office-viewer",
          title: () => "Office Viewer",
          component: ({ scope }) => `cwd:${String((scope as { cwd?: string }).cwd)}`,
        });
        compatCtx.betterSidebar.registerTab({
          id: "bottom-log",
          title: "Bottom Log",
          bottomOnly: true,
          component: () => "bottom-content",
        });
      },
    });
    await compatFiber;

    const tabs = (slotKey: string) => slots.getEntries(slotKey).map((entry) => [entry.id, entry.meta?.label]);
    expect(tabs("workbench.panes")).toEqual([["office-viewer", "Office Viewer"]]);
    expect(tabs("workbench.bottom.tabs")).toEqual([["bottom-log", "Bottom Log"]]);

    const view = slots.getKeyedCandidates("workbench.panes", "office-viewer")[0]?.component as unknown as (
      props: { cwd: string; sessionFile: string },
    ) => unknown;
    expect(view({ cwd: "D:/Demo", sessionFile: "harness:s1" })).toBe("cwd:D:/Demo");

    ctx.betterSidebar.activateTab("office-viewer");
    expect(useWorkbenchStore.getState().rightOpen).toBe(true);
    expect(useWorkbenchStore.getState().activeTab).toBe("office-viewer");

    await compatFiber.dispose();
    expect(tabs("workbench.panes")).toEqual([]);
    expect(tabs("workbench.bottom.tabs")).toEqual([]);

    await ctx.fiber.dispose();
    slots.dispose();
  });
});

describe("Unified Workbench Store & Host Notification Routing", () => {
  it("normalizes workspace paths with :line suffixes, preserves dirty edits, saves via writeWorkspaceFile, and selects neighbor on close", async () => {
    const readSpy = vi.spyOn(agent, "readWorkspaceFile").mockImplementation(async (_cwd, path) => ({
      path,
      fileName: path.split("/").pop() ?? path,
      text: `initial:${path}`,
      size: 16,
      truncated: false,
      isBinary: false,
    }));
    const writeSpy = vi.spyOn(agent, "writeWorkspaceFile").mockResolvedValue(undefined);

    const cwd = "D:\\Workspace\\Demo";
    await useWorkbenchStore.getState().openFile(cwd, "D:\\Workspace\\Demo\\src\\App.tsx:48:5");

    let state = useWorkbenchStore.getState();
    expect(state.rightOpen).toBe(true);
    expect(state.activeTab).toBe("editor");
    expect(state.activeFilePath).toBe("src/App.tsx");
    expect(state.openFiles[0]).toMatchObject({
      path: "src/App.tsx",
      content: "initial:src/App.tsx",
      savedContent: "initial:src/App.tsx",
      line: 48,
      loading: false,
    });

    // User edits the file -> re-opening at another line preserves unsaved edits without re-reading disk.
    useWorkbenchStore.getState().updateFileContent("src/App.tsx", "edited content");
    readSpy.mockClear();
    await useWorkbenchStore.getState().openFile(cwd, "src/App.tsx", { line: 99, endLine: 105 });
    expect(readSpy).not.toHaveBeenCalled();
    state = useWorkbenchStore.getState();
    expect(state.openFiles[0]?.content).toBe("edited content");
    expect(state.openFiles[0]?.line).toBe(99);
    expect(state.openFiles[0]?.endLine).toBe(105);

    // Save writes to disk and marks buffer clean.
    const saved = await useWorkbenchStore.getState().saveFile(cwd, "src/App.tsx");
    expect(saved).toBe(true);
    expect(writeSpy).toHaveBeenCalledWith(cwd, "src/App.tsx", "edited content");
    expect(useWorkbenchStore.getState().openFiles[0]?.savedContent).toBe("edited content");

    // Open two more files and verify neighbor selection on close.
    await useWorkbenchStore.getState().openFile(cwd, "src/second.ts");
    await useWorkbenchStore.getState().openFile(cwd, "src/third.ts");
    useWorkbenchStore.getState().selectFile("src/second.ts");
    useWorkbenchStore.getState().closeFile("src/second.ts");
    expect(useWorkbenchStore.getState().activeFilePath).toBe("src/third.ts");

    useWorkbenchStore.getState().closeFile("src/third.ts");
    expect(useWorkbenchStore.getState().activeFilePath).toBe("src/App.tsx");
  });

  it("refuses to overwrite binary or truncated files on saveFile", async () => {
    vi.spyOn(agent, "readWorkspaceFile").mockResolvedValueOnce({
      path: "assets/logo.png",
      fileName: "logo.png",
      text: null,
      size: 512,
      truncated: false,
      isBinary: true,
      mimeType: "image/png",
      data: "AAAA",
    });
    const writeSpy = vi.spyOn(agent, "writeWorkspaceFile");

    const cwd = "D:\\Workspace\\Demo";
    await useWorkbenchStore.getState().openFile(cwd, "assets/logo.png");
    const saved = await useWorkbenchStore.getState().saveFile(cwd, "assets/logo.png");
    expect(saved).toBe(false);
    expect(writeSpy).not.toHaveBeenCalled();
  });

  it("routes all Host workbench/open notification targets accurately", async () => {
    vi.spyOn(agent, "readWorkspaceFile").mockResolvedValue({
      path: "README.md",
      fileName: "README.md",
      text: "# Demo",
      size: 6,
      truncated: false,
      isBinary: false,
    });

    const cwd = "D:\\Workspace\\Demo";
    applyWorkbenchOpenNotification({ target: "files" }, cwd);
    expect(useWorkbenchStore.getState().activeTab).toBe("files");

    applyWorkbenchOpenNotification({ target: "review" }, cwd);
    expect(useWorkbenchStore.getState().activeTab).toBe("review");

    applyWorkbenchOpenNotification({ target: "preview", url: "http://127.0.0.1:4173/" }, cwd);
    expect(useWorkbenchStore.getState().activeTab).toBe("preview");
    expect(useWorkbenchStore.getState().previewUrl).toBe("http://127.0.0.1:4173/");

    applyWorkbenchOpenNotification({ target: "summary" }, cwd);
    expect(useWorkbenchStore.getState().activeTab).toBe("summary");

    applyWorkbenchOpenNotification({ target: "side-chat" }, cwd);
    expect(useWorkbenchStore.getState().activeTab).toBe("side-chat");

    applyWorkbenchOpenNotification({ target: "terminal" }, cwd);
    expect(useWorkbenchStore.getState().bottomOpen).toBe(true);
    expect(useWorkbenchStore.getState().activeBottomTab).toBe("terminal");

    applyWorkbenchOpenNotification({ target: "editor", path: "README.md", line: 3 }, cwd);
    await vi.waitFor(() => {
      expect(useWorkbenchStore.getState().activeTab).toBe("editor");
      expect(useWorkbenchStore.getState().activeFilePath).toBe("README.md");
      expect(useWorkbenchStore.getState().openFiles[0]?.line).toBe(3);
    });
  });

  it("degrades rewind and setPermission cleanly when checkpoints or permissions plugins are disabled", async () => {
    const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const runtimes = new HarnessRuntimes(async () => ({
      host: { protocolVersion: "1.0", host: { name: "test", version: "0.5.0" }, capabilities: { methods: [] } },
      call: (async <T>(method: string, params?: Record<string, unknown>): Promise<T> => {
        calls.push({ method, ...(params === undefined ? {} : { params }) });
        if (method === "session.subscribe") {
          return { status: { running: false }, events: [] } as unknown as T;
        }
        if (method === "checkpoint.list" || method === "permission.set") {
          throw new HarnessRpcError({ code: ErrorCode.MethodNotFound, message: `Method not found: ${method}` });
        }
        return {} as T;
      }) as HarnessConnection["call"],
      onNotification: () => () => undefined,
      onClose: () => undefined,
      close: () => undefined,
    }));

    const { runtimeId } = await runtimes.start("D:\\Workspace\\Demo", "harness:s-1");
    await expect(runtimes.setPermission(runtimeId, { permission: "ask" })).resolves.toBeUndefined();
    await expect(runtimes.inspectRewind(runtimeId, "3")).resolves.toMatchObject({
      hasCheckpoint: false, checkpointUnavailable: true,
    });
    for (const mode of ["code", "both"] as const) {
      await expect(runtimes.executeRewind(runtimeId, "3", mode)).rejects.toThrow("请在设置中启用「代码快照」");
    }
    expect(calls.some((c) => c.method === "session.rewind" || c.method === "checkpoint.restore")).toBe(false);
    await expect(runtimes.rewind(runtimeId, "3")).resolves.toBe(true);
    expect(calls.some((c) => c.method === "session.rewind" && c.params?.toSeq === 2)).toBe(true);
    runtimes.close();
  });

  it("opens .html and .svg files in dynamic preview mode by default and switches between preview, split, and code", async () => {
    vi.spyOn(agent, "readWorkspaceFile").mockImplementation(async (_cwd, path) => ({
      path,
      fileName: path.split("/").pop() ?? path,
      text: path.endsWith(".svg")
        ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'
        : "<!doctype html><html><body><h1>Pelican</h1></body></html>",
      size: 64,
      truncated: false,
      isBinary: false,
    }));

    const cwd = "D:\\Workspace\\Demo";
    await useWorkbenchStore.getState().openFile(cwd, "pelican-bicycle.html");
    expect(useWorkbenchStore.getState().openFiles[0]?.viewMode).toBe("preview");

    useWorkbenchStore.getState().setFileViewMode("pelican-bicycle.html", "split");
    expect(useWorkbenchStore.getState().openFiles[0]?.viewMode).toBe("split");

    useWorkbenchStore.getState().setFileViewMode("pelican-bicycle.html", "code");
    expect(useWorkbenchStore.getState().openFiles[0]?.viewMode).toBe("code");

    // Opening with an explicit line number jumps straight to source code view.
    await useWorkbenchStore.getState().openFile(cwd, "chart.html:18");
    expect(useWorkbenchStore.getState().openFiles.find((f) => f.path === "chart.html")?.viewMode).toBe("code");

    // Standalone .svg also opens in preview mode when clicked without a line anchor.
    await useWorkbenchStore.getState().openFile(cwd, "diagram.svg");
    expect(useWorkbenchStore.getState().openFiles.find((f) => f.path === "diagram.svg")?.viewMode).toBe("preview");
  });
});
