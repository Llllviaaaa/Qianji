/**
 * Unified Remote Desktop & Local Computer Manager.
 *
 * Coordinates:
 * 1. Optional Remote Desktop (`box`: remote `ExecutionNode` via `rokbot-execution/v1`),
 *    with idle-quiesce reload semantics when switching nodes during active turns.
 * 2. Ticketed VNC WebSocket proxy (`VncWsGateway`) hiding raw node credentials.
 * 3. `LocalExecController` (`This Computer`) with `sandboxed | unsandboxed` modes,
 *    `ask | always | never` approvals, and turn-epoch approval retirement.
 * 4. `BoxHandoff` state machine, chunked SHA-256 `CopyToBox`/`CopyFromBox`, and `computerUse` subagent.
 */
import { randomUUID } from "node:crypto";
import type { LlmAdapter } from "@qianji/llm";
import type {
  BotBoxActionKind, BotBoxHandoffActionParams, BotBoxHandoffState, BotBoxStatus,
  BotComputerEventNotification, BotComputerSnapshot, BotDesktopNotificationPayload,
  BotExecutionNodeConfigInput, BotExecutionNodePublicConfig, BotExecutionNodeTestResult,
  LocalSandboxMode, LocalToolPermission,
} from "@qianji/protocol";
import type { ModelRef } from "@qianji/session";
import { textOutput, type ToolCall, type ToolEnv, type ToolOutput } from "@qianji/tools";
import type { BotUpgradeServer } from "../host-ports.ts";
import type { PersistedBotState } from "../defaults.ts";
import type { BotSecretVault } from "../store-proactive.ts";
import {
  BOT_WORKSPACE_INTERCEPTED_TOOLS, buildColdComputerSnapshot, executeBotWorkspaceTool,
  executeLocalMachineAction, syncVirtualServerFromSnapshot, transitionBoxHandoff,
} from "./bot-computer-tools.ts";
import { runComputerUseSubagent } from "./computer-use-subagent.ts";
import { testExecutionNodeHealth, validateExecutionNode } from "./execution-gateway.ts";
import { streamTransferBetweenBoxes } from "./file-transfer.ts";
import { LocalExecController, type LocalExecApprovalBridge } from "./local-exec.ts";
import { RemoteBox } from "./remote-box.ts";
import { VncWsGateway } from "./vnc-tickets.ts";

export const EXECUTION_NODE_TOKEN_SECRET_ID = "bot/execution-node-token";

export interface PersistedExecutionNodeRecord {
  enabled: boolean;
  name: string;
  url: string;
  privateNetwork: boolean;
  revision: string;
}

export function buildDefaultExecutionNodeRecord(): PersistedExecutionNodeRecord {
  return { enabled: false, name: "Bot computer", url: "", privateNetwork: false, revision: "" };
}

export interface VirtualComputerManagerDeps {
  managedLiveView?: boolean;
  dataDir: string;
  ensureLoaded: () => Promise<PersistedBotState>;
  persist: () => void;
  getBotWorkspaceDir: () => string;
  getComputerHelperPath: () => string | undefined;
  vault: BotSecretVault;
  approvalBridge?: LocalExecApprovalBridge;
  isHarnessBusy?: () => boolean;
  fetchFn?: typeof fetch;
}

export class VirtualComputerManager {
  private vnc?: VncWsGateway;
  readonly localExec: LocalExecController;

  private broadcaster: ((channel: string, payload: unknown) => void) | undefined;
  private harnessBusyProbe: (() => boolean) | undefined;
  private activeRemoteBox: RemoteBox | null = null;
  private automation = new AbortController();
  private appliedRevision = "";
  private activeName: string | null = null;
  private pendingReload = false;
  private latestScreenshotBase64: string | undefined;
  private cachedPermission: LocalToolPermission = "ask";
  private cachedSandboxMode: LocalSandboxMode = "sandboxed";
  private lastSnapshot: BotComputerSnapshot | null = null;

  constructor(private readonly deps: VirtualComputerManagerDeps) {
    this.harnessBusyProbe = deps.isHarnessBusy;
    if (!deps.managedLiveView) this.mountLiveView();
    this.localExec = new LocalExecController({
      dataDir: deps.dataDir,
      getWorkspaceDir: deps.getBotWorkspaceDir,
      getPermission: () => this.cachedPermission,
      setPermission: async (next) => {
        this.cachedPermission = next;
        const st = await this.deps.ensureLoaded();
        st.localToolPermission = next;
        this.deps.persist();
      },
      getSandboxMode: () => this.cachedSandboxMode,
      setSandboxMode: async (next) => {
        this.cachedSandboxMode = next;
        const st = await this.deps.ensureLoaded();
        st.localSandboxMode = next;
        this.deps.persist();
      },
      hasNativeGuiHelper: () => Boolean(this.deps.getComputerHelperPath()?.trim()),
      approvalBridge: deps.approvalBridge,
    });
  }

