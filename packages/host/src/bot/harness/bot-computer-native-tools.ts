/**
 * RokBot-aligned computer & local-machine native tools for `BotCompanionHarness`
 * (`packages/host/src/bot/harness/bot-computer-native-tools.ts`).
 */
import type { LlmAdapter, ToolSchema } from "@qianji/llm";
import type { ModelRef } from "@qianji/session";
import { textOutput, type ToolEnv, type ToolOutput } from "@qianji/tools";

export interface BotComputerNativeHost {
  requestTakeover(input: {
    reason: string;
    targetUrlOrApp: string;
    sessionId?: string;
  }): Promise<string>;
  copyToBox(localPath: string, boxPath: string, env: ToolEnv): Promise<{ bytes: number; sha256: string }>;
  copyFromBox(boxPath: string, localPath: string, env: ToolEnv): Promise<{ bytes: number; sha256: string }>;
  boxScreenshot(signal?: AbortSignal): Promise<{ mimeType: string; dataBase64: string; width: number; height: number }>;
  runComputerUse(params: {
    llm: Pick<LlmAdapter, "stream">;
    model: ModelRef;
    sessionId: string;
    task: string;
    signal: AbortSignal;
  }): Promise<string>;
  executeLocalMachineTool(
    kind: "exec" | "read",
    args: Record<string, unknown>,
    env: ToolEnv,
  ): Promise<ToolOutput>;
  setupVirtualDesktop?(): Promise<{ ok: boolean; message: string; stage: string }>;
}

export const BOT_COMPUTER_NATIVE_TOOL_SCHEMAS: readonly ToolSchema[] = [
  {
    name: "bot_request_takeover",
    description:
      "Pause automated desktop execution on login, 2FA, QR scan, or CAPTCHA walls and invite the user to take over the Bot's virtual computer via live VNC without exposing credentials to the model.",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string" },
        targetUrlOrApp: { type: "string" },
      },
      required: ["reason", "targetUrlOrApp"],
    },
  },
  {
    name: "copy_to_box",
    description:
      "Stream a local file from This Computer into Bot's virtual computer (`box`) with SHA-256 verification. Subject to the local credential deny-list and local permission policy.",
    parameters: {
      type: "object",
      properties: {
        localPath: { type: "string", description: "Source path on the user's computer." },
        boxPath: { type: "string", description: "Destination path inside the box (e.g. /workspace/file.txt)." },
      },
      required: ["localPath", "boxPath"],
    },
  },
  {
    name: "copy_from_box",
    description:
      "Stream a file from Bot's virtual computer (`box`) into the user's Bot workspace on This Computer with atomic SHA-256 verification.",
    parameters: {
      type: "object",
      properties: {
        boxPath: { type: "string", description: "Source path inside the box (e.g. /workspace/output.pdf)." },
        localPath: { type: "string", description: "Destination relative or absolute path inside the user's Bot workspace." },
      },
      required: ["boxPath", "localPath"],
    },
  },
  {
    name: "box_screenshot",
    description: "Capture a fresh screenshot of Bot's virtual computer (`box`) desktop.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "computer_use",
    description:
      "Delegate a visual GUI interaction task on Bot's virtual computer (`box`) to an isolated visual subagent so intermediate screenshots do not bloat the main conversation.",
    parameters: {
      type: "object",
      properties: {
        task: { type: "string", description: "Clear GUI goal to accomplish on the virtual desktop." },
      },
      required: ["task"],
    },
  },
  {
    name: "bot_setup_virtual_desktop",
    description:
      "One-click automatic setup for Bot's local Linux virtual desktop (`qianji-bot-box`): detects or launches Docker Desktop / installs lightweight Docker Engine in WSL2, builds the local desktop image, and starts the virtual desktop container.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "local_machine_exec",
    description:
      "Run a shell command directly on the user's own computer (`This Computer`). Governed by the user's local permission setting (ask / always / never).",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string" },
        cwd: { type: "string" },
      },
      required: ["command"],
    },
  },
  {
    name: "local_machine_read",
    description:
      "Read a text file from the user's own computer (`This Computer`), protected by the sensitive credential deny-list and local permission setting.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
      },
      required: ["path"],
    },
  },
];

export const BOT_COMPUTER_NATIVE_TOOL_NAMES = new Set(BOT_COMPUTER_NATIVE_TOOL_SCHEMAS.map((t) => t.name));

export async function executeBotComputerNativeTool(
  name: string,
  args: Record<string, unknown>,
  env: ToolEnv,
  host: BotComputerNativeHost,
  runtime?: { llm?: Pick<LlmAdapter, "stream">; model?: ModelRef },
): Promise<ToolOutput | undefined> {
  if (name === "bot_request_takeover") {
    return textOutput(
      await host.requestTakeover({
        reason: String(args.reason ?? "需要人工完成安全验证或登录"),
        targetUrlOrApp: String(args.targetUrlOrApp ?? ""),
        sessionId: env.sessionId,
      }),
    );
  }
  if (name === "copy_to_box") {
    const res = await host.copyToBox(String(args.localPath ?? ""), String(args.boxPath ?? ""), env);
    return textOutput(`Copied ${res.bytes} bytes to box (sha256=${res.sha256}).`);
  }
  if (name === "copy_from_box") {
    const res = await host.copyFromBox(String(args.boxPath ?? ""), String(args.localPath ?? ""), env);
    return textOutput(`Copied ${res.bytes} bytes from box (sha256=${res.sha256}).`);
  }
  if (name === "box_screenshot") {
    const shot = await host.boxScreenshot(env.signal);
    return {
      content: [
        { type: "text", text: `Captured virtual desktop screenshot (${shot.width}x${shot.height}).` },
        { type: "image", data: shot.dataBase64, mimeType: shot.mimeType },
      ],
      details: { width: shot.width, height: shot.height },
    };
  }
  if (name === "computer_use") {
    const task = String(args.task ?? "").trim();
    if (!task) return textOutput("task is required", true);
    if (!runtime?.llm || !runtime.model) {
      return textOutput("computer_use requires an active LLM and model reference.", true);
    }
    const summary = await host.runComputerUse({
      llm: runtime.llm,
      model: runtime.model,
      sessionId: env.sessionId,
      task,
      signal: env.signal,
    });
    return textOutput(summary);
  }
  if (name === "bot_setup_virtual_desktop") {
    if (!host.setupVirtualDesktop) {
      return textOutput("One-click virtual desktop setup is unavailable in this environment.", true);
    }
    const res = await host.setupVirtualDesktop();
    return textOutput(`[${res.stage}] ${res.message}`, !res.ok);
  }
  if (name === "local_machine_exec") {
    return host.executeLocalMachineTool("exec", args, env);
  }
  if (name === "local_machine_read") {
    return host.executeLocalMachineTool("read", args, env);
  }
  return undefined;
}
