/**
 * Tool execution helpers for `VirtualComputerManager`.
 *
 * Keeps `manager.ts` focused on lifecycle/config/handoff coordination while
 * cleanly routing `box` vs. `LocalExecController` tool calls.
 */
import { randomUUID } from "node:crypto";
import type {
  BotBoxHandoffActionParams,
  BotBoxHandoffState,
  BotComputerSnapshot,
  BotDesktopNotificationPayload,
} from "@qianji/protocol";
import { textOutput, type ToolCall, type ToolEnv, type ToolOutput } from "@qianji/tools";
import type { PersistedBotState } from "../defaults.ts";
import type { LocalExecController } from "./local-exec.ts";
import type { PersistedExecutionNodeRecord } from "./manager.ts";
import type { RemoteBox } from "./remote-box.ts";

export function buildColdComputerSnapshot(params: {
  rec: PersistedExecutionNodeRecord;
  localExec: LocalExecController;
  handoff: PersistedBotState["boxHandoff"];
  pendingReload: boolean;
  activeName: string | null;
  latestScreenshotBase64?: string;
}): BotComputerSnapshot {
  const { rec, localExec, handoff, pendingReload, activeName, latestScreenshotBase64 } = params;
  return {
    box: {
      source: rec.enabled ? "execution-node" : "none",
      state: "stopped",
      containerName: rec.enabled ? rec.name : "",
      image: rec.enabled ? "remote-execution-node" : "",
      desktopReady: false,
      services: { exec: false, windows: false, desktop: false },
      vncUrl: null,
    },
    executionNode: {
      enabled: rec.enabled,
      name: rec.name,
      url: rec.url,
      privateNetwork: rec.privateNetwork,
      hasToken: false,
      revision: rec.revision,
      applied: !pendingReload,
      ...(pendingReload ? { pendingReload: true } : {}),
      activeName,
    },
    localComputer: localExec.getInfo(),
    handoff: handoff ?? { status: "idle" },
    ...(latestScreenshotBase64 ? { latestScreenshotBase64 } : {}),
  };
}

export function syncVirtualServerFromSnapshot(st: PersistedBotState, snap: BotComputerSnapshot): void {
  if (snap.executionNode.enabled) {
    st.virtualServer.mode = "remote";
  }
  const isRemote = st.virtualServer.mode === "remote" || snap.executionNode.enabled;
  const unsandboxed = snap.localComputer.sandboxMode === "unsandboxed";
  st.virtualServer.lifecycle = isRemote
    ? (snap.box.state === "running" ? "running" : "offline")
    : "running";
  st.virtualServer.uptimeLabel = isRemote
    ? (snap.box.state === "running" ? "运行中" : "未连接")
    : "运行中";
  st.virtualServer.takeoverRequired = isRemote && snap.handoff.status !== "idle";
  st.virtualServer.local.engine = unsandboxed ? "host-unsandboxed" : "host-sandboxed";
  st.virtualServer.local.engineState = "running";
  st.virtualServer.local.isolationSummary = isRemote
    ? `远程执行节点 · ${snap.executionNode.name}`
    : unsandboxed
      ? "本地电脑 · 无沙箱模式"
      : "本地电脑 · 沙箱模式";
  st.virtualServer.remote.initialized = snap.executionNode.enabled && snap.box.state === "running";
  st.virtualServer.remote.hasStoredSecret = snap.executionNode.hasToken;
  st.virtualServer.remote.alias = snap.executionNode.name;
  st.virtualServer.remote.host = snap.executionNode.url;
  st.virtualServer.computerStudio = snap;
}