  attachBroadcaster(fn: ((channel: string, payload: unknown) => void) | undefined): void { this.broadcaster = fn; }
  mountLiveView(): VncWsGateway {
    if (this.vnc) return this.vnc;
    const gateway = new VncWsGateway();
    this.vnc = gateway;
    gateway.setUpstreamResolver(async () => {
      if (gateway.signal.aborted) return null;
      await this.getSnapshot();
      return gateway.currentUpstreamTarget;
    });
    gateway.signal.addEventListener("abort", () => {
      if (gateway !== this.vnc) return;
      this.vnc = undefined;
      this.latestScreenshotBase64 = undefined;
      this.lastSnapshot = null;
    }, { once: true });
    return gateway;
  }

  private requireLiveView(): AbortSignal {
    if (!this.vnc) throw new Error("bot-live-view unavailable");
    return this.vnc.signal;
  }

  attachWebServer(webServer: BotUpgradeServer | undefined): void { this.vnc?.attachWebServer(webServer); }
  setHarnessBusyProbe(fn: (() => boolean) | undefined): void { this.harnessBusyProbe = fn; }
  getActiveBox(): RemoteBox | null { return this.activeRemoteBox; }
  private emitComputerEvent(event: BotComputerEventNotification): void { this.broadcaster?.("bot/computer", event); }
  private emitDesktopNotification(notif: BotDesktopNotificationPayload): void { this.broadcaster?.("bot/desktopNotification", notif); }

  private ensureNodeRecord(st: PersistedBotState): PersistedExecutionNodeRecord {
    if (!st.executionNode) st.executionNode = buildDefaultExecutionNodeRecord();
    if (!st.localToolPermission) st.localToolPermission = "ask";
    if (st.localSandboxMode !== "sandboxed" && st.localSandboxMode !== "unsandboxed") {
      st.localSandboxMode = "sandboxed";
    }
    if (!st.boxHandoff) st.boxHandoff = { status: "idle" };
    this.cachedPermission = st.localToolPermission;
    this.cachedSandboxMode = st.localSandboxMode;
    return st.executionNode;
  }

  async getExecutionNodePublicConfig(st: PersistedBotState): Promise<BotExecutionNodePublicConfig> {
    const rec = this.ensureNodeRecord(st);
    const hasToken = await this.deps.vault.has(EXECUTION_NODE_TOKEN_SECRET_ID);
    return {
      enabled: rec.enabled,
      name: rec.name,
      url: rec.url,
      privateNetwork: rec.privateNetwork,
      hasToken,
      revision: rec.revision,
      applied: this.appliedRevision === rec.revision && !this.pendingReload,
      ...(this.pendingReload ? { pendingReload: true } : {}),
      activeName: this.activeName,
    };
  }

  private async resolveBoxRuntime(st: PersistedBotState): Promise<BotBoxStatus> {
    const rec = this.ensureNodeRecord(st);
    const gateway = this.vnc;
    if (rec.enabled) {
      const token = (await this.deps.vault.get(EXECUTION_NODE_TOKEN_SECRET_ID)) ?? "";
      const health = await testExecutionNodeHealth({
        url: rec.url,
        token,
        timeoutMs: 6_000,
        fetchFn: this.deps.fetchFn,
      });
      const services = health.services ?? { exec: false, windows: false, desktop: false };
      if (health.ok) {
        const remoteBox = new RemoteBox({ baseUrl: rec.url, token, fetchFn: this.deps.fetchFn });
        this.activeRemoteBox = remoteBox;
        this.appliedRevision = rec.revision;
        this.activeName = rec.name;
        this.pendingReload = false;
        let vncUrl: string | null = null;
        if (gateway && gateway === this.vnc && services.desktop) {
          gateway.setUpstreamTarget({ kind: "ws", wsUrl: remoteBox.vncUpstreamWsUrl, bearerToken: token });
          vncUrl = await gateway.ensureUrl();
        } else if (gateway === this.vnc) {
          gateway?.setUpstreamTarget(null);
        }
        return {
          source: "execution-node",
          state: "running",
          containerName: rec.name,
          image: "remote-execution-node",
          desktopReady: services.desktop && vncUrl !== null,
          services,
          vncUrl,
        };
      }
      this.activeRemoteBox = null;
      this.vnc?.setUpstreamTarget(null);
      return {
        source: "execution-node",
        state: "error",
        containerName: rec.name,
        image: "remote-execution-node",
        desktopReady: false,
        services,
        vncUrl: null,
        error: health.error ?? "远程执行节点不可达",
      };
    }

    this.activeRemoteBox = null;
    this.appliedRevision = rec.revision;
    this.activeName = null;
    this.pendingReload = false;
    this.vnc?.setUpstreamTarget(null);
    return {
      source: "none",
      state: "stopped",
      containerName: "",
      image: "",
      desktopReady: false,
      services: { exec: false, windows: false, desktop: false },
      vncUrl: null,
    };
  }

