/**
 * Unified RokBot-aligned Virtual Computer Manager (`packages/host/src/bot/computer/manager.ts`).
 *
 * Coordinates:
 * 1. Bot's dedicated Linux desktop (`box`: local Docker container OR remote `ExecutionNode`),
 *    with idle-quiesce reload semantics when switching nodes during active turns.
 * 2. Ticketed VNC WebSocket proxy (`VncWsGateway`) hiding raw container/node credentials.
 * 3. `LocalExecController` (`This Computer`) with asymmetric path guard & turn-epoch approvals.
 * 4. `BoxHandoff` state machine, chunked SHA-256 `CopyToBox`/`CopyFromBox`, and `computerUse` subagent.
 */
import { randomUUID } from "node:crypto";
import type { LlmAdapter } from "@qianji/llm";
import type {
  BotBoxActionKind, BotBoxHandoffActionParams, BotBoxHandoffState, BotBoxStatus,
  BotComputerEventNotification, BotComputerSnapshot, BotDesktopNotificationPayload,
  BotExecutionNodeConfigInput, BotExecutionNodePublicConfig, BotExecutionNodeTestResult,
  BotLocalBoxSetupState, LocalToolPermission,
} from "@qianji/protocol";
import type { ModelRef } from "@qianji/session";
import type { ToolCall, ToolEnv, ToolOutput } from "@qianji/tools";
import type { WebServer } from "../../web-server.ts";
import type { PersistedBotState } from "../defaults.ts";
import type { BotSecretVault } from "../store-proactive.ts";
import {
  BOT_WORKSPACE_INTERCEPTED_TOOLS, buildColdComputerSnapshot, executeBotWorkspaceTool,
  executeLocalMachineAction, syncVirtualServerFromSnapshot, transitionBoxHandoff,
} from "./bot-computer-tools.ts";
import { runComputerUseSubagent } from "./computer-use-subagent.ts";
import { DockerBoxManager, type DockerBoxDriver } from "./docker-box-manager.ts";
import { testExecutionNodeHealth, validateExecutionNode } from "./execution-gateway.ts";
import { streamTransferBetweenBoxes } from "./file-transfer.ts";
import { LocalBoxProvisioner, type ProvisionExecRunner } from "./local-box-provisioner.ts";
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
  dataDir: string;
  ensureLoaded: () => Promise<PersistedBotState>;
  persist: () => void;
  getBotWorkspaceDir: () => string;
  getComputerHelperPath: () => string | undefined;
  vault: BotSecretVault;
  approvalBridge?: LocalExecApprovalBridge;
  isHarnessBusy?: () => boolean;
  dockerDriver?: DockerBoxDriver;
  provisionExecRunner?: ProvisionExecRunner;
  localEndpointOverride?: () => { url: string; token: string } | null;
  fetchFn?: typeof fetch;
  autoWakeBox?: boolean;
}

export class VirtualComputerManager {
  readonly dockerBox: DockerBoxManager;
  readonly provisioner: LocalBoxProvisioner;
  readonly vnc: VncWsGateway;
  readonly localExec: LocalExecController;

  private readonly autoWakeBox: boolean;
  private broadcaster: ((channel: string, payload: unknown) => void) | undefined;
  private harnessBusyProbe: (() => boolean) | undefined;
  private activeRemoteBox: RemoteBox | null = null;
  private appliedRevision = "";
  private activeName: string | null = null;
  private pendingReload = false;
  private latestScreenshotBase64: string | undefined;
  private cachedPermission: LocalToolPermission = "ask";
  private lastSnapshot: BotComputerSnapshot | null = null;

