/**
 * Opt-in connector process v1. No module from the package is imported into the Host.
 * This bounds the lifetime of a faulty adapter, not its OS permissions.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Context } from "@deepseek-ai/cordis";
import { isRecord, type PluginConnectorManifest } from "@qianji/protocol";
import { attachWindowsJobObject, bindAsyncJobObjectDisposer } from "@qianji/tool-bash";
import { textOutput } from "@qianji/tools";

interface Action {
  name: string;
  description: string;
  parameters: { type: "object"; [key: string]: unknown };
  readOnly: boolean;
}
export interface ConnectorProcess {
  version: 1;
  timeoutMs: number;
  patrol: boolean;
  tools: Action[];
}

export function parseConnectorProcess(input: unknown, host: string | undefined,
  cards: PluginConnectorManifest[] | undefined, hasClient: boolean): ConnectorProcess | undefined {
  if (input === undefined) return;
  if (!isRecord(input) || input.version !== 1) throw new Error("不支持的连接器进程协议，需要 version 1");
  if (!host?.endsWith(".mjs") || hasClient || cards?.length !== 1 || (cards[0].authMode ?? "plugin") !== "plugin") {
    throw new Error("进程连接器需要单个插件连接器、独立的 .mjs 入口和通用设置界面");
  }
  const timeoutMs = input.timeoutMs ?? 10_000;
  if (typeof timeoutMs !== "number" || !Number.isInteger(timeoutMs) || timeoutMs < 250 || timeoutMs > 60_000) {
    throw new Error("连接器执行时间限制应为 250 到 60000 毫秒");
  }
  const tools = input.tools ?? [];
  if (!Array.isArray(tools) || tools.length > 32 || (input.patrol !== undefined && typeof input.patrol !== "boolean")) {
    throw new Error("无效的进程连接器配置");
  }
  const names = new Set<string>();
  const actions = tools.map((t): Action => {
    if (!isRecord(t) || typeof t.name !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(t.name) || names.has(t.name) ||
        typeof t.description !== "string" || !t.description.trim() || !isRecord(t.parameters) ||
        t.parameters.type !== "object" || typeof t.readOnly !== "boolean") throw new Error("无效或重复的连接器工具");
    names.add(t.name);
    return { name: t.name, description: t.description, readOnly: t.readOnly, parameters: { ...t.parameters, type: "object" } };
  });
  return { version: 1, timeoutMs, patrol: input.patrol === true, tools: actions };
}

const runner = `
(async () => {
  const chunks = [];
  for await (const part of process.stdin) chunks.push(part);
  const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const mod = await import(process.env.QIANJI_CONNECTOR_ENTRY);
  const value = await mod.default(input);
  process.stdout.write(JSON.stringify({ version: 1, value }));
})().catch(() => { process.exitCode = 1; });
`;
const CAP = 256 * 1024;
const MAX_RUNNING = 8;
const KILL_GRACE_MS = 500;
let running = 0;
const digest = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

function terminateWorker(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const direct = () => {
    try { child.kill("SIGKILL"); } catch { /* Already exited. */ }
  };
  if (process.platform !== "win32") {
    try { process.kill(-child.pid, "SIGKILL"); } catch { direct(); }
    return;
  }
  // Node does not expose the Windows Job API. Only target the running worker's own tree.
  try {
    const command = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
    const killer = spawn(command, ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    killer.on("error", direct);
    killer.once("exit", code => { if (code !== 0) direct(); });
    killer.unref();
  } catch { direct(); }
}

function invoke(file: string, input: unknown, signal: AbortSignal, timeoutMs: number): Promise<unknown> {
  signal.throwIfAborted();
  const payload = JSON.stringify(input);
  if (Buffer.byteLength(payload) > CAP) throw new Error("连接器请求超过 256 KiB");
  if (running >= MAX_RUNNING) throw new Error("当前连接器进程繁忙，请稍后重试");
  // BUN_BE_BUN is also used by the installer to run the embedded Bun executable.
  const env: NodeJS.ProcessEnv = { QIANJI_CONNECTOR_ENTRY: pathToFileURL(file).href, BUN_BE_BUN: "1" };
  for (const key of ["SystemRoot", "TEMP", "TMP", "TMPDIR", "LANG", "TZ"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const child = spawn(process.execPath, ["-e", runner], {
    cwd: dirname(file), env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
    detached: process.platform !== "win32",
  });
  running++;
  return new Promise((resolve, reject) => {
    let ownsTree = false;
    const job = process.platform === "win32" && child.pid
      ? bindAsyncJobObjectDisposer(attachWindowsJobObject(child.pid).then(dispose => {
        ownsTree = !!dispose;
        return dispose;
      }))
      : undefined;
    const chunks: Buffer[] = [];
    let length = 0;
    let failure: Error | undefined;
    let settled = false;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const stop = (message: string) => {
      if (settled || failure) return;
      failure = new Error(message);
      // A descendant may inherit stdout and indefinitely delay "close" after worker exit.
      clearTimeout(grace);
      grace = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* Best effort on runtimes without jobs. */ }
        child.unref();
        finish(null);
      }, KILL_GRACE_MS);
      job?.dispose({ stopped: true });
      if (!ownsTree) terminateWorker(child);
      child.stdin.destroy();
      child.stdout.destroy();
    };
    const abort = () => stop("连接器请求已取消");
    const timer = setTimeout(() => stop("连接器执行超时，进程已停止"), timeoutMs);
    signal.addEventListener("abort", abort, { once: true });
    child.stdin.on("error", () => stop("无法交付连接器请求"));
    child.stdout.on("error", () => stop("无法读取连接器结果"));
    child.on("error", () => stop("连接器进程启动失败"));
    child.stdout.on("data", (part: Buffer) => {
      length += part.length;
      if (length > CAP) stop("连接器结果超过 256 KiB");
      else chunks.push(part);
    });
    function finish(code: number | null) {
      if (settled) return;
      settled = true;
      running--;
      clearTimeout(timer);
      clearTimeout(grace);
      job?.dispose();
      signal.removeEventListener("abort", abort);
      if (failure || code !== 0) return reject(failure ?? new Error("连接器进程异常退出"));
      try {
        const response: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (isRecord(response) && response.version === 1 && "value" in response) return resolve(response.value);
      } catch { /* Do not include potentially sensitive output in errors. */ }
      reject(new Error("连接器响应格式无效"));
    }
    child.once("close", finish);
    child.once("exit", () => {
      job?.dispose();
      if (process.platform !== "win32" && child.pid) {
        try { process.kill(-child.pid, "SIGKILL"); } catch { /* Process group has exited. */ }
      }
      if (!settled && !failure) grace = setTimeout(() => {
        grace = undefined;
        stop("连接器进程退出后未关闭输出");
      }, 250);
    });
    // Do not let the worker import plugin code before the Windows job is attached.
    void Promise.resolve(job?.settled).then(() => {
      if (signal.aborted) abort();
      else if (!settled && !failure) child.stdin.end(payload);
    }).catch(() => stop("无法交付连接器请求"));
  });
}