export function transitionBoxHandoff(
  prev: BotBoxHandoffState | undefined,
  params: BotBoxHandoffActionParams,
  now = Date.now(),
): { next: BotBoxHandoffState; desktopNotification?: BotDesktopNotificationPayload } {
  if (params.action === "request") {
    const instruction =
      (params.instruction ?? params.reason)?.trim() ||
      "请接管虚拟电脑完成登录、二次验证或安全确认，完成后点击「交还千机」";
    const next: BotBoxHandoffState = {
      status: "requested",
      requestId: `hof-${randomUUID().slice(0, 8)}`,
      instruction,
      ...(params.targetUrlOrApp ? { targetUrlOrApp: params.targetUrlOrApp } : {}),
      requestedAt: now,
      ...(params.sessionId ? { sessionId: params.sessionId } : {}),
    };
    return {
      next,
      desktopNotification: {
        id: next.requestId ?? `hof-${now}`,
        title: "千机请求你接管虚拟电脑",
        body: params.targetUrlOrApp ? `${instruction} (${params.targetUrlOrApp})` : instruction,
        urgency: "urgent",
        createdAt: now,
      },
    };
  }
  if (params.action === "start") {
    const base = prev ?? { status: "idle" as const };
    const inst = params.instruction ?? params.reason ?? base.instruction;
    const target = params.targetUrlOrApp ?? base.targetUrlOrApp;
    const sid = params.sessionId ?? base.sessionId;
    return {
      next: {
        status: "active",
        ...(base.requestId ? { requestId: base.requestId } : {}),
        ...(inst ? { instruction: inst } : {}),
        ...(target ? { targetUrlOrApp: target } : {}),
        requestedAt: base.requestedAt ?? now,
        ...(sid ? { sessionId: sid } : {}),
      },
    };
  }
  return { next: { status: "idle" } };
}

export async function executeLocalMachineAction(
  kind: "exec" | "read",
  args: Record<string, unknown>,
  env: ToolEnv,
  localExec: LocalExecController,
): Promise<ToolOutput> {
  if (kind === "exec") {
    const command = String(args.command ?? "").trim();
    if (!command) return textOutput("command is required", true);
    const violation = localExec.inspectCommand(command);
    if (violation !== undefined) return textOutput(violation, true);
    const gate = await localExec.evaluateAccessGate({
      sessionId: env.sessionId,
      title: `在本机执行命令：${command.slice(0, 48)}`,
      commandSignature: `local_exec://${command.slice(0, 80)}`,
      summary:
        localExec.getSandboxMode() === "unsandboxed"
          ? "分身请求在本机电脑（无沙箱模式）执行命令行操作。"
          : "分身请求在本机电脑（沙箱模式）执行命令行操作。",
      rawCommand: command,
    });
    if (!gate.allowed) return textOutput(gate.reason, true);
    const out = await localExec.exec(command, {
      cwd: typeof args.cwd === "string" ? args.cwd : undefined,
      signal: env.signal,
    });
    const combined = [out.stdout, out.stderr].filter(Boolean).join("\n").trim();
    return textOutput(combined || `(exit ${out.exitCode})`, out.exitCode !== 0);
  }

  const filePath = String(args.path ?? "").trim();
  if (!filePath) return textOutput("path is required", true);
  const gate = await localExec.evaluateAccessGate({
    sessionId: env.sessionId,
    title: `读取本机文件：${filePath}`,
    commandSignature: `local_read://${filePath}`,
    summary: "分身请求读取你的本机文件（受敏感凭据路径黑名单保护）。",
  });
  if (!gate.allowed) return textOutput(gate.reason, true);
  const read = await localExec.readFile(filePath, { signal: env.signal });
  return textOutput(read.content);
}

export const BOT_WORKSPACE_INTERCEPTED_TOOLS = new Set([
  "bash",
  "powershell",
  "bg_process",
  "read",
  "write",
  "edit",
  "ls",
  "find",
  "grep",
  "diagnostics",
]);

