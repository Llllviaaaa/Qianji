/**
 * Isolated `computerUse` visual subagent loop for `box` X11 desktop GUI tasks.
 *
 * Keeps heavy desktop screenshots and pixel-coordinate interactions in a
 * throwaway scratch transcript so the primary Bot conversation stays clean and fast.
 */
import {
  BlockAssembler,
  type LlmAdapter,
  type LlmRequest,
  type Message,
  type ToolCallBlock,
  type ToolSchema,
} from "@qianji/llm";
import type { ModelRef } from "@qianji/session";
import type { BoxGuiActionInput, RemoteBox } from "./remote-box.ts";
import { errorMessage } from "@qianji/protocol";

const COMPUTER_USE_SYSTEM_PROMPT = [
  "You are the dedicated `computerUse` GUI subagent operating inside the Bot's Linux X11 desktop (`box`).",
  "Workflow: inspect the current desktop via `box_gui(action='screenshot')`, then execute minimal precise pointer/keyboard actions until the requested visual goal is completed.",
  "If you encounter a login page, password prompt, 2FA challenge, CAPTCHA, or payment screen, IMMEDIATELY call `box_gui(action='request_handoff', reason=..., targetUrlOrApp=...)` and stop—never attempt to bypass CAPTCHAs or guess credentials.",
  "When done, return a concise plain-text summary of what is visible and what was completed.",
].join("\n");

const BOX_GUI_TOOL_SCHEMA: ToolSchema = {
  name: "box_gui",
  description:
    "Observe and interact with the Bot's Linux X11 virtual desktop (1280x800). Call screenshot to see the screen, click/double_click/move/drag/scroll/type/key to interact, list_windows to inspect windows, or request_handoff when human login/2FA/CAPTCHA assistance is needed.",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: [
          "screenshot",
          "list_windows",
          "click",
          "double_click",
          "move",
          "drag",
          "scroll",
          "type",
          "key",
          "request_handoff",
        ],
      },
      x: { type: "number" },
      y: { type: "number" },
      endX: { type: "number" },
      endY: { type: "number" },
      deltaY: { type: "number" },
      button: { type: "string", enum: ["left", "middle", "right"] },
      text: { type: "string" },
      key: { type: "string" },
      reason: { type: "string" },
      targetUrlOrApp: { type: "string" },
    },
    required: ["action"],
  },
};

export interface ComputerUseSubagentResult {
  summary: string;
  stepsExecuted: number;
  handoffRequested: boolean;
  latestScreenshotBase64?: string;
}

