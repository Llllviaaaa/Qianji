import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, parse, relative, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { leavesDirectory } from "@qianji/kernel";
import type { UiPendingResult } from "@qianji/protocol";
import { resolveBundlerMetafileInput } from "../packages/host/src/plugin-manifest.ts";
import { canonicalPath } from "../packages/host/src/plugin-paths.ts";
import { ClientBundleRegistry } from "../packages/host/src/client-bundles.ts";
import { fetchPendingUiEvents, routePendingUiEvents } from "../src/lib/harnessPendingUi";
import type { HarnessRuntimes } from "../src/lib/harnessRuntime";
import type { TranscriptEvent } from "../src/lib/transcript";
import { ExtensionRequestQueues, IsolatedExtensionQueue } from "../src/store/extensionQueue";
import { createIsolatedPoolEntry } from "../src/kernel/services/sessionHandle";
import type { ExtensionUIRequest } from "../src/types";

function makeInputRequest(id: string, title = `Ask ${id}`): ExtensionUIRequest {
  return {
    type: "extension_ui_request",
    id,
    method: "input",
    title,
    placeholder: "__qianjiPermission__",
  };
}

describe("Permission & Question approval pipeline regressions", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resolves Bun --compile B:/~BUN/root relative metafile.inputs inside pluginDir while rejecting escapes", async () => {
    const root = mkdtempSync(join(tmpdir(), "qj-metafile-path-"));
    tempDirs.push(root);
    const pluginDir = join(root, "my-plugin");
    const outsideDir = join(root, "outside-secret");
    mkdirSync(pluginDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });

    const clientFile = join(pluginDir, "client.tsx");
    const outsideFile = join(outsideDir, "secret.ts");
    writeFileSync(clientFile, "export default function () {}\n", "utf8");
    writeFileSync(outsideFile, "export const secret = 1;\n", "utf8");

    const pluginCanonical = canonicalPath(pluginDir);
    const clientCanonical = canonicalPath(clientFile);
    const outsideCanonical = canonicalPath(outsideFile);
    const driveRoot = parse(pluginCanonical).root;

    // Simulate Bun single-file executable `B:/~BUN/root` metafile input key (`../../<path-from-drive-root>`)
    const relFromDrive = relative(driveRoot, clientCanonical).replace(/\\/g, "/");
    const bunVirtualInputKey = `../../${relFromDrive}`;
    expect(resolveBundlerMetafileInput(bunVirtualInputKey, pluginCanonical)).toBe(clientCanonical);

    // Direct plugin-dir relative key also resolves cleanly
    expect(resolveBundlerMetafileInput("client.tsx", pluginCanonical)).toBe(clientCanonical);

    // Real escape outside pluginDir MUST still resolve outside pluginRootCanonical
    const outsideRelFromDrive = relative(driveRoot, outsideCanonical).replace(/\\/g, "/");
    const escapedKey = `../../${outsideRelFromDrive}`;
    const resolvedEscaped = resolveBundlerMetafileInput(escapedKey, pluginCanonical);
    // On another drive than the cwd the relative path is absolute rather than `..`-prefixed.
    expect(leavesDirectory(relative(pluginCanonical, resolvedEscaped))).toBe(true);

    // End-to-end compile through ClientBundleRegistry succeeds for valid pluginDir
    const registry = new ClientBundleRegistry();
    const compiled = await registry.compile("my-plugin", pluginDir, clientFile);
    expect(compiled.code).toContain("window.__ModuleLoader__.load");
  });

  it("queues concurrent ui/request dialogs FIFO, matches by requestId, and migrates across session switches", () => {
    const queues = new ExtensionRequestQueues();
    const req1 = makeInputRequest("ui-1", "First approval");
    const req2 = makeInputRequest("ui-2", "Second approval");

    const first = queues.enqueue("rt-1", "harness:sess-a", req1);
    expect(first).toEqual({ head: req1, count: 1, added: true });

    // Re-enqueuing the same id deduplicates without reporting as newly added
    const dup = queues.enqueue("rt-1", "harness:sess-a", req1);
    expect(dup).toEqual({ head: req1, count: 1, added: false });

    // Second concurrent request queues behind req-1 instead of overwriting it
    const second = queues.enqueue("rt-1", "harness:sess-a", req2);
    expect(second).toEqual({ head: req1, count: 2, added: true });

    // Switching sessions allocates a brand-new runtimeId (`rt-2`) for the same sessionFile
    const adopted = queues.adoptSession("rt-2", "harness:sess-a");
    expect(adopted).toEqual({ head: req1, count: 2 });

    // Answering req-1 pops only req-1 and immediately surfaces req-2
    const taken1 = queues.take("rt-2", "ui-1");
    expect(taken1).toEqual({ target: req1, head: req2, count: 1 });

    // Duplicate answer for already-popped req-1 is a safe no-op
    const takenDup = queues.take("rt-2", "ui-1");
    expect(takenDup).toEqual({ target: null, head: req2, count: 1 });

    // Cancelling req-2 clears the queue cleanly
    const cancelImpacts = queues.cancel("ui-2");
    expect(cancelImpacts.some((item) => item.runtimeId === "rt-2" && item.head === null && item.count === 0)).toBe(true);
    expect(queues.headOf("rt-2")).toBeNull();
  });

  it("handles ui-cancel on head vs queued tail without dropping remaining requests", () => {
    const queues = new ExtensionRequestQueues();
    const req1 = makeInputRequest("ui-a");
    const req2 = makeInputRequest("ui-b");
    const req3 = makeInputRequest("ui-c");
    queues.enqueue("rt-1", "harness:sess-1", req1);
    queues.enqueue("rt-1", "harness:sess-1", req2);
    queues.enqueue("rt-1", "harness:sess-1", req3);

    // Cancelling head advances to req-2
    queues.cancel("ui-a");
    expect(queues.headOf("rt-1")).toEqual(req2);
    expect(queues.countOf("rt-1")).toBe(2);

    // Cancelling tail keeps req-2 on screen
    queues.cancel("ui-c");
    expect(queues.headOf("rt-1")).toEqual(req2);
    expect(queues.countOf("rt-1")).toBe(1);
  });

  it("rehydrates Host ui.pending onto matching sessions and streaming subagent parents without leaking onto idle tasks", async () => {
    const rpcCall = vi.fn(async (method: string): Promise<UiPendingResult> => {
      expect(method).toBe("ui.pending");
      return {
        requests: [
          {
            requestId: "req-direct",
            sessionId: "sess-1",
            kind: "input",
            title: "Direct approval",
            placeholder: "__qianjiPermission__",
          },
          {
            requestId: "req-subagent",
            sessionId: "sess-child-subagent",
            kind: "confirm",
            title: "Subagent approval",
            message: "Allow child tool?",
          },
          {
            requestId: "req-notify",
            sessionId: "sess-1",
            kind: "notify",
            message: "ignore me",
            level: "info",
          },
        ],
      };
    });

    const entries = await fetchPendingUiEvents(<T,>(method: string) => rpcCall(method) as Promise<T>);
    expect(entries).toHaveLength(2);

    // Case 1: Active runtime matches sess-1 and is streaming -> gets direct + subagent
    const emittedStreaming: Array<{ runtimeId: string; id: string }> = [];
    routePendingUiEvents(entries, {
      runtimesOf: (sid) => (sid === "sess-1" ? [{ id: "rt-main", streaming: true }] : []),
      getFallbackRuntime: () => ({ id: "rt-main", streaming: true }),
      emit: (runtimeId, events) => {
        for (const ev of events) {
          if (ev.type === "ui-request") emittedStreaming.push({ runtimeId, id: ev.request.id });
        }
      },
    });
    expect(emittedStreaming).toEqual([
      { runtimeId: "rt-main", id: "req-direct" },
      { runtimeId: "rt-main", id: "req-subagent" },
    ]);

    // Case 2: Idle new-task runtime (streaming: false) must NOT receive unrelated subagent/background approvals
    const emittedIdle: Array<{ runtimeId: string; id: string }> = [];
    routePendingUiEvents(entries, {
      runtimesOf: () => [],
      getFallbackRuntime: () => ({ id: "rt-idle", streaming: false }),
      emit: (runtimeId, events) => {
        for (const ev of events) {
          if (ev.type === "ui-request") emittedIdle.push({ runtimeId, id: ev.request.id });
        }
      },
    });
    expect(emittedIdle).toEqual([]);
  });

  it.each(["same-file", "policy-denied"])("keeps side chats closed when the fork is unsafe (%s)", async (failure) => {
    const stop = vi.fn(async () => undefined);
    const prompt = vi.fn(async () => undefined);
    const setPermission = vi.fn(async () => { throw new Error("policy denied"); });
    const runtimes = {
      subscribe: () => () => undefined,
      onHostStatus: () => () => undefined,
      thinkingLevels: () => [],
      start: async () => ({ runtimeId: "side-runtime", sessionForked: true }),
      state: async () => ({ sessionFile: failure === "same-file" ? "harness:main" : "harness:side" }),
      stop, prompt, setPermission,
    } as unknown as HarnessRuntimes;
    const entry = createIsolatedPoolEntry("isolated:side", "side", {
      cwd: resolve("."), parentSessionFile: "harness:main", isolated: true,
    }, runtimes);
    try {
      expect(await entry.sendMessage("must not send")).toBe(false);
      expect(entry.getSnapshot()).toMatchObject({ phase: "error", runtimeId: null, sessionFile: null });
      expect(prompt).not.toHaveBeenCalled();
      expect(setPermission).toHaveBeenCalledTimes(failure === "same-file" ? 0 : 1);
      expect(stop).toHaveBeenCalledWith("side-runtime");
    } finally {
      entry.dispose();
    }
  });

  it("supports ui-request queuing, syncPendingUi, answerExtension, and ui-cancel on isolated SessionHandle", async () => {
    const isolatedQueue = new IsolatedExtensionQueue();
    const r1 = makeInputRequest("iso-1");
    const r2 = makeInputRequest("iso-2");
    expect(isolatedQueue.enqueue(r1)).toEqual(r1);
    expect(isolatedQueue.enqueue(r2)).toEqual(r1);
    expect(isolatedQueue.take("iso-1")).toEqual({ target: r1, head: r2 });

    const listeners = new Set<(runtimeId: string, event: TranscriptEvent) => void>();
    const responded: Array<{ id: string; response: unknown }> = [];
    const syncPendingCalls: Array<string | undefined> = [];

    const mockRuntimes = {
      subscribe: (fn: (runtimeId: string, event: TranscriptEvent) => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      onHostStatus: () => () => undefined,
      thinkingLevels: () => ["medium"],
      start: async () => ({ runtimeId: "iso-rt-1", sessionLoaded: true, sessionForked: false }),
      stop: async () => undefined,
      state: async () => ({ sessionId: "worker-1", sessionFile: "harness:worker-1", isStreaming: true, isCompacting: false }),
      models: async () => [],
      commands: async () => [],
      messages: async () => [],
      sessionFileOf: () => "harness:worker-1",
      setPermission: async () => undefined,
      syncPendingUi: async (targetRuntimeId?: string) => {
        syncPendingCalls.push(targetRuntimeId);
      },
      respond: async (request: ExtensionUIRequest, response: unknown) => {
        responded.push({ id: request.id, response });
      },
      stats: async () => null,
      abort: async () => undefined,
    } as unknown as HarnessRuntimes;

    const entry = createIsolatedPoolEntry("iso:worker-1", "worker-1", {
      cwd: resolve("."),
      isolated: true,
      autoStart: true,
    }, mockRuntimes);

    // Wait for autoStart ensureRuntime microtasks to finish
    await new Promise((r) => setTimeout(r, 15));
    expect(entry.getSnapshot().runtimeId).toBe("iso-rt-1");
    expect(syncPendingCalls).toContain("iso-rt-1");

    const emit = (ev: TranscriptEvent) => {
      for (const fn of listeners) fn("iso-rt-1", ev);
    };

    emit({ type: "ui-request", request: r1 });
    emit({ type: "ui-request", request: r2 });
    expect(entry.getSnapshot().extensionRequest?.id).toBe("iso-1");

    await entry.answerExtension({ value: JSON.stringify({ decision: "allow_once" }) }, "iso-1");
    expect(responded).toHaveLength(1);
    expect(responded[0]?.id).toBe("iso-1");
    expect(entry.getSnapshot().extensionRequest?.id).toBe("iso-2");

    emit({ type: "ui-cancel", requestId: "iso-2" });
    expect(entry.getSnapshot().extensionRequest).toBeNull();

    emit({ type: "ui-request", request: makeInputRequest("lost-receipt") });
    vi.spyOn(mockRuntimes, "respond").mockRejectedValueOnce(new Error("lost connection"));
    await expect(entry.answerExtension({ confirmed: false }, "lost-receipt")).rejects.toThrow("lost connection");
    expect(syncPendingCalls).toEqual(["iso-rt-1", "iso-rt-1"]);
    expect(entry.getSnapshot().extensionRequest).toBeNull();

    entry.dispose();
  });
});
