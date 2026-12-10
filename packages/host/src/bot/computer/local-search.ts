/**
 * Cross-platform local `find` and `grep` helpers for `LocalExecController`
 * (`packages/host/src/bot/computer/local-search.ts`).
 *
 * Enforces the `sensitiveLocalPath` deny-list (lexical + `realpathNearest`)
 * on every traversed directory and file when `sandboxed === true`.
 */
import { open, readdir, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { realpathNearest, sensitiveLocalPath } from "./local-path-guard.ts";
import { escapeRegExp } from "@qianji/protocol";

const SKIP_DIRS = new Set([".git", "node_modules"]);
const MAX_GREP_FILE_BYTES = 1024 * 1024;

function globToRegExp(pattern: string): RegExp {
  const trimmed = pattern.trim();
  if (trimmed === "" || trimmed === "*") return /^.*$/;
  const escaped = trimmed.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`, "i");
}

function buildSearchRegExp(pattern: string): RegExp {
  try {
    return new RegExp(pattern, "i");
  } catch {
    return new RegExp(escapeRegExp(pattern), "i");
  }
}

async function isBlockedPath(
  candidate: string,
  roots: readonly string[],
  dataDir: string,
): Promise<boolean> {
  if (sensitiveLocalPath(candidate, { roots, dataDir }) !== undefined) return true;
  const real = await realpathNearest(candidate).catch(() => candidate);
  return sensitiveLocalPath(real, { roots, dataDir }) !== undefined;
}

function formatResultPath(full: string, rootDir: string, workspaceRoot: string): string {
  if (rootDir === workspaceRoot) {
    return relative(rootDir, full).replace(/\\/g, "/");
  }
  return full;
}

export async function findLocalFiles(params: {
  rootDir: string;
  workspaceRoot: string;
  dataDir: string;
  pattern: string;
  sandboxed: boolean;
  maxResults?: number;
  maxDepth?: number;
}): Promise<string[]> {
  const { rootDir, workspaceRoot, dataDir, pattern, sandboxed, maxResults = 200, maxDepth = 6 } = params;
  const matcher = globToRegExp(pattern);
  const realWs = await realpathNearest(workspaceRoot).catch(() => workspaceRoot);
  const roots = realWs === workspaceRoot ? [workspaceRoot] : [workspaceRoot, realWs];
  const matches: string[] = [];

  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > maxDepth || matches.length >= maxResults) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (matches.length >= maxResults) break;
      if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (sandboxed && (await isBlockedPath(full, roots, dataDir))) continue;
      if (matcher.test(entry.name)) {
        matches.push(formatResultPath(full, rootDir, workspaceRoot));
      }
      if (entry.isDirectory()) {
        await walk(full, depth + 1);
      }
    }
  };

  await walk(rootDir, 0);
  return matches;
}

async function grepSingleFile(
  filePath: string,
  displayPath: string,
  regex: RegExp,
  matches: string[],
  maxResults: number,
): Promise<void> {
  if (matches.length >= maxResults) return;
  let size: number;
  try {
    const st = await stat(filePath);
    if (!st.isFile() || st.size === 0 || st.size > MAX_GREP_FILE_BYTES) return;
    size = st.size;
  } catch {
    return;
  }
  let buf: Buffer;
  try {
    const fh = await open(filePath, "r");
    try {
      buf = Buffer.alloc(size);
      const { bytesRead } = await fh.read(buf, 0, size, 0);
      buf = buf.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
  } catch {
    return;
  }
  if (buf.includes(0)) return;
  const lines = buf.toString("utf8").split(/\r?\n/);
  for (let i = 0; i < lines.length && matches.length < maxResults; i += 1) {
    const line = lines[i] ?? "";
    if (regex.test(line)) {
      matches.push(`${displayPath}:${i + 1}:${line.slice(0, 300)}`);
    }
  }
}

export async function grepLocalFiles(params: {
  targetPath: string;
  workspaceRoot: string;
  dataDir: string;
  pattern: string;
  sandboxed: boolean;
  maxResults?: number;
  maxDepth?: number;
}): Promise<string[]> {
  const { targetPath, workspaceRoot, dataDir, pattern, sandboxed, maxResults = 200, maxDepth = 6 } = params;
  const regex = buildSearchRegExp(pattern);
  const realWs = await realpathNearest(workspaceRoot).catch(() => workspaceRoot);
  const roots = realWs === workspaceRoot ? [workspaceRoot] : [workspaceRoot, realWs];
  const matches: string[] = [];

  const targetStat = await stat(targetPath);
  if (targetStat.isFile()) {
    if (!sandboxed || !(await isBlockedPath(targetPath, roots, dataDir))) {
      await grepSingleFile(
        targetPath,
        formatResultPath(targetPath, workspaceRoot, workspaceRoot),
        regex,
        matches,
        maxResults,
      );
    }
    return matches;
  }

  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > maxDepth || matches.length >= maxResults) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (matches.length >= maxResults) break;
      if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (sandboxed && (await isBlockedPath(full, roots, dataDir))) continue;
      if (entry.isDirectory()) {
        await walk(full, depth + 1);
      } else if (entry.isFile()) {
        await grepSingleFile(
          full,
          formatResultPath(full, targetPath, workspaceRoot),
          regex,
          matches,
          maxResults,
        );
      }
    }
  };

  await walk(targetPath, 0);
  return matches;
}