  buildEmbeddedSnapshot(st: PersistedBotState): BotComputerSnapshot {
    const rec = this.ensureNodeRecord(st);
    const localComputer = this.localExec.getInfo();
    const handoff = this.vnc && st.boxHandoff ? st.boxHandoff : { status: "idle" as const };
    if (this.lastSnapshot) {
      return {
        ...this.lastSnapshot,
        executionNode: {
          ...this.lastSnapshot.executionNode,
          enabled: rec.enabled,
          name: rec.name,
          url: rec.url,
          privateNetwork: rec.privateNetwork,
          revision: rec.revision,
          pendingReload: this.pendingReload,
        },
        localComputer,
        handoff,
        ...(this.latestScreenshotBase64 ? { latestScreenshotBase64: this.latestScreenshotBase64 } : {}),
      };
    }
    return buildColdComputerSnapshot({
      rec,
      localExec: this.localExec,
      handoff,
      pendingReload: this.pendingReload,
      activeName: this.activeName,
      latestScreenshotBase64: this.latestScreenshotBase64,
    });
  }

  async getSnapshot(): Promise<BotComputerSnapshot> {
    const st = await this.deps.ensureLoaded();
    const gateway = this.vnc;
    const box = await this.resolveBoxRuntime(st);
    const executionNode = await this.getExecutionNodePublicConfig(st);
    const snapshot: BotComputerSnapshot = {
      box: gateway && gateway === this.vnc ? box : { ...box, desktopReady: false, vncUrl: null },
      executionNode,
      localComputer: this.localExec.getInfo(),
      handoff: this.vnc && st.boxHandoff ? st.boxHandoff : { status: "idle" },
      ...(this.latestScreenshotBase64 ? { latestScreenshotBase64: this.latestScreenshotBase64 } : {}),
    };
    syncVirtualServerFromSnapshot(st, snapshot);
    this.lastSnapshot = snapshot;
    return snapshot;
  }

  async performBoxAction(_action: BotBoxActionKind): Promise<{ ok: boolean; message: string; snapshot: BotComputerSnapshot }> {
    const st = await this.deps.ensureLoaded();
    const rec = this.ensureNodeRecord(st);
    const snap = await this.getSnapshot();
    this.emitComputerEvent({ kind: "snapshot", snapshot: snap });
    if (rec.enabled) {
      const ok = snap.box.state === "running";
      return { ok, message: ok ? `远程执行节点「${rec.name}」已连接` : (snap.box.error ?? "远程执行节点不可用"), snapshot: snap };
    }
    return { ok: false, message: "当前为本地电脑执行模式，未启用远程桌面节点", snapshot: snap };
  }

  async saveExecutionNode(input: BotExecutionNodeConfigInput): Promise<{ executionNode: BotExecutionNodePublicConfig; snapshot: BotComputerSnapshot }> {
    const st = await this.deps.ensureLoaded();
    const prevRec = this.ensureNodeRecord(st);
    const prevToken = (await this.deps.vault.get(EXECUTION_NODE_TOKEN_SECRET_ID)) ?? "";
    const validated = validateExecutionNode(input, { ...prevRec, token: prevToken });
    const nextRevision = randomUUID();

    if (validated.token !== prevToken) {
      await this.deps.vault.set(EXECUTION_NODE_TOKEN_SECRET_ID, validated.token || undefined);
    }
    st.executionNode = {
      enabled: validated.enabled,
      name: validated.name,
      url: validated.url,
      privateNetwork: validated.privateNetwork,
      revision: nextRevision,
    };
    st.virtualServer.mode = validated.enabled ? "remote" : "local";
    this.deps.persist();

    // Idle-quiesce semantics: if a Bot turn is mid-flight, mark pendingReload and apply on settle.
    if (this.harnessBusyProbe?.() === true) {
      this.pendingReload = true;
      const executionNode = await this.getExecutionNodePublicConfig(st);
      const snapshot = this.buildEmbeddedSnapshot(st);
      this.emitComputerEvent({ kind: "snapshot", snapshot });
      return { executionNode, snapshot };
    }

    this.vnc?.revokeAll();
    const snapshot = await this.getSnapshot();
    this.emitComputerEvent({ kind: "snapshot", snapshot });
    return { executionNode: snapshot.executionNode, snapshot };
  }

