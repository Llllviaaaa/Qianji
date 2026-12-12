/**
 * Taken from the Pi engine's pidesktop-checkpoints.ts, which went with Pi in P6c (ADR 0009).
 * Both write refs under refs/pidesktop/checkpoints and prune them together.
 */
import type { CheckpointDiffResult } from "@qianji/protocol";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnGit } from "@qianji/kernel";

export const QIANJI_CHECKPOINT_RETENTION = 250;
export interface WorkspaceCheckpoint {
  version: 1;
  root: string;
  tree: string;
  indexTree: string;
  ref: string;
  createdAt: string;
}

export type WorkspaceCheckpointDiff = CheckpointDiffResult;

async function runGit(
  cwd: string,
  args: string[],
  options: { env?: Record<string, string>; input?: Buffer | string; signal?: AbortSignal } = {},
): Promise<{ stdout: Buffer }> {
  if (options.signal?.aborted) throw new Error("Checkpoint aborted");
  const result = await spawnGit(cwd, args, { ...options, env: { ...process.env, ...options.env } });
  if (options.signal?.aborted) throw new Error("Checkpoint aborted");
  if (result.error) throw result.error;
  if (!result.ok) throw new Error(result.stderr || `git ${args[0]} failed with code ${result.code}`);
  return result;
}

async function repositoryRoot(cwd: string, signal?: AbortSignal): Promise<string | null> {
  try {
    const result = await runGit(cwd, ["rev-parse", "--show-toplevel"], { signal });
    return result.stdout.toString("utf8").trim() || null;
  } catch {
    return null;
  }
}

async function headTree(root: string, signal?: AbortSignal): Promise<string | null> {
  try {
    const result = await runGit(root, ["rev-parse", "--verify", "HEAD^{tree}"], { signal });
    return result.stdout.toString("utf8").trim() || null;
  } catch {
    return null;
  }
}

async function worktreeTree(root: string, signal?: AbortSignal): Promise<string> {
  const temp = await mkdtemp(join(tmpdir(), "qianji-checkpoint-"));
  const indexFile = join(temp, "index");
  const env = { GIT_INDEX_FILE: indexFile };
  try {
    const base = await headTree(root, signal);
    if (base) await runGit(root, ["read-tree", base], { env, signal });
    else await runGit(root, ["read-tree", "--empty"], { env, signal });
    await runGit(root, ["add", "-A", "--", "."], { env, signal });
    const tree = await runGit(root, ["write-tree"], { env, signal });
    return tree.stdout.toString("utf8").trim();
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function indexTree(root: string, signal?: AbortSignal): Promise<string> {
  const result = await runGit(root, ["write-tree"], { signal });
  return result.stdout.toString("utf8").trim();
}

function checkpointEnvironment(): Record<string, string> {
  return {
    GIT_AUTHOR_NAME: "Qianji",
    GIT_AUTHOR_EMAIL: "checkpoint@qianji.local",
    GIT_COMMITTER_NAME: "Qianji",
    GIT_COMMITTER_EMAIL: "checkpoint@qianji.local",
  };
}

export async function pruneWorkspaceCheckpoints(root: string, retain = QIANJI_CHECKPOINT_RETENTION): Promise<number> {
  const result = await runGit(root, [
    "for-each-ref",
    "--sort=-creatordate",
    "--format=%(refname)",
    "refs/qianji/checkpoints",
    "refs/pidesktop/checkpoints",
  ]);
  const refs = result.stdout.toString("utf8").split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
  const stale = refs.slice(Math.max(0, retain));
  await Promise.all(stale.map((ref) => runGit(root, ["update-ref", "-d", ref])));
  return stale.length;
}

/** Capture tracked and non-ignored workspace files without touching the real Git index. */
export async function createWorkspaceCheckpoint(cwd: string, signal?: AbortSignal): Promise<WorkspaceCheckpoint | null> {
  if (signal?.aborted) return null;
  const root = await repositoryRoot(cwd, signal);
  if (!root || signal?.aborted) return null;
  try {
    const [tree, stagedTree] = await Promise.all([worktreeTree(root, signal), indexTree(root, signal)]);
    if (signal?.aborted) return null;
    const id = randomUUID();
    const ref = `refs/qianji/checkpoints/${id}`;
    const commit = await runGit(root, ["commit-tree", tree], {
      env: checkpointEnvironment(),
      input: `Qianji workspace checkpoint ${id}\n`,
      signal,
    });
    await runGit(root, ["update-ref", ref, commit.stdout.toString("utf8").trim()], { signal });
    await pruneWorkspaceCheckpoints(root);
    return {
      version: 1,
      root,
      tree,
      indexTree: stagedTree,
      ref,
      createdAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function isWorkspaceCheckpoint(value: unknown): value is WorkspaceCheckpoint {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<WorkspaceCheckpoint>;
  return item.version === 1
    && typeof item.root === "string"
    && typeof item.tree === "string"
    && typeof item.indexTree === "string"
    && typeof item.ref === "string";
}

export async function diffWorkspaceCheckpoint(checkpoint: WorkspaceCheckpoint, previewPaths?: string[]): Promise<WorkspaceCheckpointDiff> {
  const currentTree = await worktreeTree(checkpoint.root);
  const currentIndex = await indexTree(checkpoint.root);
  const result = await runGit(checkpoint.root, [
    "diff",
    "--name-only",
    "--no-ext-diff",
    currentTree,
    checkpoint.tree,
    "--",
  ]);
  const files = result.stdout.toString("utf8").split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
  let preview: WorkspaceCheckpointDiff["preview"];
  if (previewPaths?.length && currentIndex === checkpoint.indexTree && /^[a-f0-9]{40,64}$/.test(checkpoint.tree)) {
    const patch = await runGit(checkpoint.root, [
      "--literal-pathspecs", "-c", "core.quotePath=false", "diff", "--no-renames", "--no-ext-diff",
      "--no-textconv", "--unified=3", checkpoint.tree, currentTree, "--", ...previewPaths,
    ]);
    if (patch.stdout.length <= 4 * 1024 * 1024) {
      preview = { root: checkpoint.root, diff: patch.stdout.toString("utf8") };
    }
  }
  return {
    ...(preview ? { preview } : {}),
    changed: currentTree !== checkpoint.tree || currentIndex !== checkpoint.indexTree,
    files,
    indexChanged: currentIndex !== checkpoint.indexTree,
  };
}

/** Restore the captured file contents and staging state. Ignored files are deliberately untouched. */
export async function restoreWorkspaceCheckpoint(checkpoint: WorkspaceCheckpoint): Promise<WorkspaceCheckpointDiff> {
  const diff = await diffWorkspaceCheckpoint(checkpoint);
  if (!diff.changed) return diff;
  const currentTree = await worktreeTree(checkpoint.root);
  if (currentTree !== checkpoint.tree) {
    const patch = await runGit(checkpoint.root, [
      "diff",
      "--binary",
      "--full-index",
      "--no-ext-diff",
      currentTree,
      checkpoint.tree,
      "--",
    ]);
    if (patch.stdout.length > 0) {
      await runGit(checkpoint.root, ["apply", "--binary", "--whitespace=nowarn", "-"], { input: patch.stdout });
    }
  }
  await runGit(checkpoint.root, ["read-tree", checkpoint.indexTree]);
  return diff;
}