  constructor(private readonly deps: VirtualComputerManagerDeps) {
    this.autoWakeBox = deps.autoWakeBox ?? (process.env.VITEST !== "true" && process.env.NODE_ENV !== "test");
    this.harnessBusyProbe = deps.isHarnessBusy;
    this.dockerBox = new DockerBoxManager({
      dataDir: deps.dataDir,
      driver: deps.dockerDriver,
      fetchFn: deps.fetchFn,
      localEndpointOverride: deps.localEndpointOverride,
    });
    this.provisioner = new LocalBoxProvisioner({
      dockerBox: this.dockerBox,
      execRunner: deps.provisionExecRunner,
      onProgress: (setup) => { this.emitComputerEvent({ kind: "setupProgress", setup }); },
    });
    this.vnc = new VncWsGateway();
    this.vnc.setUpstreamResolver(async () => {
      await this.getSnapshot();
      return this.vnc.currentUpstreamTarget;
    });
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
      hasNativeGuiHelper: () => Boolean(this.deps.getComputerHelperPath()?.trim()),
      approvalBridge: deps.approvalBridge,
    });
  }

  attachBroadcaster(fn: ((channel: string, payload: unknown) => void) | undefined): void { this.broadcaster = fn; }
  attachWebServer(webServer: WebServer | undefined): void { this.vnc.attachWebServer(webServer); }
  setHarnessBusyProbe(fn: (() => boolean) | undefined): void { this.harnessBusyProbe = fn; }
  getActiveBox(): RemoteBox | null { return this.activeRemoteBox; }
  private emitComputerEvent(event: BotComputerEventNotification): void { this.broadcaster?.("bot/computer", event); }
  private emitDesktopNotification(notif: BotDesktopNotificationPayload): void { this.broadcaster?.("bot/desktopNotification", notif); }

  private ensureNodeRecord(st: PersistedBotState): PersistedExecutionNodeRecord {
    if (!st.executionNode) st.executionNode = buildDefaultExecutionNodeRecord();
    if (!st.localToolPermission) st.localToolPermission = "ask";
    if (!st.boxHandoff) st.boxHandoff = { status: "idle" };
    this.cachedPermission = st.localToolPermission;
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
        this.vnc.setUpstreamTarget({ kind: "ws", wsUrl: remoteBox.vncUpstreamWsUrl, bearerToken: token });
        const vncUrl = services.desktop ? await this.vnc.ensureUrl() : null;
        return {
          source: "execution-node",
          state: "running",
          dockerAvailable: false,
          containerName: rec.name,
          image: "remote-execution-node",
          desktopReady: services.desktop && vncUrl !== null,
          services,
          vncUrl,
        };
      }
      this.activeRemoteBox = null;
      this.vnc.setUpstreamTarget(null);
      return {
        source: "execution-node",
        state: "error",
        dockerAvailable: false,
        containerName: rec.name,
        image: "remote-execution-node",
        desktopReady: false,
        services,
        vncUrl: null,
        error: health.error ?? "远程执行节点不可达",
      };
    }

    let probe = await this.dockerBox.probeStatus();
    if (this.autoWakeBox && probe.dockerAvailable && probe.state !== "running") {
      probe = await this.dockerBox.ensureRunning();
    }
    if (probe.state === "running" && probe.endpointUrl) {
      const localBox = new RemoteBox({ baseUrl: probe.endpointUrl, token: probe.token, fetchFn: this.deps.fetchFn });
      this.activeRemoteBox = localBox;
      this.appliedRevision = rec.revision;
      this.activeName = probe.containerName;
      this.pendingReload = false;
      this.vnc.setUpstreamTarget({ kind: "ws", wsUrl: localBox.vncUpstreamWsUrl, bearerToken: probe.token });
      const vncUrl = probe.services.desktop ? await this.vnc.ensureUrl() : null;
      return {
        source: "local-docker",
        state: "running",
        dockerAvailable: probe.dockerAvailable,
        containerName: probe.containerName,
        image: probe.image,
        desktopReady: probe.services.desktop && vncUrl !== null,
        services: probe.services,
        vncUrl,
      };
    }

    this.activeRemoteBox = null;
    this.vnc.setUpstreamTarget(null);
    return {
      source: "local-docker",
      state: probe.state,
      dockerAvailable: probe.dockerAvailable,
      containerName: probe.containerName,
      image: probe.image,
      desktopReady: false,
      services: probe.services,
      vncUrl: null,
      ...(probe.error ? { error: probe.error } : {}),
    };
  }

  buildEmbeddedSnapshot(st: PersistedBotState): BotComputerSnapshot {
    const rec = this.ensureNodeRecord(st);
    const localComputer = this.localExec.getInfo();
    const handoff = st.boxHandoff ?? { status: "idle" };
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
        setup: this.provisioner.state,
        ...(this.latestScreenshotBase64 ? { latestScreenshotBase64: this.latestScreenshotBase64 } : {}),
      };
    }
    return buildColdComputerSnapshot({
      rec,
      localExec: this.localExec,
      handoff,
      pendingReload: this.pendingReload,
      activeName: this.activeName,
      setup: this.provisioner.state,
      latestScreenshotBase64: this.latestScreenshotBase64,
    });
  }

  async getSnapshot(): Promise<BotComputerSnapshot> {
    const st = await this.deps.ensureLoaded();
    const box = await this.resolveBoxRuntime(st);
    const executionNode = await this.getExecutionNodePublicConfig(st);
    const snapshot: BotComputerSnapshot = {
      box,
      executionNode,
      localComputer: this.localExec.getInfo(),
      handoff: st.boxHandoff ?? { status: "idle" },
      setup: this.provisioner.state,
      ...(this.latestScreenshotBase64 ? { latestScreenshotBase64: this.latestScreenshotBase64 } : {}),
    };
    syncVirtualServerFromSnapshot(st, snapshot);
    this.lastSnapshot = snapshot;
    return snapshot;
  }

  async setupLocalBox(): Promise<{ ok: boolean; message: string; setup: BotLocalBoxSetupState; snapshot: BotComputerSnapshot }> {
    const st = await this.deps.ensureLoaded();
    const rec = this.ensureNodeRecord(st);
    if (rec.enabled) {
      rec.enabled = false;
      rec.revision = randomUUID();
      st.virtualServer.mode = "local";
      this.vnc.revokeAll();
      this.deps.persist();
    }
    const res = await this.provisioner.setup();
    const snapshot = await this.getSnapshot();
    this.deps.persist();
    this.emitComputerEvent({ kind: "snapshot", snapshot });
    return { ok: res.ok, message: res.message, setup: res.setup, snapshot };
  }

  async performBoxAction(action: BotBoxActionKind): Promise<{ ok: boolean; message: string; snapshot: BotComputerSnapshot }> {
    const st = await this.deps.ensureLoaded();
    const rec = this.ensureNodeRecord(st);
    if (rec.enabled) {
      const snap = await this.getSnapshot();
      const ok = snap.box.state === "running";
      this.emitComputerEvent({ kind: "snapshot", snapshot: snap });
      return { ok, message: ok ? `远程执行节点「${rec.name}」已连接` : (snap.box.error ?? "远程执行节点不可用"), snapshot: snap };
    }
    const res =
      action === "start"
        ? await this.dockerBox.start()
        : action === "stop"
          ? await this.dockerBox.stop()
          : action === "restart"
            ? await this.dockerBox.restart()
            : await this.dockerBox.recreate();
    const snapshot = await this.getSnapshot();
    this.deps.persist();
    this.emitComputerEvent({ kind: "snapshot", snapshot });
    return { ok: res.ok, message: res.message, snapshot };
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
    this.deps.persist();

    // Idle-quiesce semantics: if a Bot turn is mid-flight, mark pendingReload and apply on settle.
    if (this.harnessBusyProbe?.() === true) {
      this.pendingReload = true;
      const executionNode = await this.getExecutionNodePublicConfig(st);
      const snapshot = this.buildEmbeddedSnapshot(st);
      this.emitComputerEvent({ kind: "snapshot", snapshot });
      return { executionNode, snapshot };
    }

    this.vnc.revokeAll();
    const snapshot = await this.getSnapshot();
    this.emitComputerEvent({ kind: "snapshot", snapshot });
    return { executionNode: snapshot.executionNode, snapshot };
  }

  async applyPendingReloadIfIdle(): Promise<void> {
    if (!this.pendingReload || this.harnessBusyProbe?.() === true) return;
    this.pendingReload = false;
    this.vnc.revokeAll();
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

  async handoff(params: BotBoxHandoffActionParams): Promise<{ handoff: BotBoxHandoffState; snapshot: BotComputerSnapshot }> {
    const st = await this.deps.ensureLoaded();
    this.ensureNodeRecord(st);
    const { next, desktopNotification } = transitionBoxHandoff(st.boxHandoff, params);
    if (desktopNotification) this.emitDesktopNotification(desktopNotification);
    st.boxHandoff = next;
    this.deps.persist();
    const snapshot = await this.getSnapshot();
    this.emitComputerEvent({ kind: "handoff", handoff: next });
    this.emitComputerEvent({ kind: "snapshot", snapshot });
    return { handoff: next, snapshot };
  }

  private async ensureActiveBox(): Promise<RemoteBox> {
    if (!this.activeRemoteBox) {
      await this.getSnapshot();
    }
    if (!this.activeRemoteBox) {
      throw new Error("Bot virtual computer (`box`) is not running. Start local Docker desktop or configure an Execution Node in Settings → 电脑.");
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
    const box = await this.ensureActiveBox();
    const shot = await box.screenshot(signal);
    this.latestScreenshotBase64 = shot.dataBase64;
    return shot;
  }

  async runComputerUse(params: { llm: Pick<LlmAdapter, "stream">; model: ModelRef; sessionId: string; task: string; signal: AbortSignal }): Promise<string> {
    const box = await this.ensureActiveBox();
    const result = await runComputerUseSubagent({
      ...params,
      box,
      onScreenshot: (b64) => { this.latestScreenshotBase64 = b64; },
      onRequestHandoff: async (reason, target) => {
        await this.handoff({ action: "request", instruction: reason, targetUrlOrApp: target, sessionId: params.sessionId });
      },
    });
    return result.summary;
  }

  async executeLocalMachineTool(kind: "exec" | "read", args: Record<string, unknown>, env: ToolEnv): Promise<ToolOutput> {
    return executeLocalMachineAction(kind, args, env, this.localExec);
  }

  /** Intercepts workspace bash/file tools in Bot sessions: routes to `box` when running, else local workspace guard. */
  async executeBotTool(call: ToolCall, env: ToolEnv, st: PersistedBotState): Promise<ToolOutput | undefined> {
    this.ensureNodeRecord(st);
    if (!this.activeRemoteBox && this.autoWakeBox && BOT_WORKSPACE_INTERCEPTED_TOOLS.has(call.name)) {
      await this.getSnapshot();
    }
    return executeBotWorkspaceTool({ call, env, activeBox: this.activeRemoteBox, localExec: this.localExec });
  }

  async dispose(): Promise<void> {
    this.activeRemoteBox = null;
    await this.vnc.close();
  }
}