  async applyPendingReloadIfIdle(): Promise<void> {
    if (!this.pendingReload || this.harnessBusyProbe?.() === true) return;
    this.pendingReload = false;
    this.vnc?.revokeAll();
    const snapshot = await this.getSnapshot();
    this.emitComputerEvent({ kind: "snapshot", snapshot });
  }

  async testExecutionNode(input: BotExecutionNodeConfigInput): Promise<BotExecutionNodeTestResult> {
    const st = await this.deps.ensureLoaded();
    const prevRec = this.ensureNodeRecord(st);
    const prevToken = (await this.deps.vault.get(EXECUTION_NODE_TOKEN_SECRET_ID)) ?? "";
    const validated = validateExecutionNode(
      { ...input, enabled: true },
      { ...prevRec, token: prevToken },
    );
    return testExecutionNodeHealth({ url: validated.url, token: validated.token, fetchFn: this.deps.fetchFn });
  }

  async setLocalPermission(permission: LocalToolPermission): Promise<{ permission: LocalToolPermission; snapshot: BotComputerSnapshot }> {
    await this.localExec.setPermission(permission);
    const snapshot = await this.getSnapshot();
    this.emitComputerEvent({ kind: "snapshot", snapshot });
    return { permission, snapshot };
  }

  async setLocalSandboxMode(sandboxMode: LocalSandboxMode): Promise<{ sandboxMode: LocalSandboxMode; snapshot: BotComputerSnapshot }> {
    await this.localExec.setSandboxMode(sandboxMode);
    const snapshot = await this.getSnapshot();
    this.emitComputerEvent({ kind: "snapshot", snapshot });
    return { sandboxMode, snapshot };
  }

  async handoff(params: BotBoxHandoffActionParams): Promise<{ handoff: BotBoxHandoffState; snapshot: BotComputerSnapshot }> {
    const signal = this.requireLiveView();
    const st = await this.deps.ensureLoaded();
    signal.throwIfAborted();
    // A live viewer already has a connected node. Don't wait for another health probe to yield control.
    const snapshot = this.lastSnapshot?.box.vncUrl ? this.buildEmbeddedSnapshot(st) : await this.getSnapshot();
    signal.throwIfAborted();
    if (params.action === "request" && st.boxHandoff?.status === "active") {
      throw new Error("用户已接管远程桌面，请等待交还控制权。");
    }
    const { next, desktopNotification } = transitionBoxHandoff(st.boxHandoff, params);
    st.boxHandoff = next;
    if (next.status !== "idle") this.stopAutomation();
    snapshot.handoff = next;
    syncVirtualServerFromSnapshot(st, snapshot);
    this.deps.persist();
    if (desktopNotification) this.emitDesktopNotification(desktopNotification);
    this.emitComputerEvent({ kind: "handoff", handoff: next });
    this.emitComputerEvent({ kind: "snapshot", snapshot });
    return { handoff: next, snapshot };
  }

  private stopAutomation(): void {
    this.automation.abort(new Error("远程桌面自动操作已停止。"));
    this.automation = new AbortController();
  }

  private async automationBox(signal: AbortSignal, observeOnly = false): Promise<RemoteBox> {
    const { boxHandoff } = await this.deps.ensureLoaded();
    signal.throwIfAborted();
    if (boxHandoff?.status === "active" || (!observeOnly && boxHandoff?.status === "requested")) {
      throw new Error("远程桌面正在等待人工操作，请在用户交还控制权后重试。");
    }
    return this.ensureActiveBox();
  }

