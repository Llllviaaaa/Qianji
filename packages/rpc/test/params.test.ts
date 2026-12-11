import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ErrorCode } from "@qianji/protocol";
import {
  asObject,
  optBool,
  optCwd,
  optNumber,
  optScope,
  optString,
  reqExistingCwd,
  reqString,
  rethrowRpcError,
  RpcError,
} from "../src/index.ts";

describe("@qianji/rpc params", () => {
  it("validates objects, required strings, optional primitives, and numbers", () => {
    expect(asObject(undefined)).toEqual({});
    expect(asObject(null)).toEqual({});
    expect(asObject({ a: 1 })).toEqual({ a: 1 });
    expect(() => asObject(undefined, { allowNullish: false })).toThrow("params must be an object");
    expect(() => asObject(["bad"])).toThrow("params must be an object");

    expect(reqString({ id: "  abc  " }, "id")).toBe("abc");
    expect(reqString({ text: "  hi  " }, "text", { trim: false })).toBe("  hi  ");
    expect(reqString({ raw: "   " }, "raw", { trim: false, allowWhitespace: true })).toBe("   ");
    expect(() => reqString({ id: "   " }, "id")).toThrow("id must be a non-empty string");

    expect(optString({}, "k")).toBeUndefined();
    expect(optString({ k: "  v " }, "k")).toBe("v");
    expect(optString({ k: "   " }, "k")).toBeUndefined();
    expect(optString({ k: null }, "k", { strict: false })).toBeUndefined();
    expect(() => optString({ k: 42 }, "k")).toThrow("k must be a string");

    expect(optBool({}, "flag")).toBeUndefined();
    expect(optBool({ flag: true }, "flag")).toBe(true);
    expect(() => optBool({ flag: "yes" }, "flag")).toThrow("flag must be a boolean");

    expect(optNumber({ seq: 0 }, "seq", { integer: true, min: 0 })).toBe(0);
    expect(() => optNumber({ seq: -1 }, "seq", { integer: true, min: 0 })).toThrow("seq must be a non-negative integer");
    expect(() => optNumber({ limit: 0 }, "limit", { integer: true, min: 1 })).toThrow("limit must be a positive integer");
  });

  it("preserves existing RpcError instances and maps custom error classes", () => {
    const existing = new RpcError(ErrorCode.SessionBusy, "busy");
    expect(() => rethrowRpcError(existing)).toThrow(existing);

    try {
      rethrowRpcError(new Error("forbidden"), () => ErrorCode.PermissionDenied);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(RpcError);
      expect((err as RpcError).code).toBe(ErrorCode.PermissionDenied);
      expect((err as RpcError).message).toBe("forbidden");
    }

    try {
      rethrowRpcError(new Error("boom"));
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(RpcError);
      expect((err as RpcError).code).toBe(ErrorCode.InternalError);
    }
  });
});

describe("@qianji/rpc workspace params", () => {
  it("validates optional absolute cwd, required existing cwd, and user/project scope", () => {
    expect(optCwd({})).toBeUndefined();
    expect(optCwd({ cwd: "" })).toBeUndefined();
    expect(optCwd({ cwd: "   " })).toBeUndefined();
    expect(() => optCwd({ cwd: 1 })).toThrow("cwd must be a string");
    expect(() => optCwd({ cwd: "relative/dir" })).toThrow("cwd must be an absolute path");
    const dir = mkdtempSync(join(tmpdir(), "qianji-rpc-params-"));
    try {
      expect(optCwd({ cwd: ` ${dir} ` })).toBe(resolve(dir));
      expect(reqExistingCwd({ cwd: dir })).toBe(resolve(dir));
      expect(() => reqExistingCwd({})).toThrow("需要打开有效的工作区目录");
      expect(() => reqExistingCwd({ cwd: join(dir, "missing") })).toThrow("需要打开有效的工作区目录");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    expect(optScope({})).toBe("user");
    expect(optScope({ scope: "user" })).toBe("user");
    expect(optScope({ scope: "project" })).toBe("project");
    try {
      optScope({ scope: "global" });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(RpcError);
      expect((err as RpcError).code).toBe(ErrorCode.InvalidParams);
      expect((err as RpcError).message).toBe("scope must be 'user' or 'project'");
    }
  });
});
