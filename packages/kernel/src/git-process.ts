import { spawn } from "node:child_process";

export interface GitProcessResult {
  /** Exit code 0 and not aborted. */
  ok: boolean;
  /** Exit code; null when git never started or was killed. */
  code: number | null;
  stdout: Buffer;
  /** Trimmed. */
  stderr: string;
  /** Why git could not be started. */
  error?: Error;
}

/** Runs `git` to completion. Never rejects: callers decide what a failure means. */
export function spawnGit(
  cwd: string,
  args: readonly string[],
  options: { env?: NodeJS.ProcessEnv; input?: Buffer | string; signal?: AbortSignal } = {},
): Promise<GitProcessResult> {
  return new Promise((resolve) => {
    const child = spawn("git", args, {
      cwd,
      env: options.env ?? process.env,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let settled = false;
    const finish = (code: number | null, error?: Error) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener("abort", onAbort);
      resolve({
        ok: code === 0,
        code,
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr).toString("utf8").trim(),
        ...(error ? { error } : {}),
      });
    };
    const onAbort = () => {
      try {
        child.kill();
      } catch {
        // Already exited.
      }
      finish(null);
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.once("error", (error) => finish(null, error));
    child.once("close", (code) => finish(code));
    // git may exit before reading all of its input; the exit code reports that failure,
    // and without a listener the broken pipe would be an uncaught exception.
    child.stdin.on("error", () => undefined);
    child.stdin.end(options.input);
  });
}