  private async ensureActiveBox(): Promise<RemoteBox> {
    if (!this.activeRemoteBox) {
      await this.getSnapshot();
    }
    if (!this.activeRemoteBox) {
      throw new Error("未连接远程桌面节点（Execution Node）。请在「设置 → 电脑」中配置并启用远程桌面节点后再使用远程桌面工具。");
    }
    return this.activeRemoteBox;
  }

  async copyToBox(localPath: string, boxPath: string, env: ToolEnv): Promise<{ bytes: number; sha256: string }> {
    const gate = await this.localExec.evaluateAccessGate({
      sessionId: env.sessionId,
      title: `从本机复制文件到虚拟电脑：${localPath}`,
      commandSignature: `copy_to_box://${localPath} -> ${boxPath}`,
      summary: `将本机文件 ${localPath} 流式传输至虚拟电脑 ${boxPath}`,
    });
    if (!gate.allowed) throw new Error(gate.reason);
    const box = await this.ensureActiveBox();
    return streamTransferBetweenBoxes({
      source: this.localExec,
      sourcePath: localPath,
      dest: box,
      destPath: boxPath,
      signal: env.signal,
    });
  }

  async copyFromBox(boxPath: string, localPath: string, env: ToolEnv): Promise<{ bytes: number; sha256: string }> {
    const gate = await this.localExec.evaluateAccessGate({
      sessionId: env.sessionId,
      title: `从虚拟电脑复制文件到本机工作区：${localPath}`,
      commandSignature: `copy_from_box://${boxPath} -> ${localPath}`,
      summary: `将虚拟电脑文件 ${boxPath} 写入本机工作区 ${localPath}`,
    });
    if (!gate.allowed) throw new Error(gate.reason);
    const box = await this.ensureActiveBox();
    return streamTransferBetweenBoxes({
      source: box,
      sourcePath: boxPath,
      dest: this.localExec,
      destPath: localPath,
      signal: env.signal,
    });
  }

  async boxScreenshot(signal?: AbortSignal): Promise<{ mimeType: string; dataBase64: string; width: number; height: number }> {
    const operation = AbortSignal.any([this.requireLiveView(), this.automation.signal, ...(signal ? [signal] : [])]);
    const box = await this.automationBox(operation, true);
    operation.throwIfAborted();
    const shot = await box.screenshot(operation);
    operation.throwIfAborted();
    this.latestScreenshotBase64 = shot.dataBase64;
    return shot;
  }

  async runComputerUse(params: { llm: Pick<LlmAdapter, "stream">; model: ModelRef; sessionId: string; task: string; signal: AbortSignal }): Promise<string> {
    const signal = AbortSignal.any([params.signal, this.requireLiveView(), this.automation.signal]);
    const box = await this.automationBox(signal);
    signal.throwIfAborted();
    const result = await runComputerUseSubagent({
      ...params, signal,
      box,
      onScreenshot: (b64) => { if (!signal.aborted) this.latestScreenshotBase64 = b64; },
      onRequestHandoff: async (reason, target) => {
        signal.throwIfAborted();
        await this.handoff({ action: "request", instruction: reason, targetUrlOrApp: target, sessionId: params.sessionId });
      },
    });
    return result.summary;
  }

  async executeLocalMachineTool(kind: "exec" | "read", args: Record<string, unknown>, env: ToolEnv): Promise<ToolOutput> {
    return executeLocalMachineAction(kind, args, env, this.localExec);
  }

  /** Intercepts workspace bash/file tools in Bot sessions: routes to remote `box` when enabled, else local computer. */
  async executeBotTool(call: ToolCall, env: ToolEnv, st: PersistedBotState): Promise<ToolOutput | undefined> {
    const rec = this.ensureNodeRecord(st);
    if (!this.activeRemoteBox && (rec.enabled || st.virtualServer.mode === "remote") && BOT_WORKSPACE_INTERCEPTED_TOOLS.has(call.name)) {
      if (rec.enabled) await this.getSnapshot();
      if (!this.activeRemoteBox) return textOutput("Remote execution node unavailable", true);
    }
    env.signal.throwIfAborted();
    return executeBotWorkspaceTool({ call, env, activeBox: this.activeRemoteBox, localExec: this.localExec });
  }

  reset(): void {
    this.stopAutomation();
    this.activeRemoteBox = null;
    this.latestScreenshotBase64 = undefined;
    this.lastSnapshot = null;
    this.activeName = null;
    this.appliedRevision = "";
    this.pendingReload = false;
    this.vnc?.setUpstreamTarget(null);
  }

  async dispose(): Promise<void> {
    this.reset();
    await this.vnc?.close();
  }
}
