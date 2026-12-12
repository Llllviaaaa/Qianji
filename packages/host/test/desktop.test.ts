/**
 * P5a: the desktop's settings as harness configuration,
 * secrets at rest, the control channel, and feature plugins built
 * from their configuration.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import { Credentials, LlmService, type LlmRequest } from "@qianji/llm";
import { buildRequestBody as buildAnthropicBody } from "@qianji/llm-anthropic";
import { buildRequestBody as buildGeminiBody } from "@qianji/llm-gemini";
import { buildRequestBody as buildOpenAiCompatBody } from "@qianji/llm-openai-compat";
import { buildRequestBody as buildOpenAiResponsesBody } from "@qianji/llm-openai-responses";
import { Sessions, sessionMarkdown, type SessionEvent } from "@qianji/session";
import { extractSessionSearchBody } from "@qianji/session-jsonl";
import { SystemPrompt } from "@qianji/system-prompt";
import { Tools, textOutput } from "@qianji/tools";
import { Ui } from "@qianji/ui";
import { builtinPluginDefinitions, featureEntries, withMcpSecrets } from "../src/agent-plugins.ts";
import { syncBotHarnessDesktopOverlay } from "../src/bot-host.ts";
import { applyDesktopMessage, importDesktopTasks, parseControlLine } from "../src/control.ts";
import { effortFromThinking, harnessFromDesktop, personalInstructions } from "../src/desktop-settings.ts";
import { defaultHarnessConfig, readEffectiveHarnessConfig, readHarnessConfig } from "../src/harness-config.ts";
import { PluginManager } from "../src/plugin-manager.ts";
import { readPluginsStore, updatePluginsStore } from "../src/plugin-store.ts";
import { readDefaultModel } from "../src/providers.ts";
import { fileSecretResolver, readSecretFile, writeSecretFile, type SecretCodec } from "../src/secrets.ts";
import { formatDroppedEvent, toUserContent } from "../src/sessions-rpc.ts";

let dir = "";
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Stands in for DPAPI: reversible, and plainly not the plaintext. */
const codec: SecretCodec = {
  protect: (data) => Buffer.from(data.map((byte) => byte ^ 0x5a)),
  unprotect: (data) => Buffer.from(data.map((byte) => byte ^ 0x5a)),
};

const desktopSettings = {
  provider: "deepseek",
  model: "deepseek-chat",
  thinkingLevel: "xhigh",
  permissionMode: "workspace-write",
  agentMode: "plan",
  alwaysConfirmShell: false,
  blockWriteOutsideWorkspace: true,
  allowForcePush: true,
  shellAllowPrefixes: "git status\n npm test ,",
  toolRules: [{ id: "r", enabled: true, toolPattern: "bash", action: "block", commandPrefix: "rm", pathPrefix: "" }],
  hooksEnabled: false,
  hooks: [{ id: "h" }],
  memoryEnabled: false,
  planTrackingEnabled: true,
  mcpEnabled: true,
  mcpConfirmTools: false,
  mcpServers: [{ id: "fs", name: "FS", enabled: true, transport: "stdio", command: "npx", args: [], cwd: "", env: {}, inheritEnvironment: false, url: "", headers: {}, trustedReadOnly: false }],
  subagentsEnabled: true,
  subagentMaxConcurrency: 9,
  browserEnabled: true,
  browserHeadless: false,
  browserProfileMode: "persistent",
  browserConfirmActions: true,
  browserExecutable: "",
  computerEnabled: false,
  computerConfirmActions: true,
  personality: "pragmatic",
  customInstructions: "  Answer in Chinese.  ",
};

