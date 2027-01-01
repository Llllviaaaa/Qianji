import { createContext } from "react";
import { readPermissionEnvelope } from "@qianji/protocol";
import { useAppStore } from "../../store";
import type { ProcessSegment } from "./messageHelpers";

export const PendingTool = createContext<string | null>(null);

/** A permission prompt has a tool name but no call id. Never guess between parallel calls. */
export function usePendingTool(working: boolean, sessionId: string | undefined, segments: ProcessSegment[]) {
  const request = useAppStore(state => working && sessionId !== undefined &&
    (sessionId === state.sessionId || sessionId === state.sessionFile || sessionId === "active")
    ? state.extensionRequest : null);
  if (request?.method !== "input") return null;
  const prompt = readPermissionEnvelope(request);
  if (prompt?.source !== "tool_guard" || !prompt.toolName) return null;
  const active = segments.flatMap(segment => segment.kind === "text" ? [] :
    segment.members.flatMap(({ step }) => step.kind === "tool" && step.call.running &&
      step.call.name === prompt.toolName ? [step.call.id] : []));
  return active.length === 1 ? active[0] : null;
}
