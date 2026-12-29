/**
 * Local memory 2.0 (ADR 0009, M3): dual-layer Markdown memory (`<dataDir>/memory.md`
 * for global user preferences + `<cwd>/.qianji/memory.md` for project conventions),
 * independent injection switches, and unified-diff confirmation before Agent writes.
 */
import { readFileSync, rmSync } from "node:fs";
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import { writeFileAtomic } from "@qianji/kernel";
import "@qianji/permissions";
import { containsSensitivePreference, ErrorCode, type MemoryExportResult, type MemoryGetResult } from "@qianji/protocol";
import { asObject, optCwd, optScope, reqExistingCwd, RpcError, type RpcMethodTable } from "@qianji/rpc";
import "@qianji/session";
import { SectionOrder } from "@qianji/system-prompt";
import { textOutput, type ToolDefinition, type ToolEnv } from "@qianji/tools";
import "@qianji/ui";
import { buildMemoryDiff, nextMemoryContent, type MemoryScope, type MemoryWriteAction } from "./core.ts";
import { DEFAULT_MEMORY_INLINE_MAX_CHARS, formatMemoryDirectory, readMemorySlice, searchMemory } from "./index-search.ts";

export * from "./core.ts";
export * from "./index-search.ts";

export const name = "qianji-memory";
export const inject = ["tools", "systemPrompt"];

export interface Config {
  /** Global user memory file, e.g. `<dataDir>/memory.md`. */
  file: string;
  /** The user memory of a session that has its own, such as a chat of an added Bot. Default `file`. */
  fileFor?: (sessionId: string) => string | undefined;
  /** Inject global `<memory>` section into the system prompt. Default `true`. */
  userEnabled?: boolean;
  /** Inject workspace `<project-memory>` section into the system prompt. Default `true`. */
  projectEnabled?: boolean;
  /** Inline memory into system prompt up to this character threshold before switching to indexed mode (default 4000). */
  inlineMaxChars?: number;
  /** Optional workspace trust gate for `<cwd>/.qianji/memory.md`. */
  isTrusted?: (cwd: string) => boolean;
}

export const MAX_MEMORY_BYTES = 256 * 1024;

function addsSensitiveLine(content: string, previous = "") {
  if (!containsSensitivePreference(content)) return false;
  // A user must still be able to remove old entries or edit unrelated lines.
  const lines = (text: string) => text.split(/\r\n?|\n/);
  const counts = new Map<string, number>();
  for (const line of lines(previous)) counts.set(line, (counts.get(line) ?? 0) + 1);
  return lines(content).some(line => {
    const left = counts.get(line) ?? 0;
    if (left === 0) return containsSensitivePreference(line);
    counts.set(line, left - 1);
    return false;
  });
}

export function projectMemoryPath(cwd: string): string {
  return join(cwd, ".qianji", "memory.md");
}