describe("desktop settings", () => {
  it("map onto every harness.json section the way launch.rs maps them onto Pi", () => {
    const { config, defaultModel } = harnessFromDesktop({ settings: desktopSettings, configDir: "C:/cfg", executable: "C:/app/Pi Desktop.exe" });
    expect(defaultModel).toEqual({ provider: "deepseek", model: "deepseek-chat" });
    expect(config.permissions).toEqual({
      defaultPermission: "workspace-write",
      defaultAgentMode: "plan",
      alwaysConfirmShell: false,
      blockWriteOutsideWorkspace: true,
      allowForcePush: true,
      shellAllowPrefixes: ["git status", "npm test"],
      toolRules: desktopSettings.toolRules,
    });
    expect(config.hooks).toEqual({ hooks: [], inheritEnvironment: false });
    expect(config.memory).toEqual({ enabled: false, file: join("C:/cfg", "memory.md") });
    expect(config.contextFiles).toEqual({ enabled: false });
    expect(config.mcp).toMatchObject({ confirmTools: false, secretsFile: join("C:/cfg", "mcp-secrets.dat"), servers: [{ id: "fs" }] });
    expect(config.subagents).toEqual({ enabled: true, concurrency: 4, model: defaultModel, effort: "xhigh" });
    expect(config.browser).toEqual({ enabled: true, headless: false, confirmActions: true, profileDir: join("C:/cfg", "browser-profile") });
    expect(config.computer).toEqual({ enabled: false, confirmActions: true, allowPhysicalInput: false, helper: "C:/app/Pi Desktop.exe" });
    expect(config.sandbox).toEqual({ enabled: false });
    expect(harnessFromDesktop({ settings: { sandboxEnabled: true }, configDir: "C:/cfg" }).config.sandbox).toEqual({ enabled: true });
    expect(config.prompt.instructions).toBe("Communication style: be direct, implementation-focused, and concise. Lead with concrete outcomes.\n\nAnswer in Chinese.");
  });

  it("fall back to the defaults for missing settings", () => {
    const { config, defaultModel } = harnessFromDesktop({ settings: {}, configDir: "/c" });
    expect(defaultModel).toBeUndefined();
    expect(config.permissions).toMatchObject({ defaultPermission: "ask", defaultAgentMode: "agent", alwaysConfirmShell: true });
    expect(config.mcp.servers).toEqual([]);
    expect(personalInstructions({ personality: "unknown" })).toBe("");
    expect([effortFromThinking("off"), effortFromThinking("minimal"), effortFromThinking("medium"), effortFromThinking("ultra"), effortFromThinking("")]).toEqual(["off", "minimal", "medium", "ultra", undefined]);
  });
});

describe("secrets at rest", () => {
  it("round-trip through the codec and never sit in the file as plaintext", async () => {
    dir = mkdtempSync(join(tmpdir(), "pid-secrets-"));
    const file = join(dir, "secrets.dat");
    writeSecretFile(file, { "provider/a": "sk-secret" }, codec);
    expect(readFileSync(file).toString("utf8")).not.toContain("sk-secret");
    expect(readSecretFile(file, codec)).toEqual({ "provider/a": "sk-secret" });
    expect(await fileSecretResolver(file, codec)("provider/a")).toBe("sk-secret");
    expect(await fileSecretResolver(file, codec)("missing")).toBeUndefined();
    expect(readSecretFile(join(dir, "none.dat"), codec)).toEqual({});
  });

  it("merge MCP env and headers into server configs in memory", () => {
    const server = desktopSettings.mcpServers[0] as never;
    expect(withMcpSecrets([server], { fs: { env: { TOKEN: "t" }, headers: { Authorization: "Bearer x" } } })).toMatchObject([{ env: { TOKEN: "t" }, headers: { Authorization: "Bearer x" } }]);
    expect(withMcpSecrets([server], {})).toEqual([server]);
  });
});

