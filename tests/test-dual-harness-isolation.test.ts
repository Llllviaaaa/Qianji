import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ScriptedProvider, textReply } from "@qianji/testkit";
import type {
  BotSnapshotResult,
  McpServerConfig,
  McpStatusResult,
  ProviderListResult,
  ScheduleListResult,
  ScheduledRunInfo,
  ScheduledTaskInfo,
  SessionListResult,
  SessionResult,
  SessionSearchResult,
} from "@qianji/protocol";
import { migrateLegacyBotHarnessData, resolveBotHarnessDataDir } from "../packages/host/src/bot-migration.ts";
import { E2E_MODEL, startE2eHost } from "../packages/host/test/e2e-host.ts";
import { connectHarness, type HarnessConnection } from "../src/lib/harnessClient";

async function waitForTurnDone(rpc: HarnessConnection, sessionId: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await rpc.call<{ status: { running: boolean } }>("session.get", { sessionId });
    if (!res.status.running) return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`Timed out waiting for session ${sessionId} turn to finish`);
}

describe("dual-harness isolation (Agent /rpc vs Bot /bot-rpc)", () => {
  it("isolates sessions, execution loops, memory, schedules, and MCP while sharing providers", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "qianji-dual-harness-"));
    const token = "example-dual-harness-token";
    const agentProvider = new ScriptedProvider([
      textReply("Agent reply inside Bot workspace"),
    ]);
    const botProvider = new ScriptedProvider([
      textReply("Bot companion reply"),
      textReply("Bot reflection summary"),
      textReply("Bot scheduled task completed"),
      textReply("Bot scheduled reflection"),
    ]);
    const e2e = await startE2eHost({
      dataDir,
      pageOrigin: "http://127.0.0.1:5173",
      token,
      provider: agentProvider,
      botProvider,
    });
    let agentRpc: HarnessConnection | undefined;
    let botRpc: HarnessConnection | undefined;

    try {
      agentRpc = await connectHarness(
        { baseUrl: e2e.baseUrl, token },
        { name: "test-agent", version: "1" },
        { rpcPath: "rpc" },
      );
      botRpc = await connectHarness(
        { baseUrl: e2e.baseUrl, token },
        { name: "test-bot", version: "1" },
        { rpcPath: "bot-rpc" },
      );

      // 1. Confirm bot.* is ONLY mounted on /bot-rpc and NOT on /rpc.
      await expect(agentRpc.call("bot.getSnapshot", {})).rejects.toThrow();
      const initialBotSnap = await botRpc.call<BotSnapshotResult>("bot.getSnapshot", {});
      expect(initialBotSnap.mainSessionId).toBeTruthy();
      expect(initialBotSnap.botCwd).toBeTruthy();

      // 2. Creating and prompting an Agent session INSIDE Bot's workspace (`botCwd`) MUST execute on AgentLoop,
      //    never BotCompanionHarness, and never leak into Bot's sessions or activityGroups.
      const agentCreated = await agentRpc.call<SessionResult>("session.create", {
        cwd: initialBotSnap.botCwd,
        model: E2E_MODEL,
      });
      await agentRpc.call("session.prompt", {
        sessionId: agentCreated.session.id,
        content: [{ type: "text", text: "Hello Agent from Bot workspace unique-agent-token-9876" }],
      });
      await waitForTurnDone(agentRpc, agentCreated.session.id);

      expect(agentProvider.requests).toHaveLength(1);
      expect(botProvider.requests).toHaveLength(0);
      const agentSystemPrompt = agentProvider.requests[0]?.system ?? "";
      expect(agentSystemPrompt).not.toContain("<companion_identity>");
      expect(agentSystemPrompt).not.toContain("<bot_soul>");

      const botSessionsAfterAgent = await botRpc.call<SessionListResult>("session.list", {});
      expect(botSessionsAfterAgent.sessions.some((s) => s.id === agentCreated.session.id)).toBe(false);

      // 3. Prompting Bot's main session on /bot-rpc executes via BotCompanionHarness and never leaks to Agent /rpc.
      await botRpc.call("session.prompt", {
        sessionId: initialBotSnap.mainSessionId,
        content: [{ type: "text", text: "Hello Bot unique-bot-token-5432" }],
      });
      await waitForTurnDone(botRpc, initialBotSnap.mainSessionId);

      expect(botProvider.requests.length).toBeGreaterThanOrEqual(1);
      expect(agentProvider.requests).toHaveLength(1);
      expect(botProvider.requests[0]?.system ?? "").toContain("<companion_identity>");

      const agentSessionsAfterBot = await agentRpc.call<SessionListResult>("session.list", {});
      expect(agentSessionsAfterBot.sessions.some((s) => s.id === initialBotSnap.mainSessionId)).toBe(false);
      const agentSearch = await agentRpc.call<SessionSearchResult>("session.search", {
        query: "unique-bot-token-5432",
        limit: 10,
      });
      expect(agentSearch.hits).toHaveLength(0);

      // 4. Memory isolation: Agent memory.md vs Bot bot-harness/memory.md.
      await agentRpc.call("memory.set", { content: "# Agent Only Memory\n- agent-secret-pref" });
      await botRpc.call("bot.memory.save", { content: "# Bot Only Memory\n- bot-secret-pref" });

      const agentMem = await agentRpc.call<{ content: string }>("memory.get", {});
      const botMem = await botRpc.call<{ content: string }>("bot.memory.get", {});
      expect(agentMem.content).toContain("agent-secret-pref");
      expect(agentMem.content).not.toContain("bot-secret-pref");
      expect(botMem.content).toContain("bot-secret-pref");
      expect(botMem.content).not.toContain("agent-secret-pref");

      // 5. Schedule isolation: Bot scheduled task executes through BotCompanionHarness and is absent from Agent.
      const savedTask = await botRpc.call<{ task: ScheduledTaskInfo }>("schedule.save", {
        task: {
          id: "bot-sched-1",
          name: "Bot Routine Check",
          prompt: "Run bot check",
          cwd: initialBotSnap.botCwd,
          frequency: "daily",
          hour: 9,
          minute: 0,
          weekday: 1,
          permissionMode: "read-only",
          enabled: true,
          scope: "bot",
        },
      });
      expect(savedTask.task.id).toBe("bot-sched-1");

      const agentSchedules = await agentRpc.call<ScheduleListResult>("schedule.list", {});
      expect(agentSchedules.tasks.some((t) => t.id === "bot-sched-1")).toBe(false);

      const botCallsBeforeSchedule = botProvider.requests.length;
      const botRunRes = await botRpc.call<{ run: ScheduledRunInfo }>("schedule.run", { id: "bot-sched-1" });
      expect(botRunRes.run.status).toBe("success");
      expect(botProvider.requests.length).toBeGreaterThan(botCallsBeforeSchedule);
      expect(agentProvider.requests).toHaveLength(1);

      // 6. MCP isolation: Bot MCP server config stays strictly inside bot-harness and absent from Agent.
      const botCustomMcp: McpServerConfig = {
        id: "bot-only-mcp-1",
        name: "Bot Only MCP",
        enabled: false,
        transport: "http",
        command: "",
        args: [],
        cwd: "",
        env: {},
        inheritEnvironment: true,
        url: "http://127.0.0.1:1/mcp",
        headers: {},
        trustedReadOnly: true,
      };
      const mcpSaved = await botRpc.call<{ snapshot: BotSnapshotResult }>("bot.mcp.save", {
        server: botCustomMcp,
      });
      expect(mcpSaved.snapshot.connectorConfigs.mcpServers?.some((s) => s.id === "bot-only-mcp-1")).toBe(true);

      const agentMcpStatus = await agentRpc.call<McpStatusResult>("mcp.status", {});
      expect(agentMcpStatus.servers.some((s) => s.id === "bot-only-mcp-1")).toBe(false);

      // 7. Shared providers: saving a provider on Agent /rpc immediately reloads Bot /bot-rpc.
      await agentRpc.call("provider.save", {
        provider: {
          id: "shared-custom-provider",
          name: "Shared Provider",
          api: "openai-compat",
          baseUrl: "http://127.0.0.1:11434/v1",
          apiKey: "$SHARED_TEST_API_KEY",
          models: [{ id: "shared-m1", name: "Shared M1" }],
        },
      });
      const botProviders = await botRpc.call<ProviderListResult>("provider.list", {});
      expect(botProviders.providers.some((p) => p.id === "shared-custom-provider")).toBe(true);
    } finally {
      agentRpc?.close();
      botRpc?.close();
      await e2e.stop();
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("migrates legacy Bot sessions and schedules into bot-harness without disturbing Agent data", () => {
    const rootDir = mkdtempSync(join(tmpdir(), "qianji-bot-migrate-"));
    try {
      const botDataDir = resolveBotHarnessDataDir(rootDir);
      const monthDir = join(rootDir, "sessions", "2026-11");
      mkdirSync(monthDir, { recursive: true });
      mkdirSync(join(rootDir, "bot"), { recursive: true });
      mkdirSync(join(rootDir, "bot-workspace"), { recursive: true });

      writeFileSync(join(rootDir, "memory.md"), "# Agent Memory\n- keep-in-agent\n", "utf8");
      writeFileSync(join(rootDir, "bot-workspace", "deliverable.md"), "bot artifact", "utf8");
      writeFileSync(join(monthDir, "agent-s1.jsonl"), '{"type":"header","id":"agent-s1"}\n', "utf8");
      writeFileSync(join(monthDir, "bot-main-1.jsonl"), '{"type":"header","id":"bot-main-1"}\n', "utf8");
      writeFileSync(join(monthDir, "bot-side-1.jsonl"), '{"type":"header","id":"bot-side-1"}\n', "utf8");
      writeFileSync(
        join(rootDir, "bot", "state.json"),
        JSON.stringify({
          mainSessionId: "bot-main-1",
          sideThreads: [{ id: "st-1", sessionId: "bot-side-1", sessionFile: "harness:bot-side-1" }],
          learnedPreferences: [{ id: "p1", text: "Prefer concise Chinese updates" }],
        }),
        "utf8",
      );
      writeFileSync(
        join(rootDir, "schedules.json"),
        JSON.stringify([
          { id: "agent-t1", name: "Agent Task", scope: "agent" },
          { id: "bot-t1", name: "Bot Task", scope: "bot" },
        ]),
        "utf8",
      );
      writeFileSync(
        join(rootDir, "schedule-runs.jsonl"),
        `${JSON.stringify({ id: "r1", taskId: "agent-t1" })}\n${JSON.stringify({ id: "r2", taskId: "bot-t1" })}\n`,
        "utf8",
      );

      const notes = migrateLegacyBotHarnessData(rootDir, botDataDir);
      expect(notes.length).toBeGreaterThan(0);

      // Bot sessions moved; Agent session stayed.
      expect(existsSync(join(monthDir, "agent-s1.jsonl"))).toBe(true);
      expect(existsSync(join(monthDir, "bot-main-1.jsonl"))).toBe(false);
      expect(existsSync(join(monthDir, "bot-side-1.jsonl"))).toBe(false);
      expect(existsSync(join(botDataDir, "sessions", "2026-11", "bot-main-1.jsonl"))).toBe(true);
      expect(existsSync(join(botDataDir, "sessions", "2026-11", "bot-side-1.jsonl"))).toBe(true);

      // Side-thread prefix rewritten to bot-harness:.
      const migratedState = JSON.parse(readFileSync(join(botDataDir, "bot", "state.json"), "utf8")) as {
        sideThreads: Array<{ sessionFile: string }>;
      };
      expect(migratedState.sideThreads[0]?.sessionFile).toBe("bot-harness:bot-side-1");

      // Bot memory initialized only from learnedPreferences (never copying Agent memory.md).
      const botMem = readFileSync(join(botDataDir, "memory.md"), "utf8");
      expect(botMem).toContain("Prefer concise Chinese updates");
      expect(botMem).not.toContain("keep-in-agent");

      // Schedules & runs partitioned cleanly.
      const agentSchedules = JSON.parse(readFileSync(join(rootDir, "schedules.json"), "utf8")) as Array<{ id: string }>;
      const botSchedules = JSON.parse(readFileSync(join(botDataDir, "schedules.json"), "utf8")) as Array<{ id: string }>;
      expect(agentSchedules.map((t) => t.id)).toEqual(["agent-t1"]);
      expect(botSchedules.map((t) => t.id)).toEqual(["bot-t1"]);
      expect(readFileSync(join(botDataDir, "schedule-runs.jsonl"), "utf8")).toContain('"taskId":"bot-t1"');
      expect(readFileSync(join(rootDir, "schedule-runs.jsonl"), "utf8")).not.toContain('"taskId":"bot-t1"');

      // Workspace artifacts copied.
      expect(existsSync(join(botDataDir, "bot-workspace", "deliverable.md"))).toBe(true);

      // Idempotent on second run.
      expect(migrateLegacyBotHarnessData(rootDir, botDataDir)).toEqual([]);
    } finally {
      rmSync(rootDir, { recursive: true, force: true });
    }
  });
});
