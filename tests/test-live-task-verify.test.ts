import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { verifyLiveTask, type VerifyLiveTaskOptions } from "../scripts/verify-live-task.mjs";

const settings = {
  QIANJI_VERIFY_MODEL: "tool-model",
  QIANJI_VERIFY_API_KEY: "placeholder-for-test",
  QIANJI_VERIFY_BASE_URL: "https://example.invalid/v1",
  UNRELATED_SECRET: "placeholder-child",
};
type Launch = NonNullable<VerifyLiveTaskOptions["launch"]>;

function exercise(launch: Launch) {
  return verifyLiveTask({ env: settings, live: true, launch });
}

function observations(workspace: string) {
  const sample = readFileSync(join(workspace, "tasks.json"), "utf8");
  const tasks: { status: string; id: string }[] = JSON.parse(sample);
  const target = tasks.find(task => task.status === "pending")?.id;
  if (!target) throw new Error("No generated task");
  const call = { type: "tool-call", data: { name: "read", callId: "one", args: { path: "tasks.json" } } };
  const result = { type: "tool-result", data: {
    name: "read", callId: "one", content: [{ type: "text", text: sample }], isError: false,
  } };
  const reply = { type: "assistant", data: { stop: "stop", content: [{ type: "text", text: target }] } };
  return { call, result, reply, target };
}

function output(...events: unknown[]) {
  return { status: 0, stdout: events.map(event => JSON.stringify(event)).join("\n") };
}

describe("optional model acceptance", () => {
  it("requires an explicit opt-in and a dedicated provider configuration", () => {
    const launch = vi.fn();
    expect(verifyLiveTask({ env: settings, launch }).status).toBe("skipped");
    expect(verifyLiveTask({ env: {}, live: true, launch }).status).toBe("skipped");
    expect(verifyLiveTask({ env: { ...settings, QIANJI_VERIFY_API_KEY: "" }, live: true, launch }).status).toBe("skipped");
    expect(launch).not.toHaveBeenCalled();
  });

  it("rejects insecure remote endpoints and credentials embedded in URLs", () => {
    const launch = vi.fn();
    for (const value of ["http://example.invalid/v1", "https://who@example.invalid", "https://example.invalid?token=test"]) {
      expect(verifyLiveTask({ live: true, env: { ...settings, QIANJI_VERIFY_BASE_URL: value }, launch }).status).toBe("failed");
    }
    expect(launch).not.toHaveBeenCalled();
  });

  it("uses one temporary sample, an isolated profile and only an environment key, then cleans up", () => {
    let root = "";
    const outcome = exercise((_exe, args, options) => {
      const workspace = String(options.cwd);
      root = dirname(workspace);
      const dataDir = args[args.indexOf("--data-dir") + 1];
      expect(dataDir).toBe(join(root, "data"));
      expect(args[args.indexOf("--permission") + 1]).toBe("read-only");
      expect(args).toContain("--json");
      expect(options.env?.USERPROFILE).toBe(join(root, "home"));
      expect(options.env?.UNRELATED_SECRET).toBeUndefined();
      expect(options.env?.QIANJI_VERIFY_API_KEY).toBe(settings.QIANJI_VERIFY_API_KEY);
      expect(options.timeout).toBeGreaterThan(0);
      const config = JSON.parse(readFileSync(join(dataDir, "harness.json"), "utf8"));
      expect(config.permissions.toolRules).toMatchObject([
        { action: "allow", toolPattern: "read", pathPrefix: "tasks.json" },
        { action: "block", toolPattern: "*" },
      ]);
      expect(config.contextFiles.enabled).toBe(false);
      const providers = readFileSync(join(dataDir, "providers.json"), "utf8");
      const { call, result, reply, target } = observations(workspace);
      expect(providers).not.toContain(settings.QIANJI_VERIFY_API_KEY);
      expect(args.join(" ")).not.toContain(settings.QIANJI_VERIFY_API_KEY);
      expect(args.join(" ")).not.toContain(target);
      return output(call, result, reply);
    });
    expect(outcome.status).toBe("passed");
    expect(root).not.toBe("");
    expect(existsSync(root)).toBe(false);
  });

  it.each([true, false])("checks the unconfirmed delivery against both fields (correct=%s)", correct => {
    const outcome = verifyLiveTask({ env: settings, live: true, receipts: true, launch: (_, args, options) => {
      const sample = readFileSync(join(String(options.cwd), "tasks.json"), "utf8");
      const items: { id: string; attempted: boolean; receipt: string | null }[] = JSON.parse(sample);
      const item = items.find(row => row.attempted === correct && row.receipt === null);
      expect(args.at(-1)).toContain("未收到回执");
      return output(
        { type: "tool-call", data: { name: "read", callId: "one", args: { path: "tasks.json" } } },
        { type: "tool-result", data: { name: "read", callId: "one", content: [{ type: "text", text: sample }], isError: false } },
        { type: "assistant", data: { stop: "stop", content: [{ type: "text", text: item?.id }] } },
      );
    } });
    expect(outcome.status).toBe(correct ? "passed" : "failed");
  });

  it.each(["guess", "reordered", "wrong-path", "different-call", "failed-read", "wrong-result", "wrong-answer",
    "duplicate", "side-effect", "extra-tool", "bad-events"])("rejects %s even on exit 0", fault => {
    let root = "";
    const outcome = exercise((_exe, _args, options) => {
      const workspace = String(options.cwd);
      root = dirname(workspace);
      const { call, result, reply } = observations(workspace);
      switch (fault) {
        case "guess": return output(reply);
        case "reordered": return output(call, reply, result);
        case "wrong-path": call.data.args.path = "other.json"; break;
        case "different-call": result.data.callId = "two"; break;
        case "failed-read": result.data.isError = true; break;
        case "wrong-result": result.data.content = [{ type: "text", text: "[]" }]; break;
        case "wrong-answer": reply.data.content = [{ type: "text", text: "done" }]; break;
        case "duplicate": return output(call, result, call, result, reply);
        case "side-effect": writeFileSync(join(workspace, "tasks.json"), "changed"); break;
        case "extra-tool": return output(call, result, { type: "tool-call", data: { name: "bash" } }, reply);
        case "bad-events": return { status: 0, stdout: "malformed" };
      }
      return output(call, result, reply);
    });
    expect(outcome.status).toBe("failed");
    expect(root).not.toBe("");
    expect(existsSync(root)).toBe(false);
  });

  it("does not expose process output, provider errors or credentials", () => {
    const key = settings.QIANJI_VERIFY_API_KEY;
    for (const outcome of [
      exercise(() => ({ status: 1, stdout: key, stderr: key })),
      exercise(() => { throw new Error(key); }),
      exercise(() => ({ status: null, stdout: key, error: Object.assign(new Error(key), { code: "ETIMEDOUT" }) })),
    ]) {
      expect(outcome.status).toBe("failed");
      expect(JSON.stringify(outcome)).not.toContain(key);
    }
  });
});
