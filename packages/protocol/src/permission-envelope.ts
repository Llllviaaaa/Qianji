/**
 * A permission request travels as an `input` UI request whose title is this
 * JSON envelope, so that a view without the permission plugin can still show it.
 * The plugin writes it; this is how every other view reads it.
 */
import type { PermissionDecisionKind, PermissionRiskLevel } from "./methods.ts";
import { isRecord } from "./utils.ts";

export const PERMISSION_ENVELOPE_KEY = "__qianjiPermission";
export const PERMISSION_PLACEHOLDER = "__qianjiPermission__";

export interface PermissionEnvelopeView {
  readonly source: "tool_guard" | "agent_request";
  readonly title: string;
  readonly message: string;
  readonly riskLevel: PermissionRiskLevel;
  readonly riskLabel: string;
  readonly showRiskBadge: boolean;
  readonly toolName?: string;
  readonly targetPath?: string;
  readonly reason?: string;
  readonly requestedAgentMode?: string;
  readonly requestedPermission?: string;
  readonly suggestedGrantLabel?: string;
  readonly allowSessionOption: boolean;
  readonly allowAlwaysOption: boolean;
  readonly allowDenyFeedback: boolean;
}

const RISK_LABELS: Record<PermissionRiskLevel, string> = { high: "高风险", medium: "中风险", low: "低风险" };

/** The text of `value` under `name`, if it is a non-empty string. */
function optionalText<K extends string>(value: Record<string, unknown>, name: K): { [key in K]?: string } {
  const text = value[name];
  return (typeof text === "string" && text !== "" ? { [name]: text } : {}) as { [key in K]?: string };
}

function trimmedText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** The permission request carried by a UI request, or `null` if it is an ordinary one. */
export function readPermissionEnvelope(request: {
  readonly method: string;
  readonly title?: string;
  readonly placeholder?: string;
}): PermissionEnvelopeView | null {
  const title = request.title ?? "";
  if (request.method !== "input") return null;
  if (request.placeholder !== PERMISSION_PLACEHOLDER && !title.includes(PERMISSION_ENVELOPE_KEY)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(title);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed[PERMISSION_ENVELOPE_KEY] !== 1) return null;
  const riskLevel = parsed.riskLevel === "high" || parsed.riskLevel === "low" ? parsed.riskLevel : "medium";
  const grantLabel = isRecord(parsed.suggestedGrant) ? trimmedText(parsed.suggestedGrant.label) : undefined;
  return {
    source: parsed.source === "agent_request" ? "agent_request" : "tool_guard",
    title: trimmedText(parsed.title) ?? "需要权限确认",
    message: typeof parsed.message === "string" ? parsed.message : "",
    riskLevel,
    riskLabel: trimmedText(parsed.riskLabel) ?? RISK_LABELS[riskLevel],
    showRiskBadge: parsed.showRiskBadge !== false,
    ...optionalText(parsed, "toolName"),
    ...optionalText(parsed, "targetPath"),
    ...optionalText(parsed, "reason"),
    ...optionalText(parsed, "requestedAgentMode"),
    ...optionalText(parsed, "requestedPermission"),
    ...(grantLabel === undefined ? {} : { suggestedGrantLabel: grantLabel }),
    allowSessionOption: parsed.allowSessionOption === true,
    allowAlwaysOption: parsed.allowAlwaysOption === true,
    allowDenyFeedback: parsed.allowDenyFeedback !== false,
  };
}

/** What the view sends back as the value of the UI request. */
export function permissionAnswer(decision: PermissionDecisionKind, feedback?: string): string {
  return JSON.stringify({ decision, ...(feedback ? { feedback } : {}) });
}