export function connectorProcessPlugin(id: string, host: string, spec: ConnectorProcess, card: PluginConnectorManifest) {
  const fingerprint = digest(host);
  return {
    name: id, inject: ["tools", "connectors"],
    apply(ctx: Context, config: Record<string, unknown> = {}) {
      let active = 0;
      let failures = 0;
      let resumeAt = 0;
      let owner: AbortSignal;
      const delivered = new Set<string>();
      async function run(method: string, params = {}, signal?: AbortSignal) {
        if (active >= 2) throw new Error("此连接器已有两项任务在运行");
        if (resumeAt > Date.now()) throw new Error("连接器连续失败，已暂停 30 秒，重新启用可立即恢复");
        const lifetime = signal ? AbortSignal.any([owner, signal]) : owner;
        lifetime.throwIfAborted();
        if (digest(host) !== fingerprint) throw new Error("连接器文件已变更，请重新加载");
        active++;
        try {
          const result = await invoke(host, { version: 1, method, config, params }, lifetime, spec.timeoutMs);
          lifetime.throwIfAborted();
          failures = 0;
          return result;
        } catch (error) {
          if (!lifetime.aborted && ++failures >= 3) resumeAt = Date.now() + 30_000;
          throw error;
        } finally { active--; }
      }
      /**
       * Status checks come from every read of the connector directory and may outlast their
       * callers on a slow machine. They share one run, so they never fill both slots and turn
       * away the user's connect or a tool call.
       */
      let statusRun: Promise<unknown> | undefined;
      function sharedStatus(signal?: AbortSignal): Promise<unknown> {
        const pending = statusRun ??= run("status").finally(() => { statusRun = undefined; });
        if (!signal) return pending;
        signal.throwIfAborted();
        return new Promise((resolve, reject) => {
          const abort = () => reject(signal.reason);
          signal.addEventListener("abort", abort, { once: true });
          pending.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
        });
      }
      async function status(method: string, signal?: AbortSignal) {
        const value = method === "status" ? await sharedStatus(signal) : await run(method, {}, signal);
        if (!isRecord(value) || typeof value.connected !== "boolean") throw new Error("连接器返回的状态无效");
        return { connected: value.connected,
          accountLabel: typeof value.accountLabel === "string" ? value.accountLabel.slice(0, 200) : undefined,
          message: typeof value.message === "string" ? value.message.slice(0, 300) : undefined };
      }
      ctx.connectors.register({
        ...card, pluginId: id,
        mount(signal) { owner = signal; },
        connect: () => status("connect"),
        status: (signal?: AbortSignal) => status("status", signal),
        async disconnect() { await run("disconnect"); },
        patrol: spec.patrol ? async signal => {
          const value = await run("patrol", {}, signal);
          if (!Array.isArray(value)) throw new Error("巡检结果必须是列表");
          const items = value.slice(0, 20).map(item => {
            if (!isRecord(item) || typeof item.title !== "string" || typeof item.summary !== "string") {
              throw new Error("巡检条目缺少标题或摘要");
            }
            return { title: item.title.slice(0, 200), summary: item.summary.slice(0, 3000) };
          });
          signal?.throwIfAborted();
          owner.throwIfAborted();
          return items.filter(item => {
            const key = createHash("sha256").update(JSON.stringify(item)).digest("base64url");
            if (delivered.has(key)) return false;
            delivered.add(key);
            if (delivered.size > 4096) delivered.delete(delivered.values().next().value ?? "");
            return true;
          });
        } : undefined,
      });
      for (const action of spec.tools) ctx.tools.register({
        ...action, pluginId: id, connectorId: card.id,
        async execute(args, env) {
          const value = await run("tool", { name: action.name, args }, env.signal);
          if (typeof value !== "string") throw new Error("工具必须返回文本");
          return textOutput(value);
        },
      });
    },
  };
}