describe("control channel", () => {
  it("reloads computer tools on opt-in and revocation, even with stale plugin and workspace overrides", async () => {
    dir = mkdtempSync(join(tmpdir(), "qianji-input-"));
    const workspace = join(dir, "workspace");
    const botDir = join(dir, "bot");
    mkdirSync(join(workspace, ".qianji"), { recursive: true });
    const projectFile = join(workspace, ".qianji", "harness.json");
    writeFileSync(projectFile, JSON.stringify({ computer: { allowPhysicalInput: true } }));
    updatePluginsStore(dir, (store) => { store.plugins.computer = { config: { allowPhysicalInput: true } }; });
    const ctx = new Context();
    for (const service of [Sessions, Ui, Tools]) await ctx.plugin(service);
    const manager = new PluginManager(ctx, {
      dataDir: dir, version: "test",
      builtins: () => builtinPluginDefinitions(dir, readEffectiveHarnessConfig(dir, workspace).config)
        .filter((plugin) => plugin.id === "computer"),
    });
    try {
      expect(readEffectiveHarnessConfig(dir, workspace).config.computer.allowPhysicalInput).toBe(false);
      let previous;
      for (const enabled of [false, true, false]) {
        const message = { configDir: dir, settings: { computerAllowPhysicalInput: enabled } };
        applyDesktopMessage(dir, message);
        syncBotHarnessDesktopOverlay(botDir, message);
        expect(readEffectiveHarnessConfig(botDir, workspace).config.computer.allowPhysicalInput).toBe(enabled);
        await manager.sync();
        expect(manager.getCandidate("computer")?.effectiveConfig).toMatchObject({ allowPhysicalInput: enabled });
        const current = ctx.tools.get("computer_start");
        expect(current).toBeDefined();
        expect(current).not.toBe(previous);
        previous = current;
      }
    } finally {
      await manager.dispose();
      await ctx.fiber.dispose();
    }
  });

  it("parses commands and rejects unknown ones", () => {
    expect(parseControlLine("")).toBeUndefined();
    expect(parseControlLine('{"reload":true}')).toEqual({ reload: true });
    expect(parseControlLine('{"desktop":{"settings":{},"configDir":"/c"}}')).toEqual({ desktop: { settings: {}, configDir: "/c" } });
    expect(() => parseControlLine('{"shutdown":true}')).toThrow("unknown control command");
  });

  it("writes harness.json and follows the desktop's model", () => {
    dir = mkdtempSync(join(tmpdir(), "pid-control-"));
    const dataDir = join(dir, "data");
    const message = { settings: desktopSettings, configDir: join(dir, "cfg") };

    expect(applyDesktopMessage(dataDir, message)).toEqual([]);
    expect(readHarnessConfig(join(dataDir, "harness.json")).config.permissions.defaultPermission).toBe("workspace-write");
    expect(readDefaultModel(join(dataDir, "providers.json"))).toEqual({ provider: "deepseek", model: "deepseek-chat" });

    // Later messages leave the providers alone and only move the default model.
    const file = JSON.parse(readFileSync(join(dataDir, "providers.json"), "utf8"));
    writeFileSync(join(dataDir, "providers.json"), JSON.stringify({ ...file, providers: [{ api: "openai-compat", id: "deepseek", baseUrl: "https://api.deepseek.com/v1" }] }));
    expect(applyDesktopMessage(dataDir, { ...message, settings: { ...desktopSettings, model: "deepseek-reasoner" } })).toEqual([]);
    const providers = JSON.parse(readFileSync(join(dataDir, "providers.json"), "utf8"));
    expect(providers.providers.map((entry: { id: string }) => entry.id)).toEqual(["deepseek"]);
    expect(providers.defaultModel).toEqual({ provider: "deepseek", model: "deepseek-reasoner" });
  });

  it("reconciles DesktopMessage toggle flips with plugins.json without clobbering untouched plugin toggles, and overlays trusted .qianji/harness.json", () => {
    dir = mkdtempSync(join(tmpdir(), "qianji-control-reconcile-"));
    const dataDir = join(dir, "data");
    const cfgDir = join(dir, "cfg");

    // 1. Initial desktop sync writes harness.json (plan = true).
    applyDesktopMessage(dataDir, { settings: { ...desktopSettings, planTrackingEnabled: true }, configDir: cfgDir });
    // 2. User disables `plan` and `mcp` in PluginsSettingsPanel -> stored in plugins.json.
    updatePluginsStore(dataDir, (store) => {
      store.plugins.plan = { enabled: false, config: { custom: 1 } };
      store.plugins.mcp = { enabled: false };
    });

    // 3. Unrelated desktop change (model switch) does NOT clobber plugins.json overrides!
    applyDesktopMessage(dataDir, { settings: { ...desktopSettings, planTrackingEnabled: true, model: "deepseek-reasoner" }, configDir: cfgDir });
    expect(readPluginsStore(dataDir).plugins.plan).toEqual({ enabled: false, config: { custom: 1 } });
    expect(readPluginsStore(dataDir).plugins.mcp).toEqual({ enabled: false });

    // 4. Explicit flip of `planTrackingEnabled` and `mcpEnabled` in Desktop Settings clears the stale enabled override while keeping `config`!
    applyDesktopMessage(dataDir, {
      settings: { ...desktopSettings, planTrackingEnabled: false, mcpEnabled: false },
      configDir: cfgDir,
    });
    expect(readPluginsStore(dataDir).plugins.plan).toEqual({ config: { custom: 1 } });
    expect(readPluginsStore(dataDir).plugins.mcp).toBeUndefined();

    // 5. Workspace `.qianji/harness.json` overlays only explicitly provided sections when trustedWorkspace is supplied.
    const workspace = join(dir, "trusted-proj");
    mkdirSync(join(workspace, ".qianji"), { recursive: true });
    writeFileSync(join(workspace, ".qianji", "harness.json"), JSON.stringify({
      permissions: { defaultPermission: "read-only" },
      plan: { enabled: true },
    }));
    expect(readEffectiveHarnessConfig(dataDir).config.plan.enabled).toBe(false);
    const merged = readEffectiveHarnessConfig(dataDir, workspace).config;
    expect(merged.plan.enabled).toBe(true);
    expect(merged.permissions.defaultPermission).toBe("read-only");
    expect(merged.permissions.alwaysConfirmShell).toBe(false);
  });
});