function quotePosix(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function applyTextEdits(
  original: string,
  args: Record<string, unknown>,
  target: string,
): { ok: true; updated: string } | { ok: false; message: string } {
  let updated = original;
  const edits = Array.isArray(args.edits)
    ? (args.edits as Array<{ oldText?: string; newText?: string }>)
    : typeof args.oldText === "string"
      ? [{ oldText: args.oldText, newText: String(args.newText ?? "") }]
      : [];
  for (const item of edits) {
    if (typeof item.oldText !== "string" || !updated.includes(item.oldText)) {
      return { ok: false, message: `Could not find expected text in ${target}` };
    }
    updated = updated.replace(item.oldText, item.newText ?? "");
  }
  return { ok: true, updated };
}

export async function executeBotWorkspaceTool(params: {
  call: ToolCall;
  env: ToolEnv;
  activeBox: RemoteBox | null;
  localExec: LocalExecController;
}): Promise<ToolOutput | undefined> {
  const { call, env, activeBox, localExec } = params;
  if (!BOT_WORKSPACE_INTERCEPTED_TOOLS.has(call.name)) return undefined;
  const shellOutput = (out: { stdout: string; stderr: string; exitCode: number | null }): ToolOutput => ({
    ...textOutput([out.stdout, out.stderr].filter(Boolean).join("\n") || `(exit ${out.exitCode})`, out.exitCode !== 0),
    ...(call.id.startsWith("bot-diag:") ? { details: out } : {}),
  });

  if (activeBox) {
    if (call.name === "bash" || call.name === "powershell") {
      const out = await activeBox.exec(String(call.args.command ?? ""), {
        cwd: typeof call.args.cwd === "string" ? call.args.cwd : "/workspace",
        signal: env.signal,
      });
      return shellOutput(out);
    }
    if (call.name === "read") {
      const res = await activeBox.readFile(String(call.args.path ?? ""), { signal: env.signal });
      return textOutput(res.content);
    }
    if (call.name === "write") {
      await activeBox.writeFile(String(call.args.path ?? ""), String(call.args.content ?? ""), { signal: env.signal });
      return textOutput(`Wrote ${String(call.args.path ?? "")} in box.`);
    }
    if (call.name === "edit") {
      const target = String(call.args.path ?? "");
      const existing = await activeBox.readFile(target, { signal: env.signal });
      const applied = applyTextEdits(existing.content, call.args, target);
      if (!applied.ok) return textOutput(applied.message, true);
      await activeBox.writeFile(target, applied.updated, { signal: env.signal });
      return textOutput(`Edited ${target} in box.`);
    }
    if (call.name === "ls") {
      const entries = await activeBox.listDir(String(call.args.path ?? "/workspace"), { signal: env.signal });
      return textOutput(entries.map((e) => `${e.kind === "dir" ? "[dir]" : "[file]"} ${e.name}`).join("\n") || "(empty)");
    }
    if (call.name === "find") {
      const root = typeof call.args.path === "string" && call.args.path.trim() !== "" ? call.args.path.trim() : "/workspace";
      const pattern = typeof call.args.pattern === "string" && call.args.pattern.trim() !== "" ? call.args.pattern.trim() : "*";
      const out = await activeBox.exec(
        `find ${quotePosix(root)} -maxdepth 6 -name ${quotePosix(pattern)} 2>/dev/null | head -n 200`,
        { cwd: "/workspace", signal: env.signal },
      );
      return textOutput(out.stdout.trim() || "(no matches)", out.exitCode !== 0 && out.stdout.trim() === "");
    }
    if (call.name === "grep") {
      const pattern = String(call.args.pattern ?? call.args.query ?? "");
      if (pattern === "") return textOutput("pattern is required", true);
      const root = typeof call.args.path === "string" && call.args.path.trim() !== "" ? call.args.path.trim() : "/workspace";
      const out = await activeBox.exec(
        `grep -rnI -- ${quotePosix(pattern)} ${quotePosix(root)} 2>/dev/null | head -n 200`,
        { cwd: "/workspace", signal: env.signal },
      );
      return textOutput(out.stdout.trim() || "(no matches)", out.exitCode > 1);
    }
    return textOutput("This host-only tool is unavailable inside Bot's virtual computer; use `bash` inside `/workspace` instead.", true);
  }

  // Strict Remote-Desktop-Only mode when `允许操作本机电脑` is turned OFF (`never`).
  if (localExec.getPermission() === "never") {
    return textOutput(
      "已关闭「允许操作本机电脑」，当前仅允许在远程桌面内操作；但远程桌面尚未连接，请在「设置 → 电脑」中开启本机访问或配置远程桌面节点。",
      true,
    );
  }

  // Local computer execution governed by `localExec.getSandboxMode()` (`sandboxed` | `unsandboxed`).
  if (call.name === "read") {
    const res = await localExec.readFile(String(call.args.path ?? ""), { signal: env.signal });
    return textOutput(res.content);
  }
  if (call.name === "write") {
    const target = String(call.args.path ?? "");
    if (localExec.getSandboxMode() === "unsandboxed" && !(await localExec.isInsideWorkspace(target))) {
      const gate = await localExec.evaluateAccessGate({
        sessionId: env.sessionId,
        title: `写入工作区外本机文件：${target}`,
        commandSignature: `local_write://${target}`,
        summary: "无沙箱模式下，分身请求写入工作区目录外的本机文件。",
      });
      if (!gate.allowed) return textOutput(gate.reason, true);
    }
    await localExec.writeFile(target, String(call.args.content ?? ""));
    return textOutput(`Wrote ${target}`);
  }
  if (call.name === "edit") {
    const target = String(call.args.path ?? "");
    if (localExec.getSandboxMode() === "unsandboxed" && !(await localExec.isInsideWorkspace(target))) {
      const gate = await localExec.evaluateAccessGate({
        sessionId: env.sessionId,
        title: `修改工作区外本机文件：${target}`,
        commandSignature: `local_write://${target}`,
        summary: "无沙箱模式下，分身请求修改工作区目录外的本机文件。",
      });
      if (!gate.allowed) return textOutput(gate.reason, true);
    }
    const existing = await localExec.readFile(target, { signal: env.signal });
    const applied = applyTextEdits(existing.content, call.args, target);
    if (!applied.ok) return textOutput(applied.message, true);
    await localExec.writeFile(target, applied.updated);
    return textOutput(`Edited ${target}`);
  }
  if (call.name === "ls") {
    const entries = await localExec.listDir(String(call.args.path ?? "."));
    return textOutput(entries.map((e) => `${e.kind === "dir" ? "[dir]" : "[file]"} ${e.name}`).join("\n") || "(empty)");
  }
  if (call.name === "find") {
    const root = typeof call.args.path === "string" && call.args.path.trim() !== "" ? call.args.path.trim() : ".";
    const pattern = typeof call.args.pattern === "string" && call.args.pattern.trim() !== "" ? call.args.pattern.trim() : "*";
    const matches = await localExec.findFiles(root, pattern);
    return textOutput(matches.join("\n") || "(no matches)");
  }
  if (call.name === "grep") {
    const pattern = String(call.args.pattern ?? call.args.query ?? "");
    if (pattern === "") return textOutput("pattern is required", true);
    const root = typeof call.args.path === "string" && call.args.path.trim() !== "" ? call.args.path.trim() : ".";
    const matches = await localExec.grepFiles(root, pattern);
    return textOutput(matches.join("\n") || "(no matches)");
  }
  if (call.name === "bash" || call.name === "powershell") {
    const command = String(call.args.command ?? "").trim();
    const violation = localExec.inspectCommand(command);
    if (violation !== undefined) return textOutput(violation, true);
    const gate = await localExec.evaluateAccessGate({
      sessionId: env.sessionId,
      title: `执行本机命令：${command.slice(0, 48)}`,
      commandSignature: `local_exec://${command.slice(0, 80)}`,
      summary:
        localExec.getSandboxMode() === "unsandboxed"
          ? "分身请求在本机电脑（无沙箱模式）执行命令行操作。"
          : "分身请求在本机电脑（沙箱模式）执行命令行操作。",
      rawCommand: command,
    });
    if (!gate.allowed) return textOutput(gate.reason, true);
    const out = await localExec.exec(command, {
      cwd: typeof call.args.cwd === "string" ? call.args.cwd : undefined,
      signal: env.signal,
    });
    return shellOutput(out);
  }
  const gate = await localExec.evaluateAccessGate({
    sessionId: env.sessionId,
    title: `本机工具操作：${call.name}`,
    commandSignature: `local_tool://${call.name}`,
    summary: `分身请求在本机调用 ${call.name}。`,
  });
  if (!gate.allowed) return textOutput(gate.reason, true);
  return textOutput(`Tool "${call.name}" is unavailable in local Bot mode; use ls, find, grep, read, write, edit, or bash.`, true);
}
