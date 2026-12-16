import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import type { ToolCall, ToolDecision, ToolEnv } from "@qianji/tools";
import { confineSessionWritesToWorkspace } from "../src/workspace-guard.ts";

const tempDirs: string[] = [];
let root: Context | undefined;

afterEach(async () => {
  await root?.fiber.dispose();
  root = undefined;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function makeWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "qj-guard-"));
  tempDirs.push(dir);
  return dir;
}

function writeCall(path: string): ToolCall {
  return { id: "call-1", name: "write", args: { path } };
}

function envFor(sessionId: string, cwd: string): ToolEnv {
  return { sessionId, cwd, signal: new AbortController().signal };
}

function isDenied(decision: ToolDecision | undefined): boolean {
  return decision !== undefined && "deny" in decision && decision.deny;
}

async function preExecute(ctx: Context, sessionId: string, workspace: string, path: string): Promise<ToolDecision | undefined> {
  return ctx.serial("tools/pre-execute", writeCall(path), envFor(sessionId, workspace));
}

describe("confineSessionWritesToWorkspace", () => {
  it("denies writes outside the workspace and allows writes inside it", async () => {
    root = new Context();
    const workspace = makeWorkspace();
    confineSessionWritesToWorkspace(root, "s1", workspace);

    expect(await preExecute(root, "s1", workspace, join(workspace, "ok.txt"))).toBeUndefined();
    const denied = await preExecute(root, "s1", workspace, join(tmpdir(), "qj-guard-elsewhere", "x.txt"));
    expect(isDenied(denied)).toBe(true);
  });

  it("leaves sessions that were never confined alone", async () => {
    root = new Context();
    const workspace = makeWorkspace();
    confineSessionWritesToWorkspace(root, "s1", workspace);

    const other = await preExecute(root, "someone-else", workspace, join(tmpdir(), "qj-guard-elsewhere", "x.txt"));
    expect(other).toBeUndefined();
  });

  it("stops confining a session once its disposer runs", async () => {
    root = new Context();
    const workspace = makeWorkspace();
    const release = confineSessionWritesToWorkspace(root, "s1", workspace);
    release();

    const decision = await preExecute(root, "s1", workspace, join(tmpdir(), "qj-guard-elsewhere", "x.txt"));
    expect(decision).toBeUndefined();
  });

  it("installs the hook on the Host root, so it outlives the plugin scope that confined the session", async () => {
    root = new Context();
    const workspace = makeWorkspace();

    // A plugin scope confines the session, then that plugin is unloaded while the session runs on.
    const first = root.plugin((scope: Context) => {
      confineSessionWritesToWorkspace(scope, "s1", workspace);
    });
    await first;
    await first.dispose();

    const decision = await preExecute(root, "s1", workspace, join(tmpdir(), "qj-guard-elsewhere", "x.txt"));
    expect(isDenied(decision)).toBe(true);
  });

  it("shares one confinement table across sibling plugin scopes of the same root", async () => {
    root = new Context();
    const workspace = makeWorkspace();
    const other = makeWorkspace();

    const a = root.plugin((scope: Context) => {
      confineSessionWritesToWorkspace(scope, "from-a", workspace);
    });
    const b = root.plugin((scope: Context) => {
      confineSessionWritesToWorkspace(scope, "from-b", other);
    });
    await a;
    await b;

    const outside = join(tmpdir(), "qj-guard-elsewhere", "x.txt");
    expect(isDenied(await preExecute(root, "from-a", workspace, outside))).toBe(true);
    expect(isDenied(await preExecute(root, "from-b", other, outside))).toBe(true);
    expect(await preExecute(root, "from-b", other, join(other, "ok.txt"))).toBeUndefined();
  });
});
