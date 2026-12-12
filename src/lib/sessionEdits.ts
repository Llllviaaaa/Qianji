/**
 * Which of the workspace's uncommitted changes the current session made: the
 * conversation's change card lists and undoes only those, not edits the user
 * or another session left in the same checkout.
 */
import { fileEditKind, toolFilePath } from "@qianji/protocol";
import type { GitFileChange, UiMessage } from "../types";

const EMPTY_PATHS: readonly string[] = [];
const messageEditedPathsCache = new WeakMap<UiMessage, readonly string[]>();
const arrayEditedPathsCache = new WeakMap<readonly UiMessage[], string[]>();

function editedPathsForMessage(message: UiMessage): readonly string[] {
  const cached = messageEditedPathsCache.get(message);
  if (cached) return cached;
  const calls = message.toolCalls;
  if (!calls || calls.length === 0) {
    messageEditedPathsCache.set(message, EMPTY_PATHS);
    return EMPTY_PATHS;
  }
  const found: string[] = [];
  for (const call of calls) {
    if (call.isError || call.running || fileEditKind(call.name) === null) continue;
    const path = toolFilePath(call.args);
    if (path) found.push(path);
  }
  const result = found.length > 0 ? found : EMPTY_PATHS;
  messageEditedPathsCache.set(message, result);
  return result;
}

/** The paths this session's successful edit and write tool calls wrote, as the tools were given them. */
export function sessionEditedPaths(messages: readonly UiMessage[]): string[] {
  const cached = arrayEditedPathsCache.get(messages);
  if (cached) return cached;
  const paths = new Set<string>();
  for (const message of messages) {
    const perMessage = editedPathsForMessage(message);
    for (const path of perMessage) {
      paths.add(path);
    }
  }
  const result = [...paths];
  arrayEditedPathsCache.set(messages, result);
  return result;
}

function cleanPath(path: string): string | null {
  const unified = path.replace(/\\/g, "/");
  const prefix = unified.match(/^(?:[A-Za-z]:\/|\/\/|\/)/)?.[0] ?? "";
  if (!prefix && /^[A-Za-z]:/.test(unified)) return null;
  const parts: string[] = [];
  for (const segment of unified.slice(prefix.length).split("/")) {
    if (segment === "." || segment === "") continue;
    if (segment !== "..") parts.push(segment);
    else if (!parts.pop()) return null;
  }
  return prefix + parts.join("/");
}

const absolute = /^(?:[A-Za-z]:\/|\/)/;

/** Git's status entries are repository-relative, but a tool may run from a subdirectory. */
export function changesEditedBy(
  files: readonly GitFileChange[],
  editedPaths: readonly string[],
  root = "",
  cwd = root,
): GitFileChange[] {
  const base = cleanPath(root);
  const working = cleanPath(cwd);
  if (base === null || working === null) return [];
  const insensitive = /^(?:[A-Za-z]:\/|\/\/)/.test(base);
  const key = (path: string) => insensitive ? path.toLowerCase() : path;
  const dir = (path: string) => path ? path.replace(/\/?$/, "/") : "";
  const prefix = key(dir(base));
  const edited = new Set<string>();
  for (const raw of editedPaths) {
    const path = raw.replace(/\\/g, "/");
    if (!path || /^[a-z]:[^/]/i.test(path)) continue;
    const full = cleanPath(absolute.test(path) ? path : dir(working) + path);
    if (!full || (!base && absolute.test(full)) || !key(full).startsWith(prefix)) continue;
    edited.add(key(full).slice(prefix.length));
  }
  const counts = new Map<string, number>();
  for (const file of files) {
    const path = key(file.path);
    counts.set(path, (counts.get(path) ?? 0) + 1);
  }
  return files.filter(file => edited.has(key(file.path)) && counts.get(key(file.path)) === 1);
}
