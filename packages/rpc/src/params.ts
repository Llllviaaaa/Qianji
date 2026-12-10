/**
 * Canonical JSON-RPC 2.0 parameter validation and error mapping for every Host
 * plugin that registers methods through `ctx.rpc` (`@qianji/host`, feature
 * packages, and external plugins alike). Each helper throws `RpcError` with
 * `ErrorCode.InvalidParams` and a stable `<key> must be ...` message.
 */
import { existsSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { ErrorCode, errorMessage, isRecord, type MemoryScope } from "@qianji/protocol";
import { RpcError } from "./error.ts";

export type RpcParams = Record<string, unknown>;

export interface AsObjectOptions {
  /** Whether `undefined`/`null` resolve to `{}` instead of throwing `InvalidParams`. Default `true`. */
  allowNullish?: boolean;
}

export interface ReqStringOptions {
  /** Trim the returned string. Default `true`. */
  trim?: boolean;
  /** Allow whitespace-only non-empty strings when `trim` is `false`. Default `false`. */
  allowWhitespace?: boolean;
}

export interface OptStringOptions {
  /** Trim the returned string and treat whitespace-only values as `undefined`. Default `true`. */
  trim?: boolean;
  /** When `true`, throw `InvalidParams` if present and not a string. Default `true`. */
  strict?: boolean;
}

export interface OptNumberOptions {
  /** Require `Number.isInteger(value)`. Default `false`. */
  integer?: boolean;
  /** Minimum inclusive bound. */
  min?: number;
  /** Maximum inclusive bound. */
  max?: number;
  /** Override the `InvalidParams` error message. */
  message?: string;
}

/** Validate JSON-RPC `params` as a plain object (`{}` for `undefined`/`null` unless `allowNullish: false`). */
export function asObject(raw: unknown, options?: AsObjectOptions): RpcParams {
  if (raw === undefined || raw === null) {
    if (options?.allowNullish === false) {
      throw new RpcError(ErrorCode.InvalidParams, "params must be an object");
    }
    return {};
  }
  if (!isRecord(raw)) {
    throw new RpcError(ErrorCode.InvalidParams, "params must be an object");
  }
  return raw;
}

/** Extract a required non-empty string field or throw `InvalidParams`. */
export function reqString(p: RpcParams, key: string, options?: ReqStringOptions): string {
  const value = p[key];
  const trim = options?.trim ?? true;
  const allowWhitespace = options?.allowWhitespace ?? false;
  const empty = typeof value !== "string" || (allowWhitespace ? value === "" : value.trim() === "");
  if (empty) {
    throw new RpcError(ErrorCode.InvalidParams, `${key} must be a non-empty string`);
  }
  return trim ? value.trim() : value;
}

/** Extract an optional string field, returning `undefined` when absent or blank. */
export function optString(p: RpcParams, key: string, options?: OptStringOptions): string | undefined {
  const value = p[key];
  if (value === undefined) return undefined;
  const strict = options?.strict ?? true;
  if (typeof value !== "string") {
    if (strict) {
      throw new RpcError(ErrorCode.InvalidParams, `${key} must be a string`);
    }
    return undefined;
  }
  const trim = options?.trim ?? true;
  const normalized = trim ? value.trim() : value;
  return normalized === "" ? undefined : normalized;
}

/** Extract an optional boolean field or throw `InvalidParams` when non-boolean. */
export function optBool(p: RpcParams, key: string): boolean | undefined {
  const value = p[key];
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") {
    throw new RpcError(ErrorCode.InvalidParams, `${key} must be a boolean`);
  }
  return value;
}

/** Extract an optional finite number (optionally integer and range-bounded) or throw `InvalidParams`. */
export function optNumber(p: RpcParams, key: string, options?: OptNumberOptions): number | undefined {
  const value = p[key];
  if (value === undefined) return undefined;
  const invalid =
    typeof value !== "number"
    || !Number.isFinite(value)
    || (options?.integer === true && !Number.isInteger(value))
    || (options?.min !== undefined && value < options.min)
    || (options?.max !== undefined && value > options.max);
  if (invalid) {
    const message =
      options?.message
      ?? (options?.integer === true && options.min === 0
        ? `${key} must be a non-negative integer`
        : options?.integer === true && options.min === 1
          ? `${key} must be a positive integer`
          : `${key} must be a number`);
    throw new RpcError(ErrorCode.InvalidParams, message);
  }
  return value;
}

/**
 * Resolve the `sessionId` param through `sessions` (`ctx.sessions`), throwing
 * `InvalidParams` when it is missing and `SessionNotFound` when no such session exists.
 */
export async function reqSession<S>(
  p: RpcParams,
  sessions: { get(id: string): Promise<S | undefined> },
): Promise<S> {
  const id = reqString(p, "sessionId", { trim: false, allowWhitespace: true });
  const found = await sessions.get(id);
  if (found === undefined) throw new RpcError(ErrorCode.SessionNotFound, `No session ${id}`);
  return found;
}

/**
 * Re-throw an existing `RpcError`, or wrap any other thrown value in `RpcError`
 * (defaulting to `ErrorCode.InternalError` unless `classify` maps it to a specific code).
 */
export function rethrowRpcError(
  err: unknown,
  classify?: (err: unknown, message: string) => number | undefined,
): never {
  if (err instanceof RpcError) throw err;
  const message = errorMessage(err);
  const code = classify?.(err, message) ?? ErrorCode.InternalError;
  throw new RpcError(code, message);
}

/**
 * Extract an optional absolute workspace `cwd` (resolved), or `undefined` when
 * absent or blank. Rejects non-string and relative values.
 */
export function optCwd(p: RpcParams): string | undefined {
  if (p.cwd === undefined || p.cwd === "") return undefined;
  if (typeof p.cwd !== "string") throw new RpcError(ErrorCode.InvalidParams, "cwd must be a string");
  const trimmed = p.cwd.trim();
  if (trimmed === "") return undefined;
  if (!isAbsolute(trimmed)) throw new RpcError(ErrorCode.InvalidParams, "cwd must be an absolute path");
  return resolve(trimmed);
}

/** Like `optCwd`, but the workspace directory must be given and exist on disk. */
export function reqExistingCwd(p: RpcParams): string {
  const cwd = optCwd(p);
  if (cwd === undefined || !existsSync(cwd) || !statSync(cwd).isDirectory()) {
    throw new RpcError(ErrorCode.InvalidParams, "需要打开有效的工作区目录才能操作当前项目配置");
  }
  return cwd;
}

/** Extract the `scope` of a user-or-project resource (memory, skills); defaults to `"user"`. */
export function optScope(p: RpcParams): MemoryScope {
  if (p.scope === undefined || p.scope === "user") return "user";
  if (p.scope === "project") return "project";
  throw new RpcError(ErrorCode.InvalidParams, "scope must be 'user' or 'project'");
}
