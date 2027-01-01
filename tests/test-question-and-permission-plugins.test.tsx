import { answerForCustomText, answerForOption, buildInitialQuestionAnswers } from "@qianji/protocol";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { Context, Service } from "@deepseek-ai/cordis";
import { AgentLoop } from "@qianji/agent-loop";
import { Permissions } from "@qianji/permissions";
import type { RpcHandler, RpcService } from "@qianji/rpc";
import { textOutput, type ToolEnv } from "@qianji/tools";
import { corePlugins } from "../packages/host/src/agent-plugins.ts";
import { createHost } from "../packages/host/src/host.ts";
import { PluginManager } from "../packages/host/src/plugin-manager.ts";
import {
  headlineForUiRequest,
} from "../src/lib/batchAsk.ts";
import { ClientStylesService } from "../src/lib/clientContributions.ts";
import { uiRequestNotification } from "../src/lib/eventNotifications.ts";
import { ClientSlotsService, SessionArea, SlotHost, SlotRegistry } from "../src/kernel/slots";
import { ExtensionDialog } from "../src/components/ExtensionDialog.tsx";
import questionClient, {
  QuestionApprovalCard,
  QuestionToolCallCard,
} from "../plugins/question/client.tsx";
import {
  QUESTION_PLACEHOLDER,
  normalizeQuestionnaireInput,
  readQuestionEnvelope,
  serializeQuestionEnvelope,
  serializeQuestionResponse,
} from "../plugins/question/shared.ts";
import permissionClient, { PermissionApprovalCard, PermissionToolCallCard } from "../plugins/permission/client.tsx";
import {
  PERMISSION_PLACEHOLDER,
  deriveCommandPrefix,
  matchesGrantRules,
  parsePermissionEnvelopeFromRequest,
  serializePermissionEnvelope,
  serializePermissionResponse,
} from "../plugins/permission/shared.ts";

const REPO_ROOT = resolve(__dirname, "..");
const PLUGINS_ROOT = resolve(REPO_ROOT, "plugins");

function installMockDom() {
  const headChildren: Array<{
    tagName: string;
    textContent: string;
    isConnected: boolean;
    attributes: Map<string, string>;
    setAttribute(name: string, value: string): void;
    getAttribute(name: string): string | null;
    remove(): void;
  }> = [];
  const head = {
    children: headChildren,
    appendChild(node: (typeof headChildren)[number]) {
      if (!headChildren.includes(node)) headChildren.push(node);
      node.isConnected = true;
      return node;
    },
    querySelector(selector: string) {
      const m = /^style\[data-qj-plugin-style="([^"]+)"\]$/.exec(selector);
      if (!m) return null;
      return headChildren.find((item) => item.attributes.get("data-qj-plugin-style") === m[1]) ?? null;
    },
  };
  const mockDoc = {
    head,
    createElement(tag: string) {
      const attrs = new Map<string, string>();
      const node = {
        tagName: tag.toUpperCase(),
        textContent: "",
        isConnected: false,
        attributes: attrs,
        setAttribute(k: string, v: string) {
          attrs.set(k, v);
        },
        getAttribute(k: string) {
          return attrs.get(k) ?? null;
        },
        remove() {
          node.isConnected = false;
          const idx = headChildren.indexOf(node);
          if (idx >= 0) headChildren.splice(idx, 1);
        },
      };
      return node;
    },
  };

  const prevDoc = (globalThis as Record<string, unknown>).document;
  (globalThis as Record<string, unknown>).document = mockDoc;
  return () => {
    if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = prevDoc;
  };
}