describe("feature plugins", () => {
  it("apply harness.json permissions to the running tools", async () => {
    dir = mkdtempSync(join(tmpdir(), "pid-features-"));
    const runBash = async (defaultPermission: "read-only" | "full-access") => {
      const ctx = new Context();
      for (const service of [Credentials, LlmService, Sessions, Ui, Tools, SystemPrompt]) await ctx.plugin(service);
      ctx.tools.register({ name: "bash", description: "", parameters: { type: "object" }, execute: () => textOutput("ran") });
      const config = { ...defaultHarnessConfig(), permissions: { defaultPermission } };
      for (const entry of featureEntries(dir, config)) await ctx.plugin(entry.plugin, entry.config);
      const session = ctx.sessions.create({ cwd: dir });
      const result = await ctx.tools.execute(
        { id: "1", name: "bash", args: { command: "ls" } },
        { sessionId: session.id, cwd: dir, signal: new AbortController().signal },
      );
      await ctx.fiber.dispose();
      return result;
    };
    expect(await runBash("read-only")).toEqual(textOutput("Denied: Qianji is in read-only mode", true));
    expect(await runBash("full-access")).toEqual(textOutput("ran"));
  });
});

describe("scheduled tasks on the harness", () => {
  it("always run on the host", () => {
    expect(harnessFromDesktop({ settings: {}, configDir: "/c" }).config.schedule).toEqual({ enabled: true });
  });

  it("import the desktop's tasks, letting the host compute the next run", () => {
    expect(importDesktopTasks([
      { id: "t", name: "Nightly", prompt: "report", cwd: "/w", frequency: "daily", hour: 2, minute: 0, weekday: 1, permissionMode: "ask", timeoutMinutes: null, enabled: true, lastRunAt: 5, nextRunAt: 9, lastStatus: "running", lastMessage: "" },
      { id: "broken" },
    ])).toEqual([
      { id: "t", name: "Nightly", prompt: "report", cwd: "/w", frequency: "daily", hour: 2, minute: 0, weekday: 1, permissionMode: "ask", enabled: true, lastRunAt: 5, lastStatus: "interrupted", lastMessage: "" },
    ]);
    expect(importDesktopTasks(undefined)).toEqual([]);
  });

  it("move the desktop's tasks over once", () => {
    dir = mkdtempSync(join(tmpdir(), "pid-control-"));
    const configDir = join(dir, "cfg");
    mkdirSync(configDir);
    writeFileSync(join(configDir, "scheduled-tasks.json"), JSON.stringify([{ id: "t", name: "N", prompt: "p", cwd: dir, frequency: "hourly", hour: 0, minute: 5, weekday: 1, permissionMode: "read-only", enabled: true, lastStatus: "", lastMessage: "" }]));
    const dataDir = join(dir, "data");
    const notes = applyDesktopMessage(dataDir, { settings: {}, configDir });
    expect(notes).toEqual([`imported 1 scheduled task(s) from ${join(configDir, "scheduled-tasks.json")}`]);
    expect(JSON.parse(readFileSync(join(dataDir, "schedules.json"), "utf8"))).toMatchObject([{ id: "t", permissionMode: "read-only" }]);
    writeFileSync(join(configDir, "scheduled-tasks.json"), "[]");
    expect(applyDesktopMessage(dataDir, { settings: {}, configDir })).toEqual([]);
    expect(JSON.parse(readFileSync(join(dataDir, "schedules.json"), "utf8"))).toHaveLength(1);
  });
});

