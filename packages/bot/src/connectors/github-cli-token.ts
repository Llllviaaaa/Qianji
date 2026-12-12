/** Reuses a GitHub login already on this machine: the `gh` CLI, or git's credential helper. */
import { spawn } from "node:child_process";
import { fetchGitHubViewerLogin } from "./cloud-connectors.ts";

interface ExecResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function execCommand(
  command: string,
  args: string[],
  options?: { env?: NodeJS.ProcessEnv; timeoutMs?: number; signal?: AbortSignal; stdin?: string },
): Promise<ExecResult> {
  return new Promise((resolve) => {
    const shell = process.platform === "win32" && (/\.(cmd|bat|ps1)$/i.test(command) || !/[\\/]/.test(command));
    const child = spawn(command, args, {
      env: options?.env ?? process.env,
      shell,
      windowsHide: true,
      stdio: [options?.stdin !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
    });
    if (options?.stdin !== undefined && child.stdin) {
      // The exit code reports a command that ended early; the broken pipe must not go uncaught.
      child.stdin.on("error", () => undefined);
      child.stdin.end(options.stdin);
    }
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options?.signal?.removeEventListener("abort", onAbort);
      resolve({ code, stdout, stderr });
    };
    const onAbort = () => {
      child.kill();
      finish(null);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(null);
    }, options?.timeoutMs ?? 8_000);
    timer.unref?.();
    options?.signal?.addEventListener("abort", onAbort, { once: true });

    child.stdout?.on("data", (c: Buffer) => {
      stdout += c.toString("utf8");
    });
    child.stderr?.on("data", (c: Buffer) => {
      stderr += c.toString("utf8");
    });
    child.once("error", (err) => {
      stderr += err.message;
      finish(null);
    });
    child.once("close", (code) => finish(code));
  });
}

export async function detectGitHubCliToken(apiBase?: string, signal?: AbortSignal): Promise<{ token: string; login: string } | null> {
  signal?.throwIfAborted();
  const res = await execCommand("gh", ["auth", "token"], { timeoutMs: 4_000, signal });
  const token = res.stdout.trim();
  if (res.code !== 0 || !token) return null;
  const login = await fetchGitHubViewerLogin(apiBase, token, signal).catch(() => undefined);
  if (!login) return null;
  return { token, login };
}

export async function detectGitCredentialToken(apiBase?: string, signal?: AbortSignal): Promise<{ token: string; login: string } | null> {
  signal?.throwIfAborted();
  const res = await execCommand("git", ["credential", "fill"], {
    stdin: "protocol=https\nhost=github.com\n\n",
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GCM_INTERACTIVE: "never",
    },
    timeoutMs: 3_500, signal,
  });
  if (res.code !== 0 || !res.stdout) return null;
  let password = "";
  for (const line of res.stdout.split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    if (key === "password") {
      password = line.slice(idx + 1).trim();
      break;
    }
  }
  if (!password) return null;
  const login = await fetchGitHubViewerLogin(apiBase, password, signal).catch(() => undefined);
  if (!login) return null;
  return { token: password, login };
}