export async function readMemory(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

export async function saveMemory(path: string, content: string, signal?: AbortSignal, expectedContent?: string): Promise<void> {
  if (Buffer.byteLength(content, "utf8") > MAX_MEMORY_BYTES) throw new Error("Local memory cannot exceed 256 KB");
  // Replace the file a link points to, not the link itself.
  const target = await realpath(path).catch(() => path);
  signal?.throwIfAborted();
  // Keep the final comparison and atomic write in one Host turn. Waiting for
  // approval or editing in Settings may have taken minutes in another window.
  if (expectedContent !== undefined) {
    let latest = "";
    try {
      latest = readFileSync(target, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (latest !== expectedContent) {
      throw new RpcError(ErrorCode.InvalidParams, "记忆已在别处更新，未覆盖新内容。请重新读取后再修改。");
    }
  }
  writeFileAtomic(target, content, { mode: 0o600 });
}

export interface MemoryToolOptions {
  lifetime?: AbortSignal;
  file: string;
  fileFor?: Config["fileFor"];
  ctx?: Context;
  isTrusted?: (cwd: string) => boolean;
  userEnabled?: boolean;
  projectEnabled?: boolean;
}

export type MemoryToolArgs = {
  action: "read" | "list" | "search" | MemoryWriteAction;
  scope?: MemoryScope;
  content?: string;
  query?: string;
  section?: string;
  offset?: number;
  limit?: number;
};

export function memoryTool(
  fileOrOptions: string | MemoryToolOptions,
): ToolDefinition<MemoryToolArgs> {
  const options: MemoryToolOptions = typeof fileOrOptions === "string" ? { file: fileOrOptions } : fileOrOptions;
  return {
    name: "desktop_memory",
    isConcurrencySafe: ({ action }) => action === "read" || action === "list" || action === "search",
    description: [
      "Read, search, or update the user's explicit local Qianji memory Markdown file (`scope: 'user'` for global preferences, or `scope: 'project'` for `<workspace>/.qianji/memory.md` project conventions).",
      "For large memories shown in indexed mode, use `search` (`query`), `list`, or targeted `read` (`section`, or `offset`/`limit`) instead of rewriting the whole file.",
      "Use `upsert_section` (with `section` and `content`), `append`, or `replace` only when the user explicitly asks you to remember something or states a stable preference/convention.",
      "Do not store secrets, credentials, transient task details, guesses, or sensitive personal data.",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["read", "list", "search", "append", "upsert_section", "replace", "clear"] },
        scope: {
          type: "string",
          enum: ["user", "project"],
          description: "Target memory layer: 'user' (global preferences, default) or 'project' (<workspace>/.qianji/memory.md)",
        },
        content: { type: "string", description: "Markdown content for append, upsert_section, or replace" },
        query: { type: "string", description: "Search keywords for action='search'" },
        section: { type: "string", description: "Markdown section heading title for targeted read or upsert_section" },
        offset: { type: "number", description: "1-based start line for paged read (with optional limit)" },
        limit: { type: "number", description: "Max lines for paged read (default 100) or max search hits (default 10)" },
      },
      required: ["action"],
    },
    async execute({ action, scope: rawScope, content, query, section, offset, limit }, env: ToolEnv) {
      const signal = options.lifetime ? AbortSignal.any([env.signal, options.lifetime]) : env.signal;
      signal.throwIfAborted();
      const scope: MemoryScope = rawScope === "project" ? "project" : "user";
      if ((scope === "user" ? options.userEnabled : options.projectEnabled) === false) {
        return textOutput(scope === "user" ? "Global memory is disabled." : "Project memory is disabled.", true);
      }
      if (scope === "project" && options.isTrusted?.(env.cwd) === false) {
        return textOutput("Project memory is disabled because the current workspace is not trusted.", true);
      }
      const targetPath = scope === "project" ? projectMemoryPath(env.cwd) : options.fileFor?.(env.sessionId) ?? options.file;
      const current = await readMemory(targetPath);
      signal.throwIfAborted();
      if (action === "search") {
        if (query === undefined || query.trim() === "") {
          return textOutput("desktop_memory failed: query is required for search", true);
        }
        if (current.trim() === "") {
          return textOutput(scope === "project" ? "Project memory is empty." : "Local memory is empty.");
        }
        return textOutput(searchMemory(current, query, limit));
      }
      if (action === "list") {
        if (current.trim() === "") {
          return textOutput(scope === "project" ? "Project memory is empty." : "Local memory is empty.");
        }
        return textOutput(formatMemoryDirectory(current, scope));
      }
      if (action === "read") {
        if (current === "") {
          return textOutput(scope === "project" ? "Project memory is empty." : "Local memory is empty.");
        }
        if (section !== undefined || offset !== undefined || limit !== undefined) {
          return textOutput(readMemorySlice(current, { section, offset, limit }));
        }
        return textOutput(current);
      }
      if (!["append", "upsert_section", "replace", "clear"].includes(action)) {
        return textOutput(`Unknown action ${action}.`, true);
      }
      const next = nextMemoryContent(current, action, content, section);
      if (addsSensitiveLine(next, current)) {
        return textOutput("检测到可能的密钥或密码，未写入记忆。请移除敏感内容。", true);
      }
      if (next === current) {
        return textOutput(scope === "project" ? "Project memory is already up to date." : "Local memory is already up to date.");
      }

      const ctx = options.ctx;
      if (ctx !== undefined) {
        const permissions = ctx.get("permissions");
        const ui = ctx.get("ui");
        const sessions = ctx.get("sessions");
        let needsConfirm = false;
        if (permissions !== undefined) {
          const session = sessions !== undefined && env.sessionId ? await sessions.get(env.sessionId) : undefined;
          const effective = session !== undefined ? permissions.modes(session).effective : permissions.defaultModes().effective;
          if (effective === "read-only") {
            return textOutput("Denied: Qianji is in read-only mode", true);
          }
          needsConfirm = effective !== "full-access";
        } else if (ui !== undefined && ui.canAsk(env.sessionId)) {
          needsConfirm = true;
        }

        if (needsConfirm) {
          if (ui === undefined || !ui.canAsk(env.sessionId)) {
            return textOutput("Denied: Confirmation required to update memory, but no UI is available", true);
          }
          const title = scope === "project" ? "更新当前项目记忆？" : "更新全局本地记忆？";
          const label = scope === "project" ? ".qianji/memory.md" : "memory.md";
          const scopeLabel = scope === "project" ? "当前项目记忆" : "全局本地记忆";
          const summary = action === "clear"
            ? `清空${scopeLabel}（${label}）`
            : `通过 ${action} 更新${scopeLabel}（${label}）`;
          const diffBlock = buildMemoryDiff(current, next, label);
          signal.throwIfAborted();
          const allowed = await ui.confirm(env.sessionId, title, `${summary}\n\n${diffBlock}`, signal);
          if (!allowed) {
            return textOutput(`Denied: ${title} denied by user`, true);
          }
        }
      }

      if (scope === "project" && options.isTrusted?.(env.cwd) === false) {
        return textOutput("Project memory is disabled because the current workspace is not trusted.", true);
      }
      await saveMemory(targetPath, next, signal, current);
      if (scope === "project") {
        return textOutput(
          action === "append"
            ? "Preference added to project memory."
            : action === "upsert_section"
              ? "Section updated in project memory."
              : action === "clear"
                ? "Project memory cleared."
                : "Project memory replaced.",
        );
      }
      return textOutput(
        action === "append"
          ? "Preference added to local memory."
          : action === "upsert_section"
            ? "Section updated in local memory."
            : action === "clear"
              ? "Local memory cleared."
              : "Local memory replaced.",
      );
    },
  };
}

export function apply(ctx: Context, config: Config): void {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  ctx.effect(() => () => lifetime.abort(), "memory: cancel pending operations");
  if (config.userEnabled !== false || config.projectEnabled !== false) {
    ctx.effect(
      () =>
        ctx.tools.register(
          memoryTool({
            file: config.file,
            fileFor: config.fileFor,
            userEnabled: config.userEnabled !== false,
            projectEnabled: config.projectEnabled !== false,
            lifetime: signal,
            ctx,
            ...(config.isTrusted === undefined ? {} : { isTrusted: config.isTrusted }),
          }),
        ),
      `${name}: desktop_memory`,
    );
  }

  const maxInlineChars = config.inlineMaxChars ?? DEFAULT_MEMORY_INLINE_MAX_CHARS;

  if (config.userEnabled !== false) {
    ctx.effect(
      () =>
        ctx.systemPrompt.section(
          "memory",
          async ({ sessionId }) => {
            const memory = (await readMemory(config.fileFor?.(sessionId) ?? config.file)).trim();
            if (signal.aborted) return undefined;
            if (memory === "") return undefined;
            if (memory.length <= maxInlineChars) {
              return `The user's saved preferences (local memory). Follow them unless the user says otherwise:\n<memory>\n${memory}\n</memory>`;
            }
            return `The user's saved preferences exceed the inline threshold (${memory.length} > ${maxInlineChars} chars); only a section directory is preloaded. Use \`desktop_memory\` (\`search\` or \`read\`) to inspect details:\n<memory mode="indexed">\n${formatMemoryDirectory(memory, "user")}\n</memory>`;
          },
          { order: SectionOrder.contextFiles + 50 },
        ),
      `${name}: section`,
    );
  }

  if (config.projectEnabled !== false) {
    ctx.effect(
      () =>
        ctx.systemPrompt.section(
          "project-memory",
          async ({ cwd }) => {
            if (config.isTrusted?.(cwd) === false) return undefined;
            const memory = (await readMemory(projectMemoryPath(cwd))).trim();
            if (signal.aborted) return undefined;
            if (memory === "") return undefined;
            if (memory.length <= maxInlineChars) {
              return `Project-specific conventions saved in .qianji/memory.md for this workspace. Follow them unless the user says otherwise:\n<project-memory>\n${memory}\n</project-memory>`;
            }
            return `Project-specific conventions in .qianji/memory.md exceed the inline threshold (${memory.length} > ${maxInlineChars} chars); only a section directory is preloaded. Use \`desktop_memory\` (\`search\` or \`read\`, scope: "project") to inspect details:\n<project-memory mode="indexed">\n${formatMemoryDirectory(memory, "project")}\n</project-memory>`;
          },
          { order: SectionOrder.contextFiles + 60 },
        ),
      `${name}: project-section`,
    );
  }

  ctx.inject(["rpc"], (rpcCtx) => {
    const readForRpc = async (path: string) => {
      const content = await readMemory(path);
      signal.throwIfAborted();
      return content;
    };
    const globalMemoryPath = () => resolve(config.file);
    const methods: RpcMethodTable<[raw: unknown]> = {
      "memory.get": async (raw): Promise<MemoryGetResult> => {
        const p = asObject(raw);
        const scope = optScope(p);
        if (scope === "project") {
          const cwd = optCwd(p);
          if (cwd === undefined) {
            return { scope: "project", path: "", content: "", trusted: false };
          }
          const path = resolve(projectMemoryPath(cwd));
          const trusted = config.isTrusted ? config.isTrusted(cwd) : true;
          return { scope: "project", path, content: await readForRpc(path), trusted };
        }
        const path = globalMemoryPath();
        return { scope: "user", path, content: await readForRpc(path), trusted: true };
      },

      "memory.set": async (raw): Promise<MemoryGetResult> => {
        const p = asObject(raw);
        const scope = optScope(p);
        if (typeof p.content !== "string") {
          throw new RpcError(ErrorCode.InvalidParams, "content must be a string");
        }
        if (Buffer.byteLength(p.content, "utf8") > MAX_MEMORY_BYTES) {
          throw new RpcError(ErrorCode.InvalidParams, "记忆内容不能超过 256 KB");
        }
        const projectCwd = scope === "project" ? reqExistingCwd(p) : undefined;
        const path = projectCwd !== undefined
          ? resolve(projectMemoryPath(projectCwd))
          : globalMemoryPath();
        if (p.expectedContent !== undefined && typeof p.expectedContent !== "string") {
          throw new RpcError(ErrorCode.InvalidParams, "expectedContent must be a string");
        }
        const trusted = projectCwd !== undefined && config.isTrusted ? config.isTrusted(projectCwd) : true;
        if (!trusted) throw new RpcError(ErrorCode.PermissionDenied, "此项目的记忆仅供查看。");
        if (addsSensitiveLine(p.content, p.expectedContent)) {
          throw new RpcError(ErrorCode.InvalidParams, "请移除疑似密钥或密码，再保存到记忆。");
        }
        await saveMemory(path, p.content, signal, p.expectedContent);
        return { scope, path, content: p.content, trusted };
      },

      "memory.delete": async (raw): Promise<{ ok: true }> => {
        signal.throwIfAborted();
        const p = asObject(raw);
        const scope = optScope(p);
        const cwd = scope === "project" ? reqExistingCwd(p) : undefined;
        if (cwd !== undefined && config.isTrusted?.(cwd) === false) {
          throw new RpcError(ErrorCode.PermissionDenied, "此项目的记忆仅供查看。");
        }
        const path = cwd !== undefined ? resolve(projectMemoryPath(cwd)) : globalMemoryPath();
        rmSync(path, { force: true });
        return { ok: true };
      },

      "memory.export": async (raw): Promise<MemoryExportResult> => {
        const p = asObject(raw);
        const scope = optScope(p);
        if (typeof p.destination !== "string" || p.destination.trim() === "" || !isAbsolute(p.destination.trim())) {
          throw new RpcError(ErrorCode.InvalidParams, "destination must be an absolute path");
        }
        const destination = resolve(p.destination.trim());
        const sourcePath = scope === "project"
          ? resolve(projectMemoryPath(reqExistingCwd(p)))
          : globalMemoryPath();
        const content = await readForRpc(sourcePath);
        signal.throwIfAborted();
        writeFileAtomic(destination, content);
        return { path: destination };
      },
    };

    for (const [method, handler] of Object.entries(methods)) {
      rpcCtx.effect(() => rpcCtx.rpc.method(method, handler), `${name}: ${method}`);
    }
  });
}