describe("meta prompt RPC validation, dropped-branch summary, and adapter serialization", () => {
  it("preserves meta: true in toUserContent while omitting false/missing meta and rejecting invalid blocks", () => {
    expect(toUserContent("hello")).toEqual([{ type: "text", text: "hello" }]);
    expect(
      toUserContent([
        { type: "text", text: "/goal fix all tests" },
        { type: "text", text: "Expanded Goal Template", meta: true },
        { type: "text", text: "Explicit false", meta: false },
        { type: "image", mimeType: "image/png", data: "YWJj" },
      ]),
    ).toEqual([
      { type: "text", text: "/goal fix all tests" },
      { type: "text", text: "Expanded Goal Template", meta: true },
      { type: "text", text: "Explicit false" },
      { type: "image", mimeType: "image/png", data: "YWJj" },
    ]);
    expect(() => toUserContent([])).toThrow("content must be a string or a non-empty list of blocks");
    expect(() => toUserContent([{ type: "text", text: 123 }])).toThrow("content[0] must be a text or image block");
  });

  it("excludes meta: true blocks from formatDroppedEvent, session summaries, markdown export, and FTS body while sending them to LLM adapters", async () => {
    const content = toUserContent([
      { type: "text", text: "/review src/App.tsx" },
      { type: "text", text: "HiddenReviewPromptTemplateToken555", meta: true },
    ]);
    const userEvent: SessionEvent = {
      seq: 1,
      ts: "2026-06-01T00:00:00.000Z",
      type: "user",
      data: { content },
    };
    expect(formatDroppedEvent(userEvent)).toBe("[user]: /review src/App.tsx");

    const metaOnlyDropped: SessionEvent = {
      seq: 2,
      ts: "2026-06-01T00:00:01.000Z",
      type: "user",
      data: { content: [{ type: "text", text: "OnlyHiddenMeta", meta: true }] },
    };
    expect(formatDroppedEvent(metaOnlyDropped)).toBeUndefined();

    const ctx = new Context();
    await ctx.plugin(Sessions);
    const session = ctx.sessions.create({ cwd: "/repo" });
    session.append("user", { content });

    expect(session.state().messages).toEqual([{ role: "user", content }]);
    expect(session.summary().firstMessage).toBe("/review src/App.tsx");
    expect(sessionMarkdown(session.events)).not.toContain("HiddenReviewPromptTemplateToken555");
    expect(extractSessionSearchBody(session.events)).toBe("/review src/App.tsx");
    expect(await ctx.sessions.search("HiddenReviewPromptTemplateToken555")).toEqual([]);
    expect((await ctx.sessions.search("App.tsx")).map((h) => h.session.id)).toEqual([session.id]);

    // Verify all 4 LLM wire adapters include both texts for the model without leaking unknown `meta` wire fields.
    const req: LlmRequest = {
      provider: "p",
      model: "claude-sonnet-4-6",
      messages: session.state().messages,
    };
    for (const serialized of [
      JSON.stringify(buildAnthropicBody(req)),
      JSON.stringify(buildGeminiBody({ ...req, model: "gemini-2.5-pro" })),
      JSON.stringify(buildOpenAiCompatBody({ ...req, model: "gpt-4o" }, { id: "p", baseUrl: "https://api.openai.com/v1" })),
      JSON.stringify(buildOpenAiResponsesBody({ ...req, model: "gpt-5" })),
    ]) {
      expect(serialized).toContain("/review src/App.tsx");
      expect(serialized).toContain("HiddenReviewPromptTemplateToken555");
      expect(serialized).not.toContain('"meta"');
    }
    await ctx.fiber.dispose();
  });
});
