/**
 * What crosses a process boundary by name: renderer to desktop shell (Tauri commands), clients to
 * Host (RPC methods), and events coming back from both. The names are plain strings, so without
 * this a typo or a removed handler only fails at runtime.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = join(import.meta.dirname, "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === "test" || entry.name === "dist") return [];
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const METHOD = String.raw`[a-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)+`;
/** `rpc.method("a.b", handler)` */
const DIRECT = new RegExp(String.raw`\.method\(\s*["'](${METHOD})["']`, "g");
/** `{ "a.b": handler }` tables, in files that register them in a loop. */
const TABLE = new RegExp(String.raw`^\s*["'](${METHOD})["']\s*:\s*(?:async\b|\(|[A-Za-z_]\w*\s*[,(=\n])`, "gm");
/** `something.call<Result>("a.b", …)`, `callHostRpc("a.b")`, `request("a.b")`. */
const CALL = new RegExp(
  String.raw`\b[\w.]*(?:[Cc]all|[Rr]equest|[Rr]pc)\w*\??\.?(?:<(?:[^<>()]|<(?:[^<>]|<[^<>]*>)*>|\([^()]*\))*>)?\(\s*["'](${METHOD})["']`,
  "g",
);

const sources = ["src", "packages", "plugins"]
  .flatMap((root) => sourceFiles(join(repoRoot, root)))
  .map((file) => ({ file: relative(repoRoot, file).replaceAll("\\", "/"), text: readFileSync(file, "utf8") }));

const registered = new Set<string>();
const called = new Map<string, string>();
for (const { file, text } of sources) {
  for (const match of text.matchAll(DIRECT)) registered.add(match[1] ?? "");
  if (text.includes(".method(")) for (const match of text.matchAll(TABLE)) registered.add(match[1] ?? "");
  for (const match of text.matchAll(CALL)) called.set(match[1] ?? "", file);
}

/** `invoke<Result>("command_name", …)` in the renderer. */
const INVOKE = /\binvoke(?:<[^"']*?>)?\(\s*["'](\w+)["']/g;
/** Registered but never invoked. Whether to delete them is PD-05; do not add to this list. */
const UNUSED_COMMANDS = [
  "is_safe_mode",
  "get_local_memory",
  "set_local_memory",
  "export_local_memory",
  "delete_local_memory",
  "open_appearance_directory",
  "install_appearance_extension",
  "list_pull_requests",
  "checkout_pull_request",
  "pull_request_draft_prompt",
  "create_pull_request",
  "get_pull_request_detail",
];
const invoked = new Set(
  sources.filter(({ file }) => file.startsWith("src/")).flatMap(({ text }) => [...text.matchAll(INVOKE)].map((m) => m[1] ?? "")),
);
const handlerList = /generate_handler!\[([^\]]*)\]/.exec(readFileSync(join(repoRoot, "src-tauri/src/lib.rs"), "utf8"))?.[1] ?? "";
const commands = new Set(
  handlerList
    .split(",")
    .map((entry) => entry.trim().split("::").at(-1) ?? "")
    .filter(Boolean),
);

describe("Tauri command names", () => {
  it("invoked by the renderer are registered by the desktop shell", () => {
    expect(invoked.size).toBeGreaterThan(45);
    expect([...invoked].filter((name) => !commands.has(name))).toEqual([]);
  });

  it("registered by the desktop shell are used by the renderer", () => {
    expect([...commands].filter((name) => !invoked.has(name))).toEqual(UNUSED_COMMANDS);
  });
});

function names(pattern: RegExp, texts: readonly string[]): string[] {
  return [...new Set(texts.flatMap((text) => [...text.matchAll(pattern)].map((match) => match[1] ?? "")))];
}

function rustSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return rustSources(full);
    return entry.name.endsWith(".rs") ? [readFileSync(full, "utf8")] : [];
  });
}

const allTexts = sources.map(({ text }) => text);

/** An event nobody sends fails silently: the listener just never runs. */
describe("event names", () => {
  it("listened for from the desktop shell are emitted by it", () => {
    const listened = names(/\blisten(?:<[^"']*?>)?\(\s*["']([^"']+)["']/g, allTexts);
    const emitted = new Set(names(/\.emit\(\s*"([^"]+)"/g, rustSources(join(repoRoot, "src-tauri/src"))));
    expect(listened.length).toBeGreaterThan(2);
    expect(listened.filter((name) => !emitted.has(name))).toEqual([]);
  });

  it("subscribed to from the Host are sent by it", () => {
    const subscribed = names(/\bonNotification(?:<[^"']*?>)?\(\s*["']([^"']+)["']/g, allTexts);
    const sent = new Set(names(/\b(?:broadcast|broadcaster|notify)(?:\?\.)?\(\s*["']([^"']+)["']/g, allTexts));
    expect(subscribed.length).toBeGreaterThan(8);
    expect(subscribed.filter((name) => !sent.has(name))).toEqual([]);
  });
});

describe("RPC method names", () => {
  it("are all found by this scan", () => {
    // Guards the patterns themselves: if they stop matching, the check below passes vacuously.
    expect(called.size).toBeGreaterThan(130);
    expect(registered.size).toBeGreaterThan(150);
  });

  it("called by a client are registered on the Host", () => {
    const missing = [...called].filter(([method]) => !registered.has(method)).map(([method, file]) => `${method} (${file})`);
    expect(missing).toEqual([]);
  });
});
