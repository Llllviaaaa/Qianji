import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { invoke } from "@tauri-apps/api/core";
import { gitClient } from "../src/lib/gitClient";
import { agent } from "../src/lib/agent";
import { useAppStore } from "../src/store";
import { ReviewDiffTab } from "../src/components/workbench/ReviewDiffTab";
import type { GitSnapshot } from "../src/types";

vi.mock("@tauri-apps/api/core", async importOriginal => ({
  ...await importOriginal<typeof import("@tauri-apps/api/core")>(),
  invoke: vi.fn(),
}));

const cwd = "/workspace-A";
const clean: GitSnapshot = { branch: "main", files: [], diff: "", isRepository: true };
const updated: GitSnapshot = { ...clean, branch: "feature" };

function deferredSnapshot() {
  let resolve: (value: GitSnapshot) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<GitSnapshot>((success, failure) => {
    resolve = success;
    reject = failure;
  });
  return { promise, resolve, reject };
}

afterEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  vi.restoreAllMocks();
  vi.mocked(invoke).mockReset();
});

describe("review refresh ordering", () => {
  it("invalidates a pre-stage snapshot without letting its completion evict the new pending read", async () => {
    const a = deferredSnapshot();
    const b = deferredSnapshot();
    vi.mocked(invoke).mockReturnValueOnce(a.promise).mockResolvedValueOnce(undefined).mockReturnValueOnce(b.promise);
    const first = gitClient.snapshot(cwd);
    expect(gitClient.snapshot(cwd)).toBe(first);
    await gitClient.stageFiles(cwd, ["hello.ts"]);
    const next = gitClient.snapshot(cwd);
    expect(next).not.toBe(first);
    a.resolve(clean);
    await first;
    expect(gitClient.snapshot(cwd)).toBe(next);
    b.resolve(updated);
    expect(await next).toEqual(updated);
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it("drops slower refreshes and shows a retryable error instead of a stale clean workspace", async () => {
    const old = deferredSnapshot();
    const git = vi.spyOn(agent, "gitSnapshot").mockReturnValueOnce(old.promise).mockRejectedValueOnce(new Error("index is corrupt"));
    useAppStore.setState({ cwd, git: clean });
    const first = useAppStore.getState().refreshGit();
    await useAppStore.getState().refreshGit();
    old.resolve(clean);
    await first;
    const state = useAppStore.getState();
    expect(state.git).toBeNull();
    expect(state.gitReadError).toContain("index is corrupt");
    const html = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>
      <ReviewDiffTab cwd={cwd} git={state.git} gitError={state.gitReadError}
        onRefreshGit={state.refreshGit} onRestoreFiles={vi.fn()} onRequestReview={vi.fn()} />
    </QueryClientProvider>);
    expect(html).toContain("重新读取");
    expect(html).toContain("index is corrupt");
    expect(html).not.toContain("工作区干净");
    git.mockResolvedValueOnce(updated);
    await state.refreshGit();
    expect(useAppStore.getState().gitReadError).toBeNull();
    expect(useAppStore.getState().git).toEqual(updated);
  });

  it("drops stale errors when another workspace is selected", async () => {
    const pending = deferredSnapshot();
    vi.spyOn(agent, "gitSnapshot").mockReturnValueOnce(pending.promise);
    useAppStore.setState({ cwd, git: clean });
    const old = useAppStore.getState().refreshGit();
    useAppStore.setState({ cwd: "/workspace-B", git: updated });
    pending.reject(new Error("old failure"));
    await old;
    expect(useAppStore.getState()).toMatchObject({ git: updated, gitReadError: null });
  });
});
