/**
 * Chrome DevTools Protocol WebSocket client, browser executable discovery,
 * target endpoint polling, and child-process wait helpers for `@qianji/browser`.
 */
import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export interface BrowserTarget {
  id?: string;
  type?: string;
  title?: string;
  url?: string;
  webSocketDebuggerUrl?: string;
}

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

export class CdpClient {
  private socket: WebSocket | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingCall>();
  private readonly waiters = new Map<string, Set<(params: unknown) => void>>();

  get connected(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  async connect(url: string): Promise<void> {
    const socket = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Timed out connecting to browser")), 10_000);
      socket.addEventListener("open", () => {
        clearTimeout(timeout);
        resolve();
      }, { once: true });
      socket.addEventListener("error", () => {
        clearTimeout(timeout);
        reject(new Error("Could not connect to browser debugging endpoint"));
      }, { once: true });
    });
    socket.addEventListener("message", (event) => this.handleMessage(String(event.data)));
    socket.addEventListener("close", () => this.rejectPending(new Error("Browser connection closed")));
    this.socket = socket;
  }

  async send<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs = 20_000): Promise<T> {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error("Browser is not connected");
    }
    const id = this.nextId++;
    const response = new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out running browser command ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timeout });
    });
    this.socket.send(JSON.stringify({ id, method, params }));
    return response;
  }

  waitFor(method: string, timeoutMs = 15_000): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.waiters.get(method)?.delete(complete);
        reject(new Error(`Timed out waiting for ${method}`));
      }, timeoutMs);
      const complete = (params: unknown) => {
        clearTimeout(timeout);
        this.waiters.get(method)?.delete(complete);
        resolve(params);
      };
      const listeners = this.waiters.get(method) ?? new Set();
      listeners.add(complete);
      this.waiters.set(method, listeners);
    });
  }

  close(): void {
    const socket = this.socket;
    this.socket = null;
    socket?.close();
    this.rejectPending(new Error("Browser connection closed"));
  }

  private handleMessage(raw: string): void {
    let message: { id?: number; method?: string; params?: unknown; result?: unknown; error?: { message?: string } };
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (typeof message.id === "number") {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timeout);
      if (message.error) pending.reject(new Error(message.error.message || "Browser command failed"));
      else pending.resolve(message.result);
      return;
    }
    if (message.method) {
      for (const listener of this.waiters.get(message.method) ?? []) listener(message.params);
    }
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(error);
    }
    this.pending.clear();
  }
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function findBrowserExecutable(override?: string): string {
  const configured = override?.trim();
  const candidates = [
    configured,
    process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, "Microsoft", "Edge", "Application", "msedge.exe"),
    process.env["PROGRAMFILES(X86)"] && join(process.env["PROGRAMFILES(X86)"], "Microsoft", "Edge", "Application", "msedge.exe"),
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe"),
    process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, "Google", "Chrome", "Application", "chrome.exe"),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/microsoft-edge",
  ].filter((candidate): candidate is string => Boolean(candidate));
  const executable = candidates.find((candidate) => existsSync(candidate));
  if (!executable) throw new Error("No supported Edge, Chrome, or Chromium installation was found");
  return executable;
}

export async function waitForDevToolsPort(directory: string, child: ChildProcess): Promise<number> {
  const activePort = join(directory, "DevToolsActivePort");
  let spawnError: Error | null = null;
  // Read through a function: TypeScript's control-flow analysis does not see the
  // assignment made inside the "error" callback, so a direct read narrows to null.
  const takeSpawnError = (): Error | null => spawnError;
  child.once("error", (error) => { spawnError = error; });
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const failure = takeSpawnError();
    if (failure) throw new Error(`Could not start browser: ${failure.message}`);
    try {
      const [port] = (await readFile(activePort, "utf8")).split(/\r?\n/);
      const parsed = Number(port);
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    } catch {
      // The browser creates this file after its debugging endpoint is ready.
    }
    if (child.exitCode !== null && child.exitCode !== 0) throw new Error(`Browser exited during startup (${child.exitCode})`);
    await delay(100);
  }
  throw new Error("Timed out starting browser debugging endpoint");
}

export async function waitForTargets(port: number, attempts = 50): Promise<BrowserTarget[]> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (response.ok) return await response.json() as BrowserTarget[];
    } catch {
      // Retry while the browser finishes starting.
    }
    await delay(100);
  }
  throw new Error("Could not enumerate browser pages");
}

export async function waitForTarget(port: number | null, targetId: string): Promise<BrowserTarget> {
  if (!port) throw new Error("Browser debugging endpoint is unavailable");
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const target = (await waitForTargets(port, 3)).find((candidate) => candidate.id === targetId && candidate.webSocketDebuggerUrl);
    if (target) return target;
    await delay(100);
  }
  throw new Error(`Browser tab is unavailable: ${targetId}`);
}

export function isRecoverableBrowserError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /browser (?:is not connected|connection closed)|debugging endpoint|websocket|target closed|econnrefused/i.test(message);
}

export function waitForChildExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const complete = () => {
      clearTimeout(timeout);
      resolve(true);
    };
    const timeout = setTimeout(() => {
      child.off("close", complete);
      resolve(child.exitCode !== null);
    }, timeoutMs);
    child.once("close", complete);
  });
}
