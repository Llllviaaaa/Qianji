/**
 * Local Bot Workspace Guard (`sandboxed` vs `unsandboxed`), `reset-snapshot`,
 * native local `find`/`grep` & Live View Diagnostics
 * (`tests/test-bot-wsl-and-liveview.test.ts`).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { Service, type Context } from "@deepseek-ai/cordis";
import { Permissions } from "@qianji/permissions";
import type { RpcHandler, RpcService } from "@qianji/rpc";
import { Sessions } from "@qianji/session";
import { SystemPrompt } from "@qianji/system-prompt";
import * as toolFs from "@qianji/tool-fs";
import { textOutput, Tools } from "@qianji/tools";
import { Ui } from "@qianji/ui";
import * as botPlugin from "../packages/bot/src/index";
import { createHost } from "../packages/host/src/host";

class InMemoryRpc extends Service implements RpcService {
  static provide = "rpc";
  private readonly handlers = new Map<string, RpcHandler>();

  constructor(ctx: Context) {
    super(ctx, "rpc");
  }

  around(): () => void { return () => undefined; }
  method(name: string, handler: RpcHandler): () => void {
    this.handlers.set(name, handler);
    return () => {
      if (this.handlers.get(name) === handler) this.handlers.delete(name);
    };
  }

  methods(): string[] {
    return ["initialize", ...this.handlers.keys()];
  }

  broadcast(): void {}

  async invoke<T>(name: string, params: unknown = {}): Promise<T> {
    const fn = this.handlers.get(name);
    if (!fn) throw new Error(`RPC method not registered: ${name}`);
    return (await fn(params, {
      signal: new AbortController().signal,
      notify: () => undefined,
    })) as T;
  }
}

describe("Bot Asymmetric Local Workspace Guard & Live View Diagnostics", () => {
  const tempDirs: string[] = [];

  afterAll(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("confines local writes inside workspace, protects sensitive files, cleans tmp on reset-snapshot, and runs Live View diagnostics", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "qj-bot-local-data-"));
    const externalDir = mkdtempSync(join(tmpdir(), "qj-bot-local-ext-"));
    tempDirs.push(dataDir, externalDir);
    writeFileSync(join(externalDir, "public-doc.txt"), "readable-external-doc", "utf8");
    writeFileSync(join(dataDir, "settings.json"), '{"secret":"do-not-leak"}', "utf8");

    const host = createHost({
      version: "0.4.0-test",
      dataDir,
      plugins: [
        [InMemoryRpc],
        [Sessions],
        [SystemPrompt],
        [Ui],
        [Tools],
        [Permissions, { defaultPermission: "ask", alwaysConfirmShell: true }],
        [toolFs],
        [botPlugin, { dataDir, displayName: "千机本地" }],
      ],
    });
    await host.start();

    try {
      const rpc = host.ctx.rpc as unknown as InMemoryRpc;

      host.ctx.tools.register({
        name: "bash",
        description: "host bash fallback",
        parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
        execute: async () => textOutput("HOST_SHOULD_NOT_RUN", true),
      });

      const snap0 = await rpc.invoke<{
        mainSessionId: string;
        virtualServer: { mode: string; lifecycle: string; local: { engine?: string } };
        computerStudio?: { box: { source: string }; localComputer: { permission: string; sandboxMode: string } };
      }>("bot.getSnapshot", {});
      expect(snap0.mainSessionId).toBeTruthy();
      expect(snap0.virtualServer.mode).toBe("local");
      expect(snap0.computerStudio?.box.source).toBe("none");
      expect(snap0.computerStudio?.localComputer.permission).toBe("ask");
      expect(snap0.computerStudio?.localComputer.sandboxMode).toBe("sandboxed");

      const env = {
        sessionId: snap0.mainSessionId,
        cwd: join(dataDir, "bot-workspace"),
        signal: new AbortController().signal,
      };

      // 1. Asymmetric local guard: normal external reads allowed, sensitive dataDir files blocked, external writes blocked
      const extRead = await host.ctx.tools.execute(
        { id: "c1", name: "read", args: { path: join(externalDir, "public-doc.txt") } },
        env,
      );
      expect(extRead.isError).not.toBe(true);
      expect(extRead.content.map((c) => (c.type === "text" ? c.text : "")).join("\n")).toContain("readable-external-doc");

      const secretRead = await host.ctx.tools.execute(
        { id: "c1b", name: "read", args: { path: join(dataDir, "settings.json") } },
        env,
      );
      expect(secretRead.isError).toBe(true);

      const extWrite = await host.ctx.tools.execute(
        { id: "c2", name: "write", args: { path: join(externalDir, "hack.txt"), content: "denied" } },
        env,
      );
      expect(extWrite.isError).toBe(true);
      expect(existsSync(join(externalDir, "hack.txt"))).toBe(false);

      // 2. write / edit / read inside /workspace work cleanly
      const writeRes = await host.ctx.tools.execute(
        { id: "c3", name: "write", args: { path: "workspace-note.md", content: "hello\nworld\n" } },
        env,
      );
      expect(writeRes.isError).not.toBe(true);
      expect(readFileSync(join(dataDir, "bot-workspace", "workspace-note.md"), "utf8")).toBe("hello\nworld\n");

      const editRes = await host.ctx.tools.execute(
        { id: "c4", name: "edit", args: { path: "workspace-note.md", edits: [{ oldText: "world", newText: "qianji" }] } },
        env,
      );
      expect(editRes.isError).not.toBe(true);

      const readRes = await host.ctx.tools.execute(
        { id: "c5", name: "read", args: { path: "workspace-note.md" } },
        env,
      );
      expect(readRes.content.map((c) => (c.type === "text" ? c.text : "")).join("\n")).toContain("qianji");

      const findRes = await host.ctx.tools.execute(
        { id: "c5b", name: "find", args: { path: ".", pattern: "*.md" } },
        env,
      );
      expect(findRes.isError).not.toBe(true);
      expect(findRes.content.map((c) => (c.type === "text" ? c.text : "")).join("\n")).toContain("workspace-note.md");

      const grepRes = await host.ctx.tools.execute(
        { id: "c5c", name: "grep", args: { path: ".", pattern: "qianji" } },
        env,
      );
      expect(grepRes.isError).not.toBe(true);
      expect(grepRes.content.map((c) => (c.type === "text" ? c.text : "")).join("\n")).toContain("workspace-note.md:2:qianji");

      // Switching to unsandboxed + always unlocks external writes
      await rpc.invoke("bot.computer.localSandbox.set", { sandboxMode: "unsandboxed" });
      await rpc.invoke("bot.computer.localPermission.set", { permission: "always" });
      const extWriteUnlocked = await host.ctx.tools.execute(
        { id: "c5d", name: "write", args: { path: join(externalDir, "unlocked.txt"), content: "allowed-unsandboxed" } },
        env,
      );
      expect(extWriteUnlocked.isError).not.toBe(true);
      expect(readFileSync(join(externalDir, "unlocked.txt"), "utf8")).toBe("allowed-unsandboxed");

      // 3. reset-snapshot cleans temp/cache directories while preserving /workspace files
      mkdirSync(join(dataDir, "bot-workspace", "tmp"), { recursive: true });
      writeFileSync(join(dataDir, "bot-workspace", "tmp", "scratch.txt"), "temp-data", "utf8");

      const resetRes = await rpc.invoke<{ ok: boolean }>("bot.server.action", { action: "reset-snapshot" });
      expect(resetRes.ok).toBe(true);
      expect(existsSync(join(dataDir, "bot-workspace", "tmp", "scratch.txt"))).toBe(false);
      expect(existsSync(join(dataDir, "bot-workspace", "workspace-note.md"))).toBe(true);

      // 4. Live View diagnostic command executes locally inside workspace
      const diag = await rpc.invoke<{ stdout: string; exitCode: number | null }>("bot.liveView.execDiag", {
        command: "echo QIANJI_LOCAL_OK",
      });
      expect(diag.exitCode).toBe(0);
      expect(diag.stdout).toContain("QIANJI_LOCAL_OK");
    } finally {
      await host.stop();
    }
  }, 60_000);
});
