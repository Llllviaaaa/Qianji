/**
 * The agent browser and computer panels, read from what their tools return:
 * the latest screenshot, and the page or desktop details the tool reports.
 */
import type { AgentBrowserState, ComputerElementState, ComputerState, ImageContent, UiMessage } from "../types";

/** What a tool returned, as far as the panels care. */
export interface ToolOutput {
  images?: ImageContent[];
  details?: Record<string, unknown>;
  text?: string;
  finishedAt?: number;
  isError?: boolean;
}

export function isGrokBrowserTool(name: string): boolean {
  const tool = name.toLowerCase();
  return tool === "browser" || tool.startsWith("browser_");
}

export function isGrokComputerTool(name: string): boolean {
  const tool = name.toLowerCase();
  return tool === "computer" || tool.startsWith("computer_");
}

export function agentBrowserFromResult(result: ToolOutput, previous: AgentBrowserState | null, tool?: string): AgentBrowserState | null {
  if (result.isError || (previous && result.finishedAt !== undefined && result.finishedAt < previous.updatedAt)) return previous;
  const details = result.details;
  // Session logs persist the browser's standard URL/Title header and image together, not details.
  // Never parse a URL inside page text, or bind an old image to a newer address.
  const header = /^(?:Screenshot captured\.\r?\n|Uploaded: [^\r\n]+\r?\n\r?\n)?URL: ([^\r\n]+)\r?\nTitle: ([^\r\n]*)/.exec(result.text ?? "");
  const url = typeof details?.url === "string" ? details.url : header?.[1];
  const title = typeof details?.title === "string" ? details.title : header?.[2];
  if (!url && !title && !result.images?.[0]) return previous;
  const changedPage = tool === "browser_tabs" || tool === "browser_navigate" ||
    (typeof details?.action === "string" && /^(?:create_tab|switch_tab|close_tab|navigate)$/.test(details.action));
  if (!changedPage && !result.images?.[0] && url && previous?.url === url && previous.screenshot) return previous;
  return {
    url: url || "about:blank",
    title: title || url || "Agent 浏览器",
    screenshot: header && url !== header[1] ? undefined : result.images?.[0],
    updatedAt: result.finishedAt ?? Date.now(),
  };
}

export function agentBrowserFromMessages(messages: UiMessage[]): AgentBrowserState | null {
  let latest: AgentBrowserState | null = null;
  for (const message of messages) {
    // Parallel calls are stored in request order. Replay the actual completion order.
    const calls = message.toolCalls?.filter(call => isGrokBrowserTool(call.name) && !call.running && !call.isError);
    if (!calls?.length) continue;
    calls.sort((a, b) => (a.finishedAt ?? message.timestamp) - (b.finishedAt ?? message.timestamp));
    for (const call of calls) {
      latest = agentBrowserFromResult({
        text: call.result, details: call.details, images: call.images, finishedAt: call.finishedAt ?? message.timestamp,
      }, latest, call.name);
    }
  }
  return latest;
}

export function computerFromResult(result: ToolOutput, previous: ComputerState | null, tool?: string): ComputerState | null {
  const details = result.details;
  const images = result.images;
  // A failed switch revokes the previous grant too. Never label a screen
  // capture with a window's title, or show pre-action pixels as fresh feedback.
  if (tool === "computer_start" || tool === "computer_stop" || details?.action === "start" || details?.action === "stop") return null;
  if (result.isError) return previous;
  if (typeof details?.op === "string" || (typeof details?.windowHandle === "string" &&
    (previous?.windowHandle !== details.windowHandle || details.action === "inspect"))) previous = null;
  const hasDesktopFrame = Boolean(images?.[0])
    || typeof details?.width === "number"
    || typeof details?.height === "number"
    || Array.isArray(details?.elements);
  if (!hasDesktopFrame && !previous) return null;
  const elements = Array.isArray(details?.elements)
    ? details.elements.filter((element): element is ComputerElementState => Boolean(
      element
      && typeof element === "object"
      && typeof (element as ComputerElementState).ref === "string"
      && typeof (element as ComputerElementState).role === "string"
      && typeof (element as ComputerElementState).name === "string"
      && (element as ComputerElementState).bounds
      && Array.isArray((element as ComputerElementState).patterns),
    ))
    : previous?.elements;
  return {
    action: typeof details?.action === "string" ? details.action : previous?.action || "screenshot",
    width: typeof details?.width === "number" ? details.width : previous?.width || 0,
    height: typeof details?.height === "number" ? details.height : previous?.height || 0,
    left: typeof details?.left === "number" ? details.left : previous?.left || 0,
    top: typeof details?.top === "number" ? details.top : previous?.top || 0,
    imageWidth: typeof details?.imageWidth === "number" ? details.imageWidth : previous?.imageWidth,
    imageHeight: typeof details?.imageHeight === "number" ? details.imageHeight : previous?.imageHeight,
    scaleX: typeof details?.scaleX === "number" ? details.scaleX : previous?.scaleX,
    scaleY: typeof details?.scaleY === "number" ? details.scaleY : previous?.scaleY,
    captureBackend: typeof details?.captureBackend === "string" ? details.captureBackend : previous?.captureBackend,
    frameId: typeof details?.frameId === "string" ? details.frameId : previous?.frameId,
    stable: typeof details?.stable === "boolean" ? details.stable : previous?.stable,
    windowTitle: typeof details?.windowTitle === "string" ? details.windowTitle : previous?.windowTitle,
    windowHandle: typeof details?.windowHandle === "string" ? details.windowHandle : previous?.windowHandle,
    elements,
    observationError: typeof details?.observationError === "string" ? details.observationError : undefined,
    screenshot: images?.[0] ?? previous?.screenshot,
    updatedAt: Date.now(),
  };
}

export function computerFromMessages(messages: UiMessage[]): ComputerState | null {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const calls = messages[messageIndex].toolCalls ?? [];
    for (let callIndex = calls.length - 1; callIndex >= 0; callIndex -= 1) {
      const call = calls[callIndex];
      if (!isGrokComputerTool(call.name)) continue;
      return computerFromResult({ images: call.images, details: call.details, isError: call.isError }, null, call.name);
    }
  }
  return null;
}