describe("Built-in question & permission full-stack plugins", () => {
  const disposers: Array<() => void | Promise<void>> = [];

  afterEach(async () => {
    while (disposers.length > 0) {
      await disposers.pop()?.();
    }
  });

  async function setupHostWithPlugins() {
    const dataDir = mkdtempSync(join(tmpdir(), "qj-qp-data-"));
    const workspaceDir = mkdtempSync(join(tmpdir(), "qj-qp-ws-"));
    disposers.push(() => {
      rmSync(dataDir, { recursive: true, force: true });
      rmSync(workspaceDir, { recursive: true, force: true });
    });

    const rpcHandlers = new Map<string, RpcHandler>();
    class TestRpcService extends Service implements RpcService {
      static provide = "rpc";
      constructor(ctx: Context) {
        super(ctx, "rpc");
      }
      method(name: string, handler: RpcHandler): () => void {
        rpcHandlers.set(name, handler);
        return () => void rpcHandlers.delete(name);
      }
      around(): () => void { return () => undefined; }
      methods(): string[] {
        return ["initialize", ...rpcHandlers.keys()];
      }
      broadcast(): void {}
    }

    const host = createHost({
      version: "0.0.0-test",
      dataDir,
      plugins: [...corePlugins(), [AgentLoop], [Permissions, {}], [TestRpcService]],
    });
    await host.start();

    for (const toolName of ["read", "write", "edit", "bash"]) {
      host.ctx.tools.register({
        name: toolName,
        description: toolName,
        readOnly: toolName === "read",
        parameters: { type: "object" },
        execute: () => textOutput(`${toolName} executed`),
      });
    }

    const manager = new PluginManager(host.ctx, {
      dataDir,
      version: "0.0.0-test",
      bundledPluginsDirs: [PLUGINS_ROOT],
    });
    disposers.push(async () => {
      await manager.dispose();
      await host.stop();
    });

    await manager.sync();
    return { host, manager, rpcHandlers, dataDir, workspaceDir };
  }

  it("executes question tool end-to-end (single-select, multi-select, recommended strip, history & rewind)", async () => {
    const { host, rpcHandlers, workspaceDir } = await setupHostWithPlugins();
    const session = host.ctx.sessions.create({ cwd: workspaceDir });
    const env = (): ToolEnv => ({
      sessionId: session.id,
      cwd: workspaceDir,
      signal: new AbortController().signal,
    });

    // 1. Verify system prompt guidance is injected when question tool is active
    const sysPrompt = await host.ctx.systemPrompt.build({
      sessionId: session.id,
      cwd: workspaceDir,
      model: { provider: "p", model: "m" },
      tools: host.ctx.tools.schemas(session.id),
    });
    expect(sysPrompt).toContain("Structured User Questions (`question`)");

    // 2. Attach simulated client UI answering multi-question (single + multi-select)
    let capturedEnvelopeRaw = "";
    const detachUi = host.ctx.ui.attach({
      request: ({ requestId, request }) => {
        if (request.kind === "input" && request.placeholder === QUESTION_PLACEHOLDER) {
          capturedEnvelopeRaw = request.title;
          const parsed = readQuestionEnvelope({
            method: "input",
            title: request.title,
            placeholder: request.placeholder,
          });
          expect(parsed?.questions).toHaveLength(2);
          expect(parsed?.questions[0]?.options?.[0]).toMatchObject({
            label: "SQLite FTS5",
            recommended: true,
          });
          expect(parsed?.questions[1]?.multiple).toBe(true);

          queueMicrotask(() => {
            host.ctx.ui.respond(
              requestId,
              serializeQuestionResponse([
                {
                  id: "storage",
                  type: "select",
                  value: "SQLite FTS5",
                  label: "SQLite FTS5",
                },
                {
                  id: "platforms",
                  type: "select",
                  value: ["win", "mac"],
                  values: ["win", "mac"],
                  labels: ["Windows", "macOS"],
                },
              ]),
            );
          });
        }
      },
      cancel: () => {},
      notify: () => {},
    });
    disposers.push(detachUi);

    // Works even in Plan / read-only mode because question is readOnly: true!
    host.ctx.permissions.set(session, { agentMode: "plan" });

    const preRewindSeq = session.lastSeq;
    const output = await host.ctx.tools.execute(
      {
        id: "q-call-1",
        name: "question",
        args: {
          title: "技术栈确认",
          questions: [
            {
              id: "storage",
              header: "存储方案",
              question: "索引数据库使用哪种方案？",
              options: ["(Recommended) SQLite FTS5", "内存索引"],
            },
            {
              id: "platforms",
              header: "目标平台",
              question: "需要支持哪些桌面平台？",
              multiple: true,
              options: [
                { label: "Windows", value: "win", recommended: true },
                { label: "macOS", value: "mac" },
                { label: "Linux", value: "linux" },
              ],
            },
          ],
        },
      },
      env(),
    );

    expect(output.isError).not.toBe(true);
    expect(capturedEnvelopeRaw).toContain("__qianjiQuestion");
    const resultJson = JSON.parse((output.content[0] as { text: string }).text) as {
      status: string;
      answers: Array<{ id: string; answer: unknown; display: string }>;
    };
    expect(resultJson.status).toBe("answered");
    expect(resultJson.answers[0]).toMatchObject({ id: "storage", answer: "SQLite FTS5", display: "SQLite FTS5" });
    expect(resultJson.answers[1]).toMatchObject({
      id: "platforms",
      answer: ["win", "mac"],
      display: "Windows、macOS",
    });

    // 3. Verify `question.history` RPC & `/question` command, then rewind branch isolation
    const rpcCtx = { signal: new AbortController().signal, notify: () => {} };
    const histRes = (await rpcHandlers.get("question.history")?.({ sessionId: session.id }, rpcCtx)) as {
      records: Array<{ title?: string; status: string }>;
    };
    expect(histRes.records).toHaveLength(1);
    expect(histRes.records[0]?.title).toBe("技术栈确认");

    const cmdOut = await host.ctx.commands.run("question", "history", env());
    expect(cmdOut?.output).toContain("技术栈确认");
    expect(cmdOut?.output).toContain("Windows、macOS");

    session.append("rewind", { toSeq: preRewindSeq });
    const afterRewindHist = (await rpcHandlers.get("question.history")?.({ sessionId: session.id }, rpcCtx)) as {
      records: unknown[];
    };
    expect(afterRewindHist.records).toHaveLength(0);
  });

  it("enforces 4-way permission approvals, compound shell safety, hard caps, and request_permission mode elevation", async () => {
    const { host, manager, rpcHandlers, workspaceDir } = await setupHostWithPlugins();
    const session = host.ctx.sessions.create({ cwd: workspaceDir });
    const env = (): ToolEnv => ({
      sessionId: session.id,
      cwd: workspaceDir,
      signal: new AbortController().signal,
    });

    const promptsSeen: string[] = [];
    let nextDecision = serializePermissionResponse({ decision: "allow_once" });

    const detachUi = host.ctx.ui.attach({
      request: ({ requestId, request }) => {
        if (request.kind === "input" && request.placeholder === PERMISSION_PLACEHOLDER) {
          const envParsed = parsePermissionEnvelopeFromRequest({
            method: "input",
            title: request.title,
            placeholder: request.placeholder,
          });
          promptsSeen.push(envParsed?.title ?? "unknown");
          queueMicrotask(() => host.ctx.ui.respond(requestId, nextDecision));
        } else if (request.kind === "confirm") {
          promptsSeen.push(`fallback:${request.title}`);
          queueMicrotask(() => host.ctx.ui.respond(requestId, true));
        }
      },
      cancel: () => {},
      notify: () => {},
    });
    disposers.push(detachUi);

    // 1. Deny with custom user feedback -> returned directly in Denied message!
    nextDecision = serializePermissionResponse({
      decision: "deny",
      feedback: "不要运行全量构建，请只运行 npm test",
    });
    const deniedBash = await host.ctx.tools.execute(
      { id: "p1", name: "bash", args: { command: "npm run build" } },
      env(),
    );
    expect(deniedBash.isError).toBe(true);
    expect((deniedBash.content[0] as { text: string }).text).toContain("不要运行全量构建，请只运行 npm test");
    expect(promptsSeen).toEqual(["允许执行命令？"]);

    // 2. Allow for session (`allow_session`) on `npm run test`
    promptsSeen.length = 0;
    nextDecision = serializePermissionResponse({ decision: "allow_session" });
    const testRun1 = await host.ctx.tools.execute(
      { id: "p2", name: "bash", args: { command: "npm run test -- --run" } },
      env(),
    );
    expect(testRun1.isError).not.toBe(true);
    expect(promptsSeen).toHaveLength(1);

    // Subsequent `npm run test` in the same session skips prompt automatically!
    promptsSeen.length = 0;
    const testRun2 = await host.ctx.tools.execute(
      { id: "p3", name: "bash", args: { command: "npm run test packages/permissions" } },
      env(),
    );
    expect(testRun2.isError).not.toBe(true);
    expect(promptsSeen).toHaveLength(0);

    // Different npm script (`npm run deploy`) is NOT auto-approved by `npm run test`!
    nextDecision = serializePermissionResponse({ decision: "deny" });
    const deployRun = await host.ctx.tools.execute(
      { id: "p4", name: "bash", args: { command: "npm run deploy" } },
      env(),
    );
    expect(deployRun.isError).toBe(true);
    expect(promptsSeen).toHaveLength(1);

    // Compound command injection (`npm run test && rm -rf dist`) is NOT auto-approved!
    promptsSeen.length = 0;
    const compoundHazard = await host.ctx.tools.execute(
      { id: "p5", name: "bash", args: { command: "npm run test && rm -rf dist" } },
      env(),
    );
    expect(compoundHazard.isError).toBe(true);
    expect(promptsSeen).toHaveLength(1);

    // Hard caps (self-kill & force-push) STILL hard-block ahead of everything!
    promptsSeen.length = 0;
    const selfKill = await host.ctx.tools.execute(
      { id: "p6", name: "bash", args: { command: "taskkill /F /IM qianji.exe" } },
      env(),
    );
    expect(selfKill.isError).toBe(true);
    expect(promptsSeen).toHaveLength(0);

    // 3. Proactive `request_permission` from Plan mode -> elevates session to agent + workspace-write!
    host.ctx.permissions.set(session, { agentMode: "plan", permission: "ask" });
    expect(host.ctx.permissions.modes(session).effective).toBe("read-only");

    nextDecision = serializePermissionResponse({ decision: "allow_once" });
    const elevateRes = await host.ctx.tools.execute(
      {
        id: "p7",
        name: "request_permission",
        args: {
          scope: "mode",
          requestedAgentMode: "agent",
          requestedPermission: "workspace-write",
          reason: "方案已对齐，申请切入执行模式修改代码",
        },
      },
      env(),
    );
    expect(elevateRes.isError).not.toBe(true);
    expect(host.ctx.permissions.modes(session)).toEqual({
      agentMode: "agent",
      permission: "workspace-write",
      effective: "workspace-write",
    });

    // 4. Inspect & revoke grants via RPC and `/permission` command
    const rpcCtx = { signal: new AbortController().signal, notify: () => {} };
    const inspect1 = (await rpcHandlers.get("permissionPlugin.inspect")?.(
      { sessionId: session.id },
      rpcCtx,
    )) as { sessionGrants: Array<{ id: string; label: string }> };
    expect(inspect1.sessionGrants).toHaveLength(1);
    expect(inspect1.sessionGrants[0]?.label).toContain("npm run test");

    const statusCmd = await host.ctx.commands.run("permission", "status", env());
    expect(statusCmd?.output).toContain("workspace-write");
    expect(statusCmd?.output).toContain("npm run test");

    await host.ctx.commands.run("permission", "clear", env());
    const inspect2 = (await rpcHandlers.get("permissionPlugin.inspect")?.(
      { sessionId: session.id },
      rpcCtx,
    )) as { sessionGrants: unknown[] };
    expect(inspect2.sessionGrants).toHaveLength(0);

    // 5. Disabling `permission` plugin cleanly restores default `ctx.ui.confirm` fallback
    await manager.setEnabled("permission", false);
    promptsSeen.length = 0;
    const fallbackBash = await host.ctx.tools.execute(
      { id: "p8", name: "bash", args: { command: "echo hi" } },
      env(),
    );
    expect(fallbackBash.isError).not.toBe(true);
    expect(promptsSeen).toEqual(["fallback:允许执行命令？"]);
  });

  it("validates command prefix & compound rule matchers and notification envelope headlines", () => {
    expect(deriveCommandPrefix("npm run lint --fix")).toBe("npm run lint");
    expect(deriveCommandPrefix("git -C packages/host diff --stat")).toBe("git -C packages/host diff");
    expect(deriveCommandPrefix("npm test && rm -rf /")).toBeNull();
    expect(deriveCommandPrefix("echo secret > out.txt")).toBeNull();

    const grants = [
      { toolPattern: "bash|powershell", commandPrefix: "git status", label: "git status" },
      { toolPattern: "bash|powershell", commandPrefix: "git diff", label: "git diff" },
    ];
    expect(matchesGrantRules(grants, "bash", { command: "git status && git diff HEAD" }, "/repo")).toBeDefined();
    expect(matchesGrantRules(grants, "bash", { command: "git status && git clean -fd" }, "/repo")).toBeUndefined();
    expect(matchesGrantRules(grants, "bash", { command: "git diff > patch.diff" }, "/repo")).toBeUndefined();

    // Notification headlines & kinds
    const qEnv = normalizeQuestionnaireInput({ question: "选择目标环境？", options: ["Staging", "Prod"] });
    expect(qEnv).not.toBeNull();
    if (qEnv) {
      const qSerialized = serializeQuestionEnvelope(qEnv);
      expect(headlineForUiRequest("input", qSerialized, QUESTION_PLACEHOLDER)).toBe("选择目标环境？");
      const qPlan = uiRequestNotification(
        "rt-1",
        { type: "extension_ui_request", id: "r1", method: "input", title: qSerialized, placeholder: QUESTION_PLACEHOLDER },
        { cwd: "/repo", sessionFile: "harness:s1" },
        false,
      );
      expect(qPlan?.draft.kind).toBe("question");
      expect(qPlan?.draft.title).toBe("选择目标环境？");
    }

    const pSerialized = serializePermissionEnvelope({
      source: "tool_guard",
      title: "允许执行命令？",
      message: "npm test",
      riskLevel: "low",
      riskLabel: "低风险",
      showRiskBadge: true,
      allowSessionOption: true,
      allowAlwaysOption: true,
      allowDenyFeedback: true,
    });
    expect(headlineForUiRequest("input", pSerialized, PERMISSION_PLACEHOLDER)).toBe("允许执行命令？");
    const pPlan = uiRequestNotification(
      "rt-1",
      { type: "extension_ui_request", id: "r2", method: "input", title: pSerialized, placeholder: PERMISSION_PLACEHOLDER },
      { cwd: "/repo", sessionFile: "harness:s1" },
      true,
    );
    expect(pPlan?.draft.kind).toBe("approval");
    expect(pPlan?.draft.title).toBe("允许执行命令？");
  });

  it("mounts question & permission client plugins into SlotRegistry and renders approval & toolCall cards cleanly", async () => {
    const restoreDom = installMockDom();
    disposers.push(restoreDom);

    const slotRegistry = new SlotRegistry();
    const clientRoot = new Context();
    await clientRoot.plugin(ClientSlotsService, slotRegistry);
    await clientRoot.plugin(ClientStylesService);
    disposers.push(() => void clientRoot.fiber.dispose());
    disposers.push(() => slotRegistry.dispose());

    await clientRoot.plugin(questionClient);
    await clientRoot.plugin(permissionClient);

    // Verify chain election on conversation.approvalDialog
    const qEnvelope = normalizeQuestionnaireInput({
      title: "架构偏好",
      questions: [
        {
          id: "q1",
          header: "数据库",
          question: "使用哪种本地数据库？",
          multiple: true,
          options: [{ label: "SQLite", value: "sqlite", recommended: true }, { label: "DuckDB", value: "duckdb" }],
        },
      ],
    });
    expect(qEnvelope).not.toBeNull();
    if (!qEnvelope) throw new Error("expected normalized question envelope");
    const qReq = {
      type: "extension_ui_request" as const,
      id: "req-q-1",
      method: "input" as const,
      title: serializeQuestionEnvelope(qEnvelope),
      placeholder: QUESTION_PLACEHOLDER,
    };

    const qApprovalHtml = renderToStaticMarkup(
      createElement(
        SessionArea,
        { sessionId: "sess-ui-1" },
        createElement(SlotHost, {
          slotKey: "conversation.approvalDialog",
          kind: "chain",
          scope: "session",
          registry: slotRegistry,
          props: {
            cwd: "/demo",
            sessionFile: "harness:sess-ui-1",
            request: qReq,
            onAnswer: () => {},
          },
        }),
      ),
    );
    expect(qApprovalHtml).toContain("架构偏好");
    expect(qApprovalHtml).toContain("使用哪种本地数据库？");
    expect(qApprovalHtml).toContain("可多选");
    expect(qApprovalHtml).toContain("推荐");

    const pReq = {
      type: "extension_ui_request" as const,
      id: "req-p-1",
      method: "input" as const,
      title: serializePermissionEnvelope({
        source: "tool_guard",
        title: "允许修改文件？",
        message: "edit: src/app.ts\n```diff\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2;\n```",
        toolName: "edit",
        targetPath: "src/app.ts",
        riskLevel: "medium",
        riskLabel: "常规变更 · 文件写入",
        showRiskBadge: true,
        suggestedGrant: { toolPattern: "write|edit", pathPrefix: "src", label: "src/ 目录文件编辑" },
        allowSessionOption: true,
        allowAlwaysOption: true,
        allowDenyFeedback: true,
      }),
      placeholder: PERMISSION_PLACEHOLDER,
    };

    const pApprovalHtml = renderToStaticMarkup(
      createElement(
        SessionArea,
        { sessionId: "sess-ui-1" },
        createElement(SlotHost, {
          slotKey: "conversation.approvalDialog",
          kind: "chain",
          scope: "session",
          registry: slotRegistry,
          props: {
            cwd: "/demo",
            sessionFile: "harness:sess-ui-1",
            request: pReq,
            onAnswer: () => {},
          },
        }),
      ),
    );
    expect(pApprovalHtml).toContain("允许修改文件？");
    expect(pApprovalHtml).toContain("本会话允许");
    expect(pApprovalHtml).toContain("始终允许");
    expect(pApprovalHtml).toContain("附言说明");
    expect(pApprovalHtml).toContain("+const a = 2;");

    // Verify keyed conversation.toolCall cards
    const qToolHtml = renderToStaticMarkup(
      createElement(
        SessionArea,
        { sessionId: "sess-ui-1" },
        createElement(SlotHost, {
          slotKey: "conversation.toolCall",
          kind: "keyed",
          scope: "session",
          routeKey: "question",
          registry: slotRegistry,
          props: {
            call: {
              id: "tc-1",
              name: "question",
              args: { question: "部署区域？" },
              result: JSON.stringify({
                status: "answered",
                answers: [{ id: "q1", question: "部署区域？", answer: "ap-east", display: "亚太东部" }],
              }),
            },
            state: "ok",
          },
        }),
      ),
    );
    expect(qToolHtml).toContain("部署区域？");
    expect(qToolHtml).toContain("亚太东部");
    expect(QuestionApprovalCard).toBeDefined();
    expect(QuestionToolCallCard).toBeDefined();
    expect(PermissionApprovalCard).toBeDefined();
    expect(PermissionToolCallCard).toBeDefined();
  });

  it("handles interactive focus, Enter-on-Deny safety, double-submit guard, question prefill, and ExtensionDialog fallbacks", async () => {
    class TestEvent {
      readonly type: string;
      readonly bubbles: boolean;
      readonly cancelable: boolean;
      readonly key: string;
      readonly altKey = false;
      readonly ctrlKey = false;
      readonly metaKey = false;
      readonly shiftKey = false;
      readonly isComposing = false;
      target: TestNode | null = null;
      currentTarget: TestNode | null = null;
      defaultPrevented = false;
      propagationStopped = false;
      eventPhase = 0;

      constructor(type: string, init: { bubbles?: boolean; cancelable?: boolean; key?: string } = {}) {
        this.type = type;
        this.bubbles = init.bubbles ?? true;
        this.cancelable = init.cancelable ?? true;
        this.key = init.key ?? "";
      }
      preventDefault(): void {
        if (this.cancelable) this.defaultPrevented = true;
      }
      stopPropagation(): void {
        this.propagationStopped = true;
      }
      stopImmediatePropagation(): void {
        this.propagationStopped = true;
      }
    }

    class TestNode {
      readonly nodeType: number;
      readonly nodeName: string;
      ownerDocument: TestDocument | null;
      parentNode: TestNode | null = null;
      readonly childNodes: TestNode[] = [];
      private readonly listeners = new Map<string, Array<{ fn: (e: TestEvent) => void; capture: boolean }>>();
      protected textValue = "";

      constructor(nodeType: number, nodeName: string, doc: TestDocument | null) {
        this.nodeType = nodeType;
        this.nodeName = nodeName;
        this.ownerDocument = doc;
      }
      get parentElement(): TestElement | null {
        return this.parentNode instanceof TestElement ? this.parentNode : null;
      }
      get firstChild(): TestNode | null {
        return this.childNodes[0] ?? null;
      }
      get lastChild(): TestNode | null {
        return this.childNodes[this.childNodes.length - 1] ?? null;
      }
      get nextSibling(): TestNode | null {
        const idx = this.parentNode?.childNodes.indexOf(this) ?? -1;
        return idx >= 0 ? (this.parentNode?.childNodes[idx + 1] ?? null) : null;
      }
      get nodeValue(): string | null {
        return this.nodeType === 3 || this.nodeType === 8 ? this.textValue : null;
      }
      set nodeValue(val: string | null) {
        this.textValue = val ?? "";
      }
      get data(): string {
        return this.textValue;
      }
      set data(val: string) {
        this.textValue = val;
      }
      get textContent(): string {
        if (this.nodeType === 3) return this.textValue;
        if (this.nodeType === 8) return "";
        return this.childNodes.map((c) => c.textContent).join("");
      }
      set textContent(val: string) {
        if (this.nodeType === 3 || this.nodeType === 8) {
          this.textValue = val;
          return;
        }
        for (const c of [...this.childNodes]) this.removeChild(c);
        if (val !== "" && this.ownerDocument !== null) {
          this.appendChild(this.ownerDocument.createTextNode(val));
        }
      }
      contains(other: TestNode | null): boolean {
        let cur: TestNode | null = other;
        while (cur !== null) {
          if (cur === this) return true;
          cur = cur.parentNode;
        }
        return false;
      }
      appendChild<T extends TestNode>(child: T): T {
        if (child.parentNode !== null) child.parentNode.removeChild(child);
        child.parentNode = this;
        this.childNodes.push(child);
        return child;
      }
      insertBefore<T extends TestNode>(child: T, refNode: TestNode | null): T {
        if (refNode === null) return this.appendChild(child);
        if (child.parentNode !== null) child.parentNode.removeChild(child);
        const idx = this.childNodes.indexOf(refNode);
        if (idx < 0) return this.appendChild(child);
        child.parentNode = this;
        this.childNodes.splice(idx, 0, child);
        return child;
      }
      removeChild<T extends TestNode>(child: T): T {
        const idx = this.childNodes.indexOf(child);
        if (idx >= 0) {
          this.childNodes.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      }
      addEventListener(type: string, fn: ((e: TestEvent) => void) | null, opts?: boolean | { capture?: boolean }): void {
        if (!fn) return;
        const capture = typeof opts === "boolean" ? opts : (opts?.capture ?? false);
        const list = this.listeners.get(type) ?? [];
        if (!list.some((item) => item.fn === fn && item.capture === capture)) {
          list.push({ fn, capture });
          this.listeners.set(type, list);
        }
      }
      removeEventListener(type: string, fn: ((e: TestEvent) => void) | null, opts?: boolean | { capture?: boolean }): void {
        if (!fn) return;
        const capture = typeof opts === "boolean" ? opts : (opts?.capture ?? false);
        const list = this.listeners.get(type);
        if (list) this.listeners.set(type, list.filter((item) => item.fn !== fn || item.capture !== capture));
      }
      invoke(event: TestEvent, capture: boolean): void {
        for (const item of [...(this.listeners.get(event.type) ?? [])]) {
          if (item.capture === capture) {
            event.currentTarget = this;
            item.fn(event);
          }
        }
      }
      dispatchEvent(event: TestEvent): boolean {
        event.target = this;
        const path: TestNode[] = [this];
        for (let cur = this.parentNode; cur !== null; cur = cur.parentNode) path.push(cur);
        if (this.ownerDocument !== null && path[path.length - 1] !== this.ownerDocument) path.push(this.ownerDocument);
        event.eventPhase = 1;
        for (let i = path.length - 1; i > 0; i -= 1) {
          if (event.propagationStopped) return !event.defaultPrevented;
          path[i]?.invoke(event, true);
        }
        if (!event.propagationStopped) {
          event.eventPhase = 2;
          this.invoke(event, true);
          if (!event.propagationStopped) this.invoke(event, false);
        }
        if (event.bubbles) {
          event.eventPhase = 3;
          for (let i = 1; i < path.length; i += 1) {
            if (event.propagationStopped) break;
            path[i]?.invoke(event, false);
          }
        }
        return !event.defaultPrevented;
      }
    }

    class TestElement extends TestNode {
      readonly tagName: string;
      readonly attributes = new Map<string, string>();
      readonly style: Record<string, unknown> = { setProperty: () => undefined, removeProperty: () => undefined };
      readonly dataset: Record<string, string> = {};
      disabled = false;
      tabIndex = 0;
      isContentEditable = false;
      onclick: unknown = null;
      onkeydown: unknown = null;
      oninput: unknown = null;
      onchange: unknown = null;

      constructor(tag: string, doc: TestDocument) {
        super(1, tag.toUpperCase(), doc);
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this.attributes.get("class") ?? "";
      }
      set className(val: string) {
        this.attributes.set("class", val);
      }
      setAttribute(k: string, v: string): void {
        this.attributes.set(k.toLowerCase(), String(v));
      }
      getAttribute(k: string): string | null {
        return this.attributes.get(k.toLowerCase()) ?? null;
      }
      removeAttribute(k: string): void {
        this.attributes.delete(k.toLowerCase());
      }
      hasAttribute(k: string): boolean {
        return this.attributes.has(k.toLowerCase());
      }
      focus(): void {
        if (this.ownerDocument !== null) this.ownerDocument.activeElement = this;
      }
      querySelector(selector: string): TestElement | null {
        if (selector !== '[aria-checked="true"]') throw new Error(`Unsupported selector ${selector}`);
        return this.findOne((el) => el !== this && el.getAttribute("aria-checked") === "true") ?? null;
      }
      scrollIntoView(): void {} // Real viewport visibility is covered in e2e/question.spec.ts.
      closest(selector: string): TestElement | null {
        const classes = selector
          .split(",")
          .map((part) => part.trim())
          .filter((part) => part.startsWith("."))
          .map((part) => part.slice(1));
        const matches = (el: TestElement) => {
          const own = el.className.split(/\s+/);
          return classes.some((cls) => own.includes(cls));
        };
        if (matches(this)) return this;
        let cur = this.parentElement;
        while (cur !== null) {
          if (matches(cur)) return cur;
          cur = cur.parentElement;
        }
        return null;
      }
      attachEvent(): void {}
      detachEvent(): void {}
      findAll(predicate: (el: TestElement) => boolean): TestElement[] {
        const out: TestElement[] = [];
        const walk = (n: TestNode) => {
          if (n instanceof TestElement && predicate(n)) out.push(n);
          for (const c of n.childNodes) walk(c);
        };
        walk(this);
        return out;
      }
      findOne(predicate: (el: TestElement) => boolean): TestElement | undefined {
        return this.findAll(predicate)[0];
      }
    }

    class TestButtonElement extends TestElement {
      type = "button";
      constructor(doc: TestDocument) {
        super("button", doc);
      }
    }

    class TestInputElement extends TestElement {
      private _value = "";
      type = "text";
      constructor(doc: TestDocument) {
        super("input", doc);
      }
      get value(): string {
        return this._value;
      }
      set value(next: string) {
        this._value = String(next);
      }
    }

    class TestTextareaElement extends TestElement {
      private _value = "";
      constructor(doc: TestDocument) {
        super("textarea", doc);
      }
      get value(): string {
        return this._value;
      }
      set value(next: string) {
        this._value = String(next);
      }
    }

    class TestDocument extends TestNode {
      readonly body: TestElement;
      readonly documentElement: TestElement;
      readonly defaultView: Record<string, unknown>;
      activeElement: TestElement | null = null;
      constructor(view: Record<string, unknown>) {
        super(9, "#document", null);
        this.ownerDocument = this;
        this.defaultView = view;
        this.documentElement = new TestElement("html", this);
        this.body = new TestElement("body", this);
        this.documentElement.appendChild(this.body);
        this.appendChild(this.documentElement);
      }
      createElement(tag: string): TestElement {
        const lower = tag.toLowerCase();
        if (lower === "button") return new TestButtonElement(this);
        if (lower === "input") return new TestInputElement(this);
        if (lower === "textarea") return new TestTextareaElement(this);
        return new TestElement(tag, this);
      }
      createElementNS(_ns: string, tag: string): TestElement {
        return new TestElement(tag, this);
      }
      createTextNode(text: string): TestNode {
        const n = new TestNode(3, "#text", this);
        n.nodeValue = text;
        return n;
      }
      createComment(text: string): TestNode {
        const n = new TestNode(8, "#comment", this);
        n.nodeValue = text;
        return n;
      }
    }

    class TestIframeElement extends TestElement {}

    const view: Record<string, unknown> = {
      navigator: { userAgent: "node" },
      HTMLElement: TestElement,
      HTMLButtonElement: TestButtonElement,
      HTMLInputElement: TestInputElement,
      HTMLTextAreaElement: TestTextareaElement,
      HTMLIFrameElement: TestIframeElement,
      Element: TestElement,
      Node: TestNode,
      Event: TestEvent,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };
    const doc = new TestDocument(view);
    view.document = doc;
    const container = doc.createElement("div");
    doc.body.appendChild(container);

    const saved = new Map<string, unknown>();
    const globalsToSet: Record<string, unknown> = {
      IS_REACT_ACT_ENVIRONMENT: true,
      window: view,
      document: doc,
      HTMLElement: TestElement,
      HTMLButtonElement: TestButtonElement,
      HTMLInputElement: TestInputElement,
      HTMLTextAreaElement: TestTextareaElement,
      HTMLIFrameElement: TestIframeElement,
      Element: TestElement,
      Node: TestNode,
      Event: TestEvent,
    };
    for (const [k, v] of Object.entries(globalsToSet)) {
      saved.set(k, (globalThis as Record<string, unknown>)[k]);
      (globalThis as Record<string, unknown>)[k] = v;
    }

    let root: Root | null = null;
    disposers.push(async () => {
      if (root !== null) {
        const toUnmount = root;
        root = null;
        await act(async () => {
          toUnmount.unmount();
        });
      }
      for (const [k, v] of saved.entries()) {
        if (v === undefined) delete (globalThis as Record<string, unknown>)[k];
        else (globalThis as Record<string, unknown>)[k] = v;
      }
    });

    root = createRoot(container as unknown as HTMLElement);
    const renderNode = async (node: ReturnType<typeof createElement>) => {
      await act(async () => {
        root?.render(node);
      });
    };
    const fire = async (el: TestElement | undefined, ev: TestEvent) => {
      await act(async () => {
        el?.dispatchEvent(ev);
      });
    };

    // 1. PermissionApprovalCard: Enter on "拒绝" button MUST NOT trigger allow_once; double-click fires once
    const permAnswers: Array<{ id: string; value: unknown }> = [];
    const permRequest = {
      type: "extension_ui_request" as const,
      id: "perm-int-1",
      method: "input" as const,
      title: serializePermissionEnvelope({
        source: "tool_guard",
        title: "允许执行命令？",
        message: "rm -rf ./tmp",
        toolName: "bash",
        riskLevel: "high",
        riskLabel: "高风险 · 终端命令",
        showRiskBadge: true,
        allowSessionOption: true,
        allowAlwaysOption: true,
        allowDenyFeedback: true,
      }),
      placeholder: PERMISSION_PLACEHOLDER,
    };

    await renderNode(
      createElement(PermissionApprovalCard, {
        cwd: "/demo",
        sessionFile: "harness:s1",
        request: permRequest,
        onAnswer: (id: string, value: unknown) => permAnswers.push({ id, value }),
        ctx: {} as never,
        scope: { scope: "session" as const, sessionId: "s1", scopeKey: "session:s1" },
        sessionId: "s1",
        store: undefined,
        selected: parsePermissionEnvelopeFromRequest(permRequest) as never,
        renderSlot: () => null,
        renderSlotChain: () => null,
        renderFactory: () => null,
      }),
    );

    // Pinned body + footer layout exists and primary button receives mount focus
    expect(container.findOne((el) => el.className.includes("qj-perm-body"))).toBeDefined();
    expect(container.findOne((el) => el.className.includes("qj-perm-footer"))).toBeDefined();
    expect(doc.activeElement?.textContent).toContain("仅允许这次");

    // Pressing Enter while focused on "拒绝" button must NOT fire card-level allow_once
    const denyBtn = container.findOne((el) => el.tagName === "BUTTON" && el.textContent.includes("拒绝"));
    expect(denyBtn).toBeDefined();
    denyBtn?.focus();
    await fire(denyBtn, new TestEvent("keydown", { key: "Enter" }));
    expect(permAnswers).toHaveLength(0);

    // Pressing Enter directly on <section> approves once, and second press is ignored (double-submit guard)
    const permCard = container.findOne((el) => el.className.includes("qj-perm-card"));
    await fire(permCard, new TestEvent("keydown", { key: "Enter" }));
    await fire(permCard, new TestEvent("keydown", { key: "Enter" }));
    expect(permAnswers).toHaveLength(1);
    expect(JSON.parse((permAnswers[0]?.value as { value: string }).value)).toMatchObject({ decision: "allow_once" });

    // 2. QuestionApprovalCard: prefill enables submit immediately & 1+Enter works on select
    const prefillEnv = readQuestionEnvelope({
      method: "input",
      title: serializeQuestionEnvelope({
        questions: [
          { id: "branch", type: "input", question: "目标分支名？", prefill: "feat/permission-fix" },
        ],
        review: false,
      }),
      placeholder: QUESTION_PLACEHOLDER,
    });
    expect(buildInitialQuestionAnswers(prefillEnv).branch?.value).toBe("feat/permission-fix");

    const qAnswers: Array<{ id: string; value: unknown }> = [];
    const qPrefillReq = {
      type: "extension_ui_request" as const,
      id: "q-prefill-1",
      method: "input" as const,
      title: serializeQuestionEnvelope({
        questions: [
          { id: "branch", type: "input", question: "目标分支名？", prefill: "feat/permission-fix" },
        ],
        review: false,
      }),
      placeholder: QUESTION_PLACEHOLDER,
    };
    await renderNode(
      createElement(QuestionApprovalCard, {
        cwd: "/demo",
        sessionFile: "harness:s1",
        request: qPrefillReq,
        onAnswer: (id: string, value: unknown) => qAnswers.push({ id, value }),
        ctx: {} as never,
        scope: { scope: "session" as const, sessionId: "s1", scopeKey: "session:s1" },
        sessionId: "s1",
        store: undefined,
        selected: prefillEnv as never,
        renderSlot: () => null,
        renderSlotChain: () => null,
        renderFactory: () => null,
      }),
    );
    const submitPrefillBtn = container.findOne((el) => el.tagName === "BUTTON" && el.textContent.includes("提交回答"));
    expect(submitPrefillBtn?.disabled).toBe(false);
    await fire(submitPrefillBtn, new TestEvent("click"));
    await fire(submitPrefillBtn, new TestEvent("click"));
    expect(qAnswers).toHaveLength(1);
    expect(JSON.parse((qAnswers[0]?.value as { value: string }).value).answers[0]?.value).toBe("feat/permission-fix");

    // Select question: press "1" then "Enter" submits directly
    const qSelectAnswers: Array<{ id: string; value: unknown }> = [];
    const qSelectReq = {
      type: "extension_ui_request" as const,
      id: "q-select-1",
      method: "input" as const,
      title: serializeQuestionEnvelope({
        questions: [
          {
            id: "db",
            type: "select",
            question: "数据库引擎？",
            options: [{ label: "SQLite", value: "sqlite", recommended: true }, { label: "Postgres", value: "pg" }],
          },
        ],
        review: false,
      }),
      placeholder: QUESTION_PLACEHOLDER,
    };
    await renderNode(
      createElement(QuestionApprovalCard, {
        cwd: "/demo",
        sessionFile: "harness:s1",
        request: qSelectReq,
        onAnswer: (id: string, value: unknown) => qSelectAnswers.push({ id, value }),
        ctx: {} as never,
        scope: { scope: "session" as const, sessionId: "s1", scopeKey: "session:s1" },
        sessionId: "s1",
        store: undefined,
        selected: readQuestionEnvelope(qSelectReq) as never,
        renderSlot: () => null,
        renderSlotChain: () => null,
        renderFactory: () => null,
      }),
    );
    const qCard = container.findOne((el) => el.className.includes("qj-question-card"));
    expect(container.findOne((el) => el.className.includes("qj-question-body"))).toBeDefined();
    await fire(qCard, new TestEvent("keydown", { key: "1" }));
    await fire(qCard, new TestEvent("keydown", { key: "Enter" }));
    expect(qSelectAnswers).toHaveLength(1);
    expect(JSON.parse((qSelectAnswers[0]?.value as { value: string }).value).answers[0]?.value).toBe("sqlite");

    // 3. ExtensionDialog fallback: renders __qianjiPermission with buttons (no raw JSON / input)
    const fallbackPermAnswers: unknown[] = [];
    await renderNode(
      createElement(ExtensionDialog, {
        request: permRequest,
        onAnswer: (res) => fallbackPermAnswers.push(res),
      }),
    );
    expect(container.textContent).toContain("允许执行命令？");
    expect(container.textContent).not.toContain("__qianjiPermission");
    const fallbackSessionBtn = container.findOne((el) => el.tagName === "BUTTON" && el.textContent.includes("本会话允许"));
    expect(fallbackSessionBtn).toBeDefined();
    await fire(fallbackSessionBtn, new TestEvent("click"));
    expect(fallbackPermAnswers).toHaveLength(1);
    expect(JSON.parse((fallbackPermAnswers[0] as { value: string }).value)).toMatchObject({
      decision: "allow_session",
    });

    // 4. ExtensionDialog fallback for __qianjiQuestion preserves multi-select state across parent re-renders
    const fallbackQAnswers: unknown[] = [];
    const multiQReq = {
      type: "extension_ui_request" as const,
      id: "fallback-q-1",
      method: "input" as const,
      title: serializeQuestionEnvelope({
        title: "平台确认",
        questions: [
          {
            id: "os",
            header: "系统",
            type: "select",
            multiple: true,
            question: "支持哪些平台？",
            options: [
              { label: "Windows", value: "win", recommended: true },
              { label: "macOS", value: "mac" },
            ],
          },
        ],
        review: false,
      }),
      placeholder: QUESTION_PLACEHOLDER,
    };
    await renderNode(
      createElement(ExtensionDialog, {
        request: { ...multiQReq },
        onAnswer: (res) => fallbackQAnswers.push(res),
      }),
    );
    const winOpt = container.findOne((el) => el.tagName === "BUTTON" && el.textContent.includes("Windows"));
    const macOpt = container.findOne((el) => el.tagName === "BUTTON" && el.textContent.includes("macOS"));
    await fire(winOpt, new TestEvent("click"));
    // Re-render parent with a fresh cloned request object (same id) — state MUST NOT wipe!
    await renderNode(
      createElement(ExtensionDialog, {
        request: { ...multiQReq },
        onAnswer: (res) => fallbackQAnswers.push(res),
      }),
    );
    await fire(macOpt, new TestEvent("click"));
    const fallbackSubmitBtn = container.findOne((el) => el.tagName === "BUTTON" && el.textContent.includes("提交回答"));
    expect(fallbackSubmitBtn?.disabled).toBe(false);
    await fire(fallbackSubmitBtn, new TestEvent("click"));
    expect(fallbackQAnswers).toHaveLength(1);
    const parsedMulti = JSON.parse((fallbackQAnswers[0] as { value: string }).value) as {
      answers: Array<{ id: string; value: string[] }>;
    };
    expect(parsedMulti.answers[0]).toMatchObject({ id: "os", value: ["win", "mac"] });
  });
});

describe("question answers", () => {
  it("answers a yes/no question with a boolean and a choice with its value", () => {
    expect(answerForOption({ id: "a", question: "继续？", type: "confirm" }, "yes", "是")).toEqual({
      id: "a", question: "继续？", type: "confirm", value: true, label: "是",
    });
    expect(answerForOption({ id: "a", question: "继续？", type: "confirm" }, "no", "否").value).toBe(false);
    expect(answerForOption({ id: "b", question: "选哪个", type: "select" }, "x", "X")).toEqual({
      id: "b", question: "选哪个", type: "select", value: "x", label: "X", wasCustom: false,
    });
    expect(answerForCustomText({ id: "b", question: "选哪个", type: "select" }, "自定义")).toEqual({
      id: "b", question: "选哪个", type: "select", value: "自定义", label: "自定义", wasCustom: true,
    });
  });
});

describe("hand-written question envelopes", () => {
  it("keeps numeric ids, questions, labels and values", () => {
    const title = JSON.stringify({
      __piDeckBatchAsk: 1,
      questions: [{ id: 7, question: 42, type: "select", options: [{ label: "A", value: 1 }, { label: 5 }] }],
    });
    expect(readQuestionEnvelope({ method: "input", title, placeholder: "__piDeckBatchAsk__" })?.questions).toEqual([
      {
        id: "7",
        question: "42",
        type: "select",
        options: [{ label: "A", value: "1" }, { label: "5", value: "5" }],
        allowOther: true,
      },
    ]);
  });
});
