/**
 * Taken from the Pi engine's pidesktop-computer-core.ts, which went with Pi in P6c (ADR 0011).
 */
/**
 * Pure helpers shared by the Pi Desktop computer extension.
 *
 * Keep this file free of Pi runtime imports and of the native helper so unit
 * tests can load it directly, the same way pidesktop-rules.ts is split out of
 * pidesktop-guard.ts. The session gate below is the safety-relevant part:
 * observation is read-only, but anything that moves the pointer or presses a
 * key must go through an approved control session.
 */

export interface ComputerSession {
  mode: "idle" | "observe" | "control";
  sourceId: string | null;
  sourceKind: "screen" | "window" | null;
  windowTitle?: string;
  target?: WindowTarget;
}

export interface WindowTarget {
  windowHandle: string;
  processId: number;
}

export interface WindowActionResult {
  ok?: boolean;
  verification?: string;
  verified?: boolean | null;
  toggleState?: string;
}

/** Only matching live control evidence can confirm an effect. Older helpers
 * return { ok: true } for successful dispatch alone. */
export function windowReadback(op: string, result: WindowActionResult | null) {
  const expected = op === "set_value" ? "value" : op === "select" ? "selection"
    : op === "toggle" ? "toggle" : op === "scroll_y" ? "vertical_scroll" : "dispatch_only";
  const verification = result?.ok === true && result.verification === expected ? expected : "unavailable";
  const verified = verification !== "dispatch_only" && verification !== "unavailable" && typeof result?.verified === "boolean"
    ? result.verified : null;
  const toggleState = verification === "toggle" ? result?.toggleState : undefined;
  const toggle = toggleState === "on" || toggleState === "off" || toggleState === "indeterminate" ? { toggleState } : {};
  return { verified, verification, ...toggle };
}

export interface ElementBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ElementInfo {
  ref: string;
  role: string;
  name: string;
  value?: string;
  bounds: ElementBounds;
  enabled: boolean;
  focused: boolean;
  focusable: boolean;
  toggleState?: "on" | "off" | "indeterminate";
  selected?: boolean;
  patterns: string[];
}

export interface WindowInfo {
  title: string;
  handle: string;
  processId: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CaptureBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ComputerSource {
  id: string;
  kind: "screen" | "window";
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  target?: WindowTarget;
}

export const PRIMARY_SCREEN_ID = "screen:primary";

/** Elements listed in one observation before the rest are summarised away. */
export const MAX_LISTED_ELEMENTS = 80;

export const IDLE_SESSION: ComputerSession = {
  mode: "idle",
  sourceId: null,
  sourceKind: null,
};

/**
 * Throw unless the session permits this class of action. `observe` needs any
 * started session; `control` needs one the user approved for input.
 */
export function assertSessionAllows(session: ComputerSession, kind: "observe" | "control"): void {
  if (session.mode === "idle") {
    throw new Error("Start a computer session with computer_start before this action");
  }
  if (kind === "control" && session.mode !== "control") {
    throw new Error("Interactive input requires an approved computer_start control session");
  }
}

export function sessionSummary(session: ComputerSession) {
  return {
    mode: session.mode,
    sourceId: session.sourceId,
    sourceKind: session.sourceKind,
    windowTitle: session.windowTitle,
    ...session.target,
  };
}

/** Render an observation as the ref/role/name/bounds list the model reads. */
export function elementMapText(elements: ElementInfo[], offset = 0): string {
  if (!elements.length) return "No UI Automation controls exposed. For web content use the browser tools.";
  if (offset >= elements.length) return `No controls at offset ${offset}. Found ${elements.length} controls.`;
  const rows = elements.slice(offset, offset + MAX_LISTED_ELEMENTS).map((element) => {
    const name = (element.name || element.value || "unnamed").replace(/\s+/g, " ").slice(0, 160);
    const value = element.name && element.value && element.value !== element.name
      ? ` value=${JSON.stringify(element.value.slice(0, 160))}` : "";
    const actions = element.enabled ? element.patterns.join(",") || "read-only" : "disabled";
    const toggle = element.toggleState ? ` toggle=${element.toggleState}` : "";
    const selected = typeof element.selected === "boolean" ? ` selected=${element.selected}` : "";
    return `${element.ref} ${element.role} “${name}” [${actions}]${value}${toggle}${selected} bounds=(${element.bounds.x},${element.bounds.y},${element.bounds.width},${element.bounds.height})`;
  });
  if (elements.length > offset + rows.length) {
    rows.push(`More controls available. Call computer_inspect with offset=${offset + rows.length}.`);
  }
  return rows.join("\n");
}

/** The primary screen followed by every top-level window, in that order. */
export function sourcesFromCapture(capture: CaptureBounds, windows: WindowInfo[]): ComputerSource[] {
  return [
    {
      id: PRIMARY_SCREEN_ID,
      kind: "screen",
      title: "Primary desktop",
      x: capture.left,
      y: capture.top,
      width: capture.width,
      height: capture.height,
    },
    ...windows.map((window): ComputerSource => ({
      id: `window:${window.handle}`,
      kind: "window",
      target: { windowHandle: window.handle, processId: window.processId },
      title: window.title,
      x: window.x,
      y: window.y,
      width: window.width,
      height: window.height,
    })),
  ];
}
