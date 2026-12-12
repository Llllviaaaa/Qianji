import type { Context } from "@deepseek-ai/cordis";
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ErrorCode, isRecord } from "@qianji/protocol";
import { asObject, reqSession, RpcError } from "@qianji/rpc";
import { MAX_FRAMES, traceKey, type Frame } from "./locations.ts";

export const name = "debug-trace";
export const inject = ["rpc", "sessions"];

function within(base: string, file: string) {
  const rel = relative(base, file);
  return rel && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel) ? rel : undefined;
}

function validIndex(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 10_000_000;
}

async function resolveFrame(raw: unknown, cwd: string, root: string): Promise<Frame | undefined> {
  if (!isRecord(raw) || !validIndex(raw.line) || (raw.column !== undefined && !validIndex(raw.column)) ||
      typeof raw.path !== "string" || !raw.path || raw.path.length > 768) return;
  try {
    const file = raw.path.startsWith("file:///") ? fileURLToPath(raw.path) : raw.path;
    if (/^[\\/]{2}|[\p{Cc}\p{Cf}?#]/u.test(file) || /:/.test(file.replace(/^[A-Za-z]:[\\/]/, ""))) return;
    const relativePath = within(cwd, resolve(cwd, file));
    if (!relativePath) return;
    const parts = relativePath.split(sep);
    if (parts.length > 48 || parts.some(part => /^(?:\.git|node_modules|\.env(?:\..*)?)$/i.test(part))) return;
    let path = root;
    for (const [i, part] of parts.entries()) {
      path = join(path, part);
      const info = await lstat(path);
      if (info.isSymbolicLink() || (i === parts.length - 1 ? !info.isFile() : !info.isDirectory())) return;
    }
    if (!within(root, await realpath(path))) return;
    return { path: parts.join("/"), line: raw.line, ...(raw.column ? { column: raw.column } : {}) };
  } catch {
    return;
  }
}

export async function resolveTrace(cwd: string, frames: unknown[]) {
  if (!frames.length || frames.length > MAX_FRAMES) throw new RpcError(ErrorCode.InvalidParams, "请提供 1 至 60 个报错位置。");
  const root = await realpath(cwd);
  const matches = await Promise.all(frames.map(row => resolveFrame(row, cwd, root)));
  const valid = matches.filter((frame): frame is Frame => frame !== undefined);
  return {
    frames: [...new Map(valid.map(frame => [traceKey(frame), frame])).values()],
    skipped: frames.length - valid.length,
  };
}

export function apply(ctx: Context) {
  ctx.effect(() => ctx.rpc.method("debugTrace.resolve", async raw => {
    const params = asObject(raw);
    const session = await reqSession(params, ctx.sessions);
    if (!Array.isArray(params.frames) || session.header.parent || session.header.side || session.summary().archived) {
      throw new RpcError(ErrorCode.InvalidParams, "请在项目主会话中定位报错。");
    }
    return resolveTrace(session.header.cwd, params.frames);
  }), "debug-trace: resolve");
}
export default { name, inject, apply };
