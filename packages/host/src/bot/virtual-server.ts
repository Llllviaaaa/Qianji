/**
 * Bot workspace storage metrics & compatibility virtual-server actions
 * (`packages/host/src/bot/virtual-server.ts`).
 *
 * Runtime orchestration lives in `VirtualComputerManager` (`./computer/manager.ts`).
 * This module maintains storage metrics, cache reset (`reset-snapshot`), and
 * backward-compatible `bot.server.*` patch/action handlers.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import type {
  BotRemoteAuthMethod,
  BotServerActionKind,
  BotServerActionResult,
  BotServerMode,
  BotVirtualServerStatus,
} from "@qianji/protocol";
import type { VirtualComputerManager } from "./computer/manager.ts";
import type { PersistedBotState } from "./defaults.ts";

export interface VirtualServerPatch {
  mode?: BotServerMode;
  cpuCores?: number;
  memoryLimitGb?: number;
  diskLimitGb?: number;
  autoSleepIdle?: boolean;
  storageDir?: string;
  remoteHost?: string;
  remotePort?: number;
  remoteUser?: string;
  remoteWorkDir?: string;
  remoteAuthMethod?: BotRemoteAuthMethod;
  remotePrivateKeyPath?: string;
  sharedFolderAdd?: { path: string; access: "read-only" | "isolated-copy" };
  sharedFolderRemove?: string;
}

export interface ServerRuntimeDeps {
  botDir: string;
  botStorageDir: string;
  customStorageDir?: string;
  botWorkspaceDir: string;
  computer: VirtualComputerManager;
}

const BOOT_TS = Date.now();

export function computeDirectoryBytes(dir: string, depth = 0): number {
  if (depth > 4 || !existsSync(dir)) return 0;
  let total = 0;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        total += computeDirectoryBytes(full, depth + 1);
      } else if (entry.isFile()) {
        try {
          total += statSync(full).size;
        } catch {
          // Ignore transient lock files.
        }
      }
    }
  } catch {
    return 0;
  }
  return total;
}

export function formatUptimeSeconds(seconds: number): string {
  const elapsedMin = Math.max(1, Math.floor(seconds / 60));
  if (elapsedMin < 60) return `已运行 ${elapsedMin} 分钟`;
  const hours = Math.floor(elapsedMin / 60);
  const mins = elapsedMin % 60;
  if (hours < 24) return `已运行 ${hours} 小时 ${mins} 分钟`;
  const days = Math.floor(hours / 24);
  return `已运行 ${days} 天 ${hours % 24} 小时`;
}

export async function refreshLiveLocalMetrics(
  st: PersistedBotState,
  deps: ServerRuntimeDeps,
  _force = false,
): Promise<void> {
  st.virtualServer.local.storageDir = deps.botStorageDir;
  st.virtualServer.local.customStorageDir = deps.customStorageDir ?? "";
  const workspaceBytes = computeDirectoryBytes(deps.botWorkspaceDir);
  st.virtualServer.local.diskUsedGb = Number(Math.max(0.01, workspaceBytes / 1024 ** 3).toFixed(2));
  const hostCores = Math.max(1, cpus().length);
  st.virtualServer.local.cpuCores = Math.min(Math.max(1, st.virtualServer.local.cpuCores || 2), hostCores);

  const snap = deps.computer.buildEmbeddedSnapshot(st);
  st.virtualServer.remote.hasStoredSecret = snap.executionNode.hasToken;
  st.virtualServer.local.engine = snap.box.state === "running" ? "docker-box" : "host-fallback";
  st.virtualServer.local.isolationSummary = snap.executionNode.enabled
    ? `远程执行节点 · ${snap.executionNode.name}`
    : snap.box.state === "running"
      ? `本地 Docker 桌面 (${snap.box.containerName})`
      : "本地 Docker 桌面 / 受控本机工作区";

  if (st.virtualServer.mode === "remote" || snap.executionNode.enabled) {
    st.virtualServer.lifecycle = snap.box.state === "running" ? "running" : "offline";
    st.virtualServer.uptimeLabel = snap.box.state === "running" ? "远程节点在线" : "远端待连接";
    return;
  }

  if (st.virtualServer.lifecycle === "sleeping") {
    st.virtualServer.local.engineState = "stopped";
    st.virtualServer.uptimeLabel = "休眠待命";
    st.virtualServer.local.cpuUsagePercent = 0;
    st.virtualServer.local.memoryUsedGb = 0.05;
    return;
  }
  st.virtualServer.lifecycle = "running";
  st.virtualServer.local.engineState = "running";
  const rssGb = Number((process.memoryUsage().rss / 1024 ** 3).toFixed(2));
  st.virtualServer.local.memoryUsedGb = Math.max(0.12, rssGb);
  st.virtualServer.uptimeLabel = formatUptimeSeconds((Date.now() - BOOT_TS) / 1000);
}

export function applyVirtualServerPatch(
  st: PersistedBotState,
  patch: VirtualServerPatch,
  botWorkspaceDir?: string,
): BotVirtualServerStatus {
  if (patch.mode === "local" || patch.mode === "remote") {
    st.virtualServer.mode = patch.mode;
    if (patch.mode === "remote") {
      st.virtualServer.lifecycle = st.virtualServer.remote.initialized ? "running" : "offline";
    }
  }
  if (typeof patch.cpuCores === "number") st.virtualServer.local.cpuCores = Math.max(1, patch.cpuCores);
  if (typeof patch.memoryLimitGb === "number") st.virtualServer.local.memoryLimitGb = Math.max(1, patch.memoryLimitGb);
  if (typeof patch.diskLimitGb === "number") st.virtualServer.local.diskLimitGb = Math.max(8, patch.diskLimitGb);
  if (typeof patch.autoSleepIdle === "boolean") st.virtualServer.local.autoSleepIdle = patch.autoSleepIdle;
  if (typeof patch.storageDir === "string") {
    const trimmed = patch.storageDir.trim();
    st.virtualServer.local.customStorageDir = trimmed !== "" ? trimmed : undefined;
  }
  if (typeof patch.remoteHost === "string") st.virtualServer.remote.host = patch.remoteHost.trim();
  if (typeof patch.remotePort === "number") st.virtualServer.remote.port = Math.max(1, patch.remotePort);
  if (typeof patch.remoteUser === "string") st.virtualServer.remote.username = patch.remoteUser.trim();
  if (typeof patch.remoteWorkDir === "string") st.virtualServer.remote.workDir = patch.remoteWorkDir.trim();
  if (patch.remoteAuthMethod === "agent-or-key" || patch.remoteAuthMethod === "password") {
    st.virtualServer.remote.authMethod = patch.remoteAuthMethod;
  }
  if (typeof patch.remotePrivateKeyPath === "string") {
    st.virtualServer.remote.privateKeyPath = patch.remotePrivateKeyPath.trim();
  }
  if (patch.sharedFolderAdd && patch.sharedFolderAdd.path.trim() !== "") {
    const cleanPath = patch.sharedFolderAdd.path.trim();
    const isSelf = botWorkspaceDir && cleanPath.toLowerCase() === botWorkspaceDir.toLowerCase();
    const exists = st.virtualServer.local.sharedFolders.some((f) => f.path === cleanPath);
    if (!exists && !isSelf) {
      st.virtualServer.local.sharedFolders.push({ path: cleanPath, access: patch.sharedFolderAdd.access });
    }
  }
  if (typeof patch.sharedFolderRemove === "string") {
    st.virtualServer.local.sharedFolders = st.virtualServer.local.sharedFolders.filter(
      (f) => f.path !== patch.sharedFolderRemove,
    );
  }
  return st.virtualServer;
}

export async function runVirtualServerAction(
  st: PersistedBotState,
  action: BotServerActionKind,
  deps: ServerRuntimeDeps,
  onActivity: (input: { title: string; description: string }) => void,
): Promise<BotServerActionResult> {
  if (action === "sleep") {
    st.virtualServer.lifecycle = "sleeping";
    st.virtualServer.local.engineState = "stopped";
    await deps.computer.performBoxAction("stop").catch(() => undefined);
    await refreshLiveLocalMetrics(st, deps, true);
    return { ok: true, message: "本地虚拟电脑已停止并进入休眠待命", virtualServer: st.virtualServer };
  }

  if (action === "provision-local") {
    st.virtualServer.lifecycle = "running";
    st.virtualServer.local.engineState = "provisioning";
    const res = await deps.computer.setupLocalBox();
    await refreshLiveLocalMetrics(st, deps, true);
    return { ok: res.ok, message: res.message, virtualServer: st.virtualServer };
  }

  if (action === "start" || action === "restart") {
    st.virtualServer.lifecycle = "running";
    st.virtualServer.local.engineState = "running";
    const boxAct = action === "restart" ? "restart" : "start";
    const res = await deps.computer.performBoxAction(boxAct);
    await refreshLiveLocalMetrics(st, deps, true);
    return { ok: res.ok, message: res.message, virtualServer: st.virtualServer };
  }

  if (action === "reset-snapshot") {
    try {
      for (const name of ["tmp", "cache", ".temp"]) {
        rmSync(join(deps.botWorkspaceDir, name), { recursive: true, force: true });
      }
      mkdirSync(deps.botWorkspaceDir, { recursive: true });
      st.virtualServer.local.lastSnapshotAt = Date.now();
      await refreshLiveLocalMetrics(st, deps, true);
      onActivity({
        title: "清理并重置本地工作区缓存",
        description: "已清理临时目录并重置本地环境，/workspace、SOUL.md 与长期记忆完整保留",
      });
      return {
        ok: true,
        message: "已清理本地工作区临时缓存（/workspace、SOUL.md 与记忆完整保留）",
        virtualServer: st.virtualServer,
      };
    } catch (err) {
      await refreshLiveLocalMetrics(st, deps, true);
      return {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
        virtualServer: st.virtualServer,
      };
    }
  }

  if (action === "test-remote" || action === "init-remote") {
    const node = st.executionNode;
    if (!node?.url) {
      return { ok: false, message: "请先在「设置 → 电脑」配置远程执行节点地址 (URL) 与密钥", virtualServer: st.virtualServer };
    }
    const test = await deps.computer.testExecutionNode({
      enabled: true,
      name: node.name,
      url: node.url,
      privateNetwork: node.privateNetwork,
    });
    st.virtualServer.remote.initialized = test.ok;
    st.virtualServer.lifecycle = test.ok ? "running" : "offline";
    return {
      ok: test.ok,
      message: test.ok ? `远程执行节点「${node.name}」连通正常 (${test.protocol ?? "ok"})` : (test.error ?? "远程执行节点不可达"),
      virtualServer: st.virtualServer,
    };
  }

  return { ok: true, message: "虚拟电脑状态已更新", virtualServer: st.virtualServer };
}
