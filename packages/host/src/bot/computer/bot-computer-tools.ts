/**
 * Tool execution helpers for `VirtualComputerManager`
 * (`packages/host/src/bot/computer/bot-computer-tools.ts`).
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
import { DEFAULT_BOX_CONTAINER_NAME, DEFAULT_BOX_IMAGE } from "./docker-box-manager.ts";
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
      source: rec.enabled ? "execution-node" : "local-docker",
      state: "stopped",
      dockerAvailable: false,
      containerName: rec.enabled ? rec.name : DEFAULT_BOX_CONTAINER_NAME,
      image: rec.enabled ? "remote-execution-node" : DEFAULT_BOX_IMAGE,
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
  st.virtualServer.mode = snap.executionNode.enabled ? "remote" : "local";
  st.virtualServer.lifecycle = snap.box.state === "running" ? "running" : "sleeping";
  st.virtualServer.uptimeLabel = snap.box.state === "running" ? "运行中" : "待命";
  st.virtualServer.takeoverRequired = snap.handoff.status !== "idle";
  st.virtualServer.local.engine = snap.box.state === "running" ? "docker-box" : "host-fallback";
  st.virtualServer.local.engineState = snap.box.state === "running" ? "running" : "stopped";
  st.virtualServer.local.isolationSummary = snap.executionNode.enabled
    ? `远程执行节点 · ${snap.executionNode.name}`
    : snap.box.state === "running"
      ? `本地 Docker 桌面 (${snap.box.containerName})`
      : "本地工作区 · Docker 桌面未启动";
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
    const gate = await localExec.evaluateAccessGate({
      sessionId: env.sessionId,
      title: `在本机执行命令：${command.slice(0, 48)}`,
      commandSignature: `local_exec://${command.slice(0, 80)}`,
      summary: "分身请求在你的本机电脑执行命令行操作。",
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

export async function executeBotWorkspaceTool(params: {
  call: ToolCall;
  env: ToolEnv;
  activeBox: RemoteBox | null;
  localExec: LocalExecController;
}): Promise<ToolOutput | undefined> {
  const { call, env, activeBox, localExec } = params;
  const isWorkspaceTool =
    call.name === "bash" ||
    call.name === "powershell" ||
    call.name === "read" ||
    call.name === "write" ||
    call.name === "edit" ||
    call.name === "ls";
  if (!isWorkspaceTool) return undefined;

  if (activeBox) {
    if (call.name === "bash" || call.name === "powershell") {
      const out = await activeBox.exec(String(call.args.command ?? ""), {
        cwd: typeof call.args.cwd === "string" ? call.args.cwd : "/workspace",
        signal: env.signal,
      });
      return textOutput(
        [out.stdout, out.stderr].filter(Boolean).join("\n") || `(exit ${out.exitCode})`,
        out.exitCode !== 0,
      );
    }
    if (call.name === "read") {
      const res = await activeBox.readFile(String(call.args.path ?? ""), { signal: env.signal });
      return textOutput(res.content);
    }
    if (call.name === "write") {
      await activeBox.writeFile(String(call.args.path ?? ""), String(call.args.content ?? ""), { signal: env.signal });
      return textOutput(`Wrote ${String(call.args.path ?? "")} in box.`);
    }
    if (call.name === "ls") {
      const entries = await activeBox.listDir(String(call.args.path ?? "/workspace"), { signal: env.signal });
      return textOutput(entries.map((e) => `${e.kind === "dir" ? "[dir]" : "[file]"} ${e.name}`).join("\n") || "(empty)");
    }
    return undefined;
  }

  // Fallback when `box` is not running: enforce asymmetric local path guard on local workspace tools.
  if (call.name === "read") {
    const res = await localExec.readFile(String(call.args.path ?? ""), { signal: env.signal });
    return textOutput(res.content);
  }
  if (call.name === "write") {
    await localExec.writeFile(String(call.args.path ?? ""), String(call.args.content ?? ""));
    return textOutput(`Wrote ${String(call.args.path ?? "")}`);
  }
  if (call.name === "edit") {
    const target = String(call.args.path ?? "");
    const existing = await localExec.readFile(target, { signal: env.signal });
    let updated = existing.content;
    const edits = Array.isArray(call.args.edits)
      ? (call.args.edits as Array<{ oldText?: string; newText?: string }>)
      : typeof call.args.oldText === "string"
        ? [{ oldText: call.args.oldText, newText: String(call.args.newText ?? "") }]
        : [];
    for (const item of edits) {
      if (typeof item.oldText !== "string" || !updated.includes(item.oldText)) {
        return textOutput(`Could not find expected text in ${target}`, true);
      }
      updated = updated.replace(item.oldText, item.newText ?? "");
    }
    await localExec.writeFile(target, updated);
    return textOutput(`Edited ${target}`);
  }
  if (call.name === "ls") {
    const entries = await localExec.listDir(String(call.args.path ?? "."));
    return textOutput(entries.map((e) => `${e.kind === "dir" ? "[dir]" : "[file]"} ${e.name}`).join("\n") || "(empty)");
  }
  if (call.name === "bash" || call.name === "powershell") {
    const command = String(call.args.command ?? "").trim();
    const gate = await localExec.evaluateAccessGate({
      sessionId: env.sessionId,
      title: `执行本机命令：${command.slice(0, 48)}`,
      commandSignature: `local_exec://${command.slice(0, 80)}`,
      summary: "虚拟电脑未启动，分身请求直接在你的本机执行命令。",
      rawCommand: command,
    });
    if (!gate.allowed) return textOutput(gate.reason, true);
    const out = await localExec.exec(command, { signal: env.signal });
    return textOutput([out.stdout, out.stderr].filter(Boolean).join("\n") || `(exit ${out.exitCode})`, out.exitCode !== 0);
  }
  return undefined;
}