export async function runComputerUseSubagent(params: {
  llm: Pick<LlmAdapter, "stream">;
  model: ModelRef;
  sessionId: string;
  box: RemoteBox;
  task: string;
  maxSteps?: number;
  onScreenshot?: (base64: string) => void;
  onRequestHandoff: (reason: string, targetUrlOrApp?: string) => Promise<void>;
  signal: AbortSignal;
}): Promise<ComputerUseSubagentResult> {
  const { llm, model, sessionId, box, task, maxSteps = 12, onScreenshot, onRequestHandoff, signal } = params;
  const messages: Message[] = [
    { role: "user", content: [{ type: "text", text: task }] },
  ];

  let stepsExecuted = 0;
  const handoffRequested = false;
  let latestScreenshotBase64: string | undefined;

  for (let step = 0; step < maxSteps; step += 1) {
    if (signal.aborted) {
      return {
        summary: "GUI subtask cancelled.",
        stepsExecuted,
        handoffRequested,
        ...(latestScreenshotBase64 ? { latestScreenshotBase64 } : {}),
      };
    }

    const request: LlmRequest = {
      provider: model.provider,
      model: model.model,
      sessionId: `${sessionId}:computer-use`,
      system: COMPUTER_USE_SYSTEM_PROMPT,
      messages,
      tools: [BOX_GUI_TOOL_SCHEMA],
    };

    const assembler = new BlockAssembler();
    for await (const chunk of llm.stream(request, signal)) {
      signal.throwIfAborted();
      assembler.push(chunk);
    }
    signal.throwIfAborted();
    const response = assembler.result();
    messages.push(response.message);

    const calls = response.message.content.filter((b): b is ToolCallBlock => b.type === "tool-call");
    if (calls.length === 0) {
      const text = response.message.content
        .flatMap((b) => (b.type === "text" ? [b.text] : []))
        .join("\n")
        .trim();
      return {
        summary: text || "Completed desktop task.",
        stepsExecuted,
        handoffRequested,
        ...(latestScreenshotBase64 ? { latestScreenshotBase64 } : {}),
      };
    }

    for (const call of calls) {
      signal.throwIfAborted();
      stepsExecuted += 1;
      const args = call.arguments;
      const action = String(args.action ?? "screenshot");

      if (action === "request_handoff") {
        const reason = String(args.reason ?? "需要人工接管虚拟电脑完成登录或安全验证").trim();
        const target = typeof args.targetUrlOrApp === "string" ? args.targetUrlOrApp.trim() : undefined;
        await onRequestHandoff(reason, target);
        return {
          summary: `Paused for human takeover: ${reason}${target ? ` (${target})` : ""}`,
          stepsExecuted,
          handoffRequested: true,
          ...(latestScreenshotBase64 ? { latestScreenshotBase64 } : {}),
        };
      }

      try {
        if (action === "screenshot") {
          const shot = await box.screenshot(signal);
          signal.throwIfAborted();
          latestScreenshotBase64 = shot.dataBase64;
          onScreenshot?.(shot.dataBase64);
          messages.push({
            role: "tool-result",
            callId: call.id,
            content: [
              { type: "text", text: `Captured ${shot.width}x${shot.height} desktop screenshot.` },
              { type: "image", data: shot.dataBase64, mimeType: shot.mimeType },
            ],
            isError: false,
          });
        } else if (action === "list_windows") {
          const wins = await box.listWindows(signal);
          const text =
            wins.length > 0
              ? wins.map((w) => `${w.id} "${w.title}" (${w.x},${w.y} ${w.width}x${w.height})`).join("\n")
              : "(no open X11 windows)";
          messages.push({
            role: "tool-result",
            callId: call.id,
            content: [{ type: "text", text }],
            isError: false,
          });
        } else {
          const guiInput: BoxGuiActionInput = {
            action: action as BoxGuiActionInput["action"],
            ...(typeof args.x === "number" ? { x: args.x } : {}),
            ...(typeof args.y === "number" ? { y: args.y } : {}),
            ...(typeof args.endX === "number" ? { endX: args.endX } : {}),
            ...(typeof args.endY === "number" ? { endY: args.endY } : {}),
            ...(typeof args.deltaY === "number" ? { deltaY: args.deltaY } : {}),
            ...(args.button === "left" || args.button === "middle" || args.button === "right"
              ? { button: args.button }
              : {}),
            ...(typeof args.text === "string" ? { text: args.text } : {}),
            ...(typeof args.key === "string" ? { key: args.key } : {}),
          };
          const out = await box.guiAction(guiInput, signal);
          signal.throwIfAborted();
          const shot = await box.screenshot(signal).catch(() => null);
          signal.throwIfAborted();
          if (shot) {
            latestScreenshotBase64 = shot.dataBase64;
            onScreenshot?.(shot.dataBase64);
          }
          messages.push({
            role: "tool-result",
            callId: call.id,
            content: [
              { type: "text", text: out.ok ? `Executed ${action}.` : `Action ${action} failed: ${out.stderr ?? "error"}` },
              ...(shot ? [{ type: "image" as const, data: shot.dataBase64, mimeType: shot.mimeType }] : []),
            ],
            isError: !out.ok,
          });
        }
      } catch (err) {
        signal.throwIfAborted();
        messages.push({
          role: "tool-result",
          callId: call.id,
          content: [{ type: "text", text: `box_gui error: ${errorMessage(err)}` }],
          isError: true,
        });
      }
    }
  }

  return {
    summary: `Reached max computerUse steps (${maxSteps}).`,
    stepsExecuted,
    handoffRequested,
    ...(latestScreenshotBase64 ? { latestScreenshotBase64 } : {}),
  };
}
