/**
 * Local Machine Execution (`This Computer`) controller implementing the unified
 * `SandBox` contract with `LocalSandboxMode` (`sandboxed | unsandboxed`),
 * `LocalToolPermission` (`ask | always | never`), turn-scoped `directionEpoch`
 * approval retirement, process-level sandbox isolation, and UTF-8 PowerShell
 * console execution (`packages/host/src/bot/computer/local-exec.ts`).
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { mkdir, open, readdir, stat, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import path, { dirname, join } from "node:path";
import type {
  BotLocalCapability,
  BotLocalComputerInfo,
  LocalSandboxMode,
  LocalToolPermission,
  PendingBotApproval,
} from "@qianji/protocol";
import {
  attachWindowsJobObject,
  bindAsyncJobObjectDisposer,
  buildSandboxedEnv,
  inspectSandboxedCommand,
  inspectSelfKillCommand,
} from "@qianji/tool-bash";
import { openLocalVerifiedReadStream, writeStreamAtomicVerified } from "./file-transfer.ts";
import {
  normalizeLocalPath,
  realpathNearest,
  resolveLocalReadPath,
  resolveLocalWritePath,
} from "./local-path-guard.ts";
import { findLocalFiles, grepLocalFiles } from "./local-search.ts";
import type { BoxDirEntry, BoxExecResult, BoxReadFileResult, SandBox } from "./remote-box.ts";

export const LOCAL_APPROVAL_TTL_MS = 30 * 60_000;

export type ComputerHelperInvoke = (
  payload: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<Record<string, unknown>>;

export interface LocalExecApprovalBridge {
  enqueueApproval(
    entry: Omit<PendingBotApproval, "id" | "createdAt" | "expiresAt">,
    rawCommand?: string,
    ttlMs?: number,
  ): Promise<PendingBotApproval>;
  retireApprovals(ids: readonly string[], reason: string): Promise<void>;
}

interface TrackedLocalApproval {
  approvalId: string;
  sessionId: string;
  epoch: number;
}

const POWERSHELL_UTF8_PRELUDE =
  "[Console]::InputEncoding = [System.Text.Encoding]::UTF8; " +
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; " +
  "$OutputEncoding = [System.Text.Encoding]::UTF8; ";

export function deriveLocalMachineId(dataDir: string, platform: NodeJS.Platform = process.platform): string {
  const prefix = platform === "win32" ? "win" : platform === "darwin" ? "mac" : "linux";
  const digest = createHash("sha256").update(`${platform}:${hostname()}:${dataDir}`).digest("hex").slice(0, 12);
  return `${prefix}-${digest}`;
}

export class LocalExecController implements SandBox {
  private readonly machineId: string;
  private permission: LocalToolPermission;
  private sandboxMode: LocalSandboxMode;
  private readonly epochs = new Map<string, number>();
  private readonly pendingByApproval = new Map<string, TrackedLocalApproval>();
  private readonly sessionGrants = new Map<string, number>();

  constructor(
    private readonly deps: {
      dataDir: string;
      getWorkspaceDir: () => string;
      getPermission: () => LocalToolPermission;
      setPermission: (next: LocalToolPermission) => Promise<void> | void;
      getSandboxMode?: () => LocalSandboxMode;
      setSandboxMode?: (next: LocalSandboxMode) => Promise<void> | void;
      hasNativeGuiHelper: () => boolean;
      approvalBridge?: LocalExecApprovalBridge;
    },
  ) {
    this.machineId = deriveLocalMachineId(deps.dataDir);
    this.permission = deps.getPermission();
    this.sandboxMode = deps.getSandboxMode?.() ?? "sandboxed";
  }

  getInfo(): BotLocalComputerInfo {
    this.permission = this.deps.getPermission();
    this.sandboxMode = this.deps.getSandboxMode?.() ?? this.sandboxMode;
    const capabilities: BotLocalCapability[] = ["exec", "files"];
    if (this.deps.hasNativeGuiHelper()) capabilities.push("gui");
    return {
      machineId: this.machineId,
      label: hostname() || "This Computer",
      platform: process.platform,
      connected: true,
      workspaceRoot: this.deps.getWorkspaceDir(),
      permission: this.permission,
      sandboxMode: this.sandboxMode,
      capabilities,
    };
  }

  getPermission(): LocalToolPermission {
    this.permission = this.deps.getPermission();
    return this.permission;
  }

  getSandboxMode(): LocalSandboxMode {
    this.sandboxMode = this.deps.getSandboxMode?.() ?? this.sandboxMode;
    return this.sandboxMode;
  }

  async setSandboxMode(next: LocalSandboxMode): Promise<LocalSandboxMode> {
    this.sandboxMode = next;
    await this.deps.setSandboxMode?.(next);
    return next;
  }

  inspectCommand(command: string): string | undefined {
    const trimmed = command.trim();
    if (trimmed === "") return undefined;
    if (this.getSandboxMode() === "sandboxed") {
      return inspectSandboxedCommand(trimmed);
    }
    return inspectSelfKillCommand(trimmed);
  }

  async isInsideWorkspace(requestedPath: string): Promise<boolean> {
    const root = path.resolve(this.deps.getWorkspaceDir());
    const target = normalizeLocalPath(root, requestedPath);
    const api = process.platform === "win32" ? path.win32 : path.posix;
    const fold = process.platform === "linux" ? (v: string) => v : (v: string) => v.toLowerCase();
    const check = (base: string, cand: string): boolean => {
      const rel = api.relative(fold(api.resolve(base)), fold(api.resolve(cand)));
      return rel === "" || (!rel.startsWith(`..${api.sep}`) && rel !== ".." && !api.isAbsolute(rel));
    };
    if (!check(root, target)) return false;
    const realRoot = await realpathNearest(root).catch(() => root);
    const realTarget = await realpathNearest(target).catch(() => target);
    return check(realRoot, realTarget);
  }

  async resolveReadTarget(requestedPath: string): Promise<string> {
    const root = this.deps.getWorkspaceDir();
    if (this.getSandboxMode() === "sandboxed") {
      return resolveLocalReadPath({ root, dataDir: this.deps.dataDir, path: requestedPath });
    }
    return normalizeLocalPath(root, requestedPath);
  }

  async resolveWriteTarget(requestedPath: string): Promise<string> {
    const root = this.deps.getWorkspaceDir();
    if (this.getSandboxMode() === "sandboxed") {
      return resolveLocalWritePath({ root, path: requestedPath });
    }
    return normalizeLocalPath(root, requestedPath);
  }

  async setPermission(next: LocalToolPermission): Promise<LocalToolPermission> {
    this.permission = next;
    await this.deps.setPermission(next);
    if (next === "never") {
      this.revokeSessionGrant();
      await this.retireAllPending("本机访问权限已切换为禁止，待审批请求已自动失效");
    }
    return next;
  }

  hasSessionGrant(sessionId: string): boolean {
    const expiresAt = this.sessionGrants.get(sessionId);
    if (expiresAt === undefined) return false;
    if (Date.now() >= expiresAt) {
      this.sessionGrants.delete(sessionId);
      return false;
    }
    return true;
  }

  grantSession(sessionId: string, ttlMs = LOCAL_APPROVAL_TTL_MS): void {
    if (!sessionId) return;
    this.sessionGrants.set(sessionId, Date.now() + ttlMs);
    for (const [id, rec] of this.pendingByApproval) {
      if (rec.sessionId === sessionId) this.pendingByApproval.delete(id);
    }
  }

  revokeSessionGrant(sessionId?: string): void {
    if (sessionId === undefined) {
      this.sessionGrants.clear();
      return;
    }
    this.sessionGrants.delete(sessionId);
    for (const [id, rec] of this.pendingByApproval) {
      if (rec.sessionId === sessionId) this.pendingByApproval.delete(id);
    }
  }

  hasPendingForSession(sessionId: string): boolean {
    for (const rec of this.pendingByApproval.values()) {
      if (rec.sessionId === sessionId) return true;
    }
    return false;
  }

  currentEpoch(sessionId: string): number {
    return this.epochs.get(sessionId) ?? 0;
  }

  /** Called whenever the user sends a new message in a Bot session: retires stale unanswered local cards. */
  async advanceDirectionEpoch(sessionId: string): Promise<number> {
    const next = (this.epochs.get(sessionId) ?? 0) + 1;
    this.epochs.set(sessionId, next);
    await this.retirePendingForSession(sessionId, "用户已发送新指令，上一轮未确认的本机操作审批已自动作废");
    return next;
  }

  async retirePendingForSession(sessionId: string, reason: string): Promise<void> {
    const toRetire: string[] = [];
    for (const [id, rec] of this.pendingByApproval) {
      if (rec.sessionId === sessionId) {
        toRetire.push(id);
        this.pendingByApproval.delete(id);
      }
    }
    if (toRetire.length > 0 && this.deps.approvalBridge) {
      await this.deps.approvalBridge.retireApprovals(toRetire, reason);
    }
  }

  async retireAllPending(reason: string): Promise<void> {
    const toRetire = [...this.pendingByApproval.keys()];
    this.pendingByApproval.clear();
    if (toRetire.length > 0 && this.deps.approvalBridge) {
      await this.deps.approvalBridge.retireApprovals(toRetire, reason);
    }
  }

  /**
   * Checks local access policy (`never` / `ask` / `always`).
   * Under `ask`, queues a 30-min TTL approval card bound to the current turn's `directionEpoch`.
   */
  async evaluateAccessGate(params: {
    sessionId: string;
    title: string;
    commandSignature: string;
    summary: string;
    rawCommand?: string;
  }): Promise<{ allowed: true } | { allowed: false; reason: string; approvalId?: string }> {
    const perm = this.getPermission();
    if (perm === "never") {
      return {
        allowed: false,
        reason: "Local computer access is disabled (permission is set to 'never'). Ask the user to enable local access in Bot Settings → 电脑 if needed.",
      };
    }
    if (perm === "always") {
      return { allowed: true };
    }
    if (this.hasSessionGrant(params.sessionId)) {
      this.grantSession(params.sessionId);
      return { allowed: true };
    }
    if (!this.deps.approvalBridge) {
      return {
        allowed: false,
        reason: "Local computer access requires user approval, but no approval channel is attached.",
      };
    }
    const approval = await this.deps.approvalBridge.enqueueApproval(
      {
        kind: "shell",
        title: params.title,
        commandSignature: params.commandSignature,
        summary: params.summary,
        sessionId: params.sessionId,
      },
      params.rawCommand,
      LOCAL_APPROVAL_TTL_MS,
    );
    this.pendingByApproval.set(approval.id, {
      approvalId: approval.id,
      sessionId: params.sessionId,
      epoch: this.currentEpoch(params.sessionId),
    });
    return {
      allowed: false,
      approvalId: approval.id,
      reason: `Local computer action queued for user confirmation in the right-side 批准 tab (approval id: ${approval.id}).`,
    };
  }

  async exec(
    command: string,
    opts: { cwd?: string; timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<BoxExecResult> {
    const violation = this.inspectCommand(command);
    if (violation !== undefined) {
      return { stdout: "", stderr: violation, exitCode: 126 };
    }
    const sandboxed = this.getSandboxMode() === "sandboxed";
    const root = this.deps.getWorkspaceDir();
    mkdirSync(root, { recursive: true });
    const cwd = opts.cwd ? await this.resolveReadTarget(opts.cwd) : root;
    const timeoutMs = Math.min(300_000, Math.max(1_000, opts.timeoutMs ?? 60_000));
    const baseEnv: NodeJS.ProcessEnv = { ...process.env, PYTHONUTF8: "1" };
    const childEnv = sandboxed ? buildSandboxedEnv(baseEnv, cwd) : baseEnv;

    return new Promise<BoxExecResult>((resolveExec) => {
      const isWin = process.platform === "win32";
      const executable = isWin ? "powershell.exe" : "/bin/sh";
      const args = isWin
        ? ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", `${POWERSHELL_UTF8_PRELUDE}${command}`]
        : ["-lc", command];
      const child = spawn(executable, args, {
        cwd,
        windowsHide: true,
        env: childEnv,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      let settled = false;
      const jobBinding =
        sandboxed && typeof child.pid === "number"
          ? bindAsyncJobObjectDisposer(attachWindowsJobObject(child.pid), { isDisposed: () => settled })
          : undefined;

      const finish = (res: BoxExecResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        opts.signal?.removeEventListener("abort", onAbort);
        jobBinding?.dispose({ stopped: true });
        resolveExec(res);
      };
      const onAbort = () => {
        try { child.kill(); } catch { /* ignore */ }
        finish({ stdout, stderr: stderr || "Command cancelled", exitCode: 130 });
      };
      const timer = setTimeout(() => {
        try { child.kill(); } catch { /* ignore */ }
        finish({ stdout, stderr: stderr || `Command timed out after ${timeoutMs}ms`, exitCode: 124 });
      }, timeoutMs);

      opts.signal?.addEventListener("abort", onAbort, { once: true });
      child.stdout.on("data", (d: Buffer) => { stdout += d.toString("utf8"); });
      child.stderr.on("data", (d: Buffer) => { stderr += d.toString("utf8"); });
      child.once("error", (err) => finish({ stdout, stderr: err.message, exitCode: 1 }));
      child.once("close", (code) => finish({ stdout, stderr, exitCode: code ?? 1 }));
    });
  }

  async readFile(
    requestedPath: string,
    opts: { offset?: number; limit?: number; signal?: AbortSignal } = {},
  ): Promise<BoxReadFileResult> {
    const target = await this.resolveReadTarget(requestedPath);
    const st = await stat(target);
    if (!st.isFile()) throw new Error(`Not a regular file: ${requestedPath}`);
    const offset = Math.max(0, opts.offset ?? 0);
    const limit = Math.min(2 * 1024 * 1024, Math.max(1, opts.limit ?? 512 * 1024));
    const fh = await open(target, "r");
    try {
      const buf = Buffer.alloc(Math.min(limit, Math.max(0, st.size - offset)));
      const { bytesRead } = await fh.read(buf, 0, buf.length, offset);
      return {
        content: buf.subarray(0, bytesRead).toString("utf8"),
        size: st.size,
        truncated: offset + bytesRead < st.size,
      };
    } finally {
      await fh.close();
    }
  }

  async writeFile(requestedPath: string, content: string): Promise<void> {
    const target = await this.resolveWriteTarget(requestedPath);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content, "utf8");
  }

  async listDir(requestedPath: string): Promise<BoxDirEntry[]> {
    const target = await this.resolveReadTarget(requestedPath || ".");
    const entries = await readdir(target, { withFileTypes: true });
    const out: BoxDirEntry[] = [];
    for (const entry of entries.slice(0, 500)) {
      let size = 0;
      if (entry.isFile()) {
        try {
          size = (await stat(join(target, entry.name))).size;
        } catch {
          size = 0;
        }
      }
      out.push({ name: entry.name, kind: entry.isDirectory() ? "dir" : "file", size });
    }
    return out;
  }

  async findFiles(requestedPath: string, pattern: string): Promise<string[]> {
    const rootDir = await this.resolveReadTarget(requestedPath || ".");
    return findLocalFiles({
      rootDir,
      workspaceRoot: this.deps.getWorkspaceDir(),
      dataDir: this.deps.dataDir,
      pattern,
      sandboxed: this.getSandboxMode() === "sandboxed",
    });
  }

  async grepFiles(requestedPath: string, pattern: string): Promise<string[]> {
    const targetPath = await this.resolveReadTarget(requestedPath || ".");
    return grepLocalFiles({
      targetPath,
      workspaceRoot: this.deps.getWorkspaceDir(),
      dataDir: this.deps.dataDir,
      pattern,
      sandboxed: this.getSandboxMode() === "sandboxed",
    });
  }

  async *openDownloadStream(
    requestedPath: string,
    opts: { maxBytes?: number; signal?: AbortSignal } = {},
  ): AsyncIterable<Uint8Array> {
    const target = await this.resolveReadTarget(requestedPath);
    yield* openLocalVerifiedReadStream(target, {
      maxBytes: opts.maxBytes,
      signal: opts.signal,
    });
  }

  async uploadFileStream(
    requestedPath: string,
    chunks: AsyncIterable<Uint8Array>,
    opts: { expectedBytes?: number; signal?: AbortSignal } = {},
  ): Promise<{ bytes: number; sha256: string }> {
    const target = await this.resolveWriteTarget(requestedPath);
    return writeStreamAtomicVerified(target, chunks, {
      expectedBytes: opts.expectedBytes,
      signal: opts.signal,
    });
  }
}
