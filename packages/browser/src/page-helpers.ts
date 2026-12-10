/**
 * DOM snapshot serialization, element evaluation, keyboard mapping, URL/path
 * guards, and download-completion helpers for `@qianji/browser`.
 */
import { leavesDirectory } from "@qianji/kernel";
import { readdir } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { CdpClient } from "./cdp-client.ts";

export interface PageSnapshot {
  url: string;
  title: string;
  text: string;
  elements: Array<{
    ref: number;
    tag: string;
    role?: string;
    text: string;
    href?: string;
    placeholder?: string;
    value?: string;
    checked?: boolean;
    disabled?: boolean;
  }>;
}

export interface BrowserTab {
  id: string;
  title: string;
  url: string;
  active: boolean;
}

export function normalizeUrl(value: string): string {
  const input = value.trim();
  if (input === "about:blank" || /^data:(?:text\/(?:html|plain)|image\/(?:png|jpeg|gif|webp|svg\+xml))[;,]/i.test(input)) return input;
  const parsed = new URL(/^[a-z][a-z0-9+.-]*:/i.test(input) ? input : `https://${input}`);
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Only http and https pages are supported");
  return parsed.toString();
}

export function resolveWorkspacePath(value: string, workspaceRoot?: string): string {
  const workspace = workspaceRoot?.trim();
  if (!workspace) throw new Error("Browser file actions require a workspace root");
  const root = resolve(workspace);
  const target = isAbsolute(value) ? resolve(value) : resolve(root, value);
  const pathFromRoot = relative(root, target);
  if (leavesDirectory(pathFromRoot)) {
    throw new Error(`Browser file action is outside the workspace: ${value}`);
  }
  return target;
}

export async function waitForDownload(directory: string, before: Set<string>): Promise<string> {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const entries = await readdir(directory);
    const completed = entries.find((name) => !before.has(name) && !name.endsWith(".crdownload") && !name.endsWith(".tmp"));
    if (completed) return join(directory, completed);
    await delay(100);
  }
  throw new Error("Timed out waiting for the browser download to complete");
}

export async function inspectPageSnapshot(cdp: CdpClient): Promise<PageSnapshot> {
  const expression = `(() => {
      const clean = (value) => String(value || "").replace(/\\s+/g, " ").trim();
      const candidates = Array.from(document.querySelectorAll("a,button,input,textarea,select,summary,[role],[tabindex],[contenteditable='true']"))
        .filter((element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden");
      const elements = candidates.slice(0, 300).map((element, index) => {
        const ref = index + 1;
        element.setAttribute("data-qianji-ref", String(ref));
        const tag = element.tagName.toLowerCase();
        const role = element.getAttribute("role") || undefined;
        const text = clean(element.innerText || element.getAttribute("aria-label") || element.getAttribute("title") || element.getAttribute("name") || element.getAttribute("placeholder"));
        const href = element instanceof HTMLAnchorElement ? element.href : undefined;
        const placeholder = element.getAttribute("placeholder") || undefined;
        const value = "value" in element ? clean(element.value).slice(0, 180) : undefined;
        const checked = "checked" in element ? Boolean(element.checked) : undefined;
        const disabled = "disabled" in element ? Boolean(element.disabled) : element.getAttribute("aria-disabled") === "true";
        return { ref, tag, role, text: text.slice(0, 180), href, placeholder, value, checked, disabled };
      });
      return {
        url: location.href,
        title: document.title,
        text: clean(document.body?.innerText).slice(0, 16000),
        elements,
      };
    })()`;
  const response = await cdp.send<{ result?: { value?: PageSnapshot } }>("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (!response.result?.value) throw new Error("Could not inspect the current page");
  return response.result.value;
}

export function elementExpression(ref: number | undefined, selector: string | undefined, operation: string): string {
  if (!ref && !selector?.trim()) throw new Error("Provide an element ref from inspect or a CSS selector");
  const lookup = ref
    ? `document.querySelector('[data-qianji-ref="${ref}"]')`
    : `document.querySelector(${JSON.stringify(selector?.trim())})`;
  return `(() => {
    const element = ${lookup};
    if (!element) return false;
    ${operation}
  })()`;
}

export async function evaluateValue<T>(cdp: CdpClient, expression: string, message: string): Promise<T> {
  const response = await cdp.send<{ result?: { value?: T }; exceptionDetails?: unknown }>("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (response.result?.value === undefined || response.result.value === false || response.exceptionDetails) throw new Error(message);
  return response.result.value as T;
}

export async function evaluateBoolean(cdp: CdpClient, expression: string, message: string): Promise<void> {
  await evaluateValue<boolean>(cdp, expression, message);
}

export async function elementPoint(cdp: CdpClient, ref?: number, selector?: string): Promise<{ x: number; y: number }> {
  const expression = elementExpression(ref, selector, `
    element.scrollIntoView({ block: "center", inline: "center" });
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  `);
  const point = await evaluateValue<{ x: number; y: number }>(cdp, expression, "Could not locate the requested element");
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error("The requested element has invalid screen coordinates");
  return point;
}

export function keyEvent(combo: string): { key: string; code: string; windowsVirtualKeyCode: number; nativeVirtualKeyCode: number; modifiers: number; text?: string } {
  const parts = combo.split("+").map((part) => part.trim()).filter(Boolean);
  const keyName = parts.pop();
  if (!keyName) throw new Error("press requires a key or key combination");
  let modifiers = 0;
  for (const modifier of parts) {
    const normalized = modifier.toLowerCase();
    if (normalized === "alt") modifiers |= 1;
    else if (normalized === "ctrl" || normalized === "control") modifiers |= 2;
    else if (normalized === "meta" || normalized === "cmd" || normalized === "win") modifiers |= 4;
    else if (normalized === "shift") modifiers |= 8;
    else throw new Error(`Unsupported key modifier: ${modifier}`);
  }
  const named: Record<string, [string, string, number]> = {
    enter: ["Enter", "Enter", 13], tab: ["Tab", "Tab", 9], escape: ["Escape", "Escape", 27], esc: ["Escape", "Escape", 27],
    space: [" ", "Space", 32], backspace: ["Backspace", "Backspace", 8], delete: ["Delete", "Delete", 46],
    arrowup: ["ArrowUp", "ArrowUp", 38], up: ["ArrowUp", "ArrowUp", 38], arrowdown: ["ArrowDown", "ArrowDown", 40], down: ["ArrowDown", "ArrowDown", 40],
    arrowleft: ["ArrowLeft", "ArrowLeft", 37], left: ["ArrowLeft", "ArrowLeft", 37], arrowright: ["ArrowRight", "ArrowRight", 39], right: ["ArrowRight", "ArrowRight", 39],
    home: ["Home", "Home", 36], end: ["End", "End", 35], pageup: ["PageUp", "PageUp", 33], pagedown: ["PageDown", "PageDown", 34],
  };
  for (let index = 1; index <= 12; index += 1) named[`f${index}`] = [`F${index}`, `F${index}`, 111 + index];
  const lower = keyName.toLowerCase();
  const mapped = named[lower];
  if (mapped) return { key: mapped[0], code: mapped[1], windowsVirtualKeyCode: mapped[2], nativeVirtualKeyCode: mapped[2], modifiers };
  if ([...keyName].length !== 1) throw new Error(`Unsupported browser key: ${keyName}`);
  const upper = keyName.toUpperCase();
  const keyCode = upper.charCodeAt(0);
  const code = /[A-Z]/.test(upper) ? `Key${upper}` : /[0-9]/.test(upper) ? `Digit${upper}` : keyName;
  return { key: keyName, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers, text: modifiers === 0 ? keyName : undefined };
}

export function tabsText(tabs: BrowserTab[]): string {
  return tabs.map((tab) => `${tab.active ? "*" : "-"} ${tab.id} · ${tab.title} · ${tab.url}`).join("\n") || "(no tabs)";
}

export function parseElementRef(ref: unknown): number | undefined {
  if (typeof ref === "number" && Number.isInteger(ref) && ref >= 1) return ref;
  if (typeof ref === "string") {
    const match = /^e?(\d+)$/i.exec(ref.trim());
    if (match) return Number(match[1]);
  }
  return undefined;
}

export function grokSnapshotText(snapshot: PageSnapshot): string {
  const elements = snapshot.elements
    .map((element) => {
      const state = [element.role ? `role=${element.role}` : "", element.value ? `value=${JSON.stringify(element.value)}` : "", element.checked !== undefined ? `checked=${element.checked}` : "", element.disabled ? "disabled" : ""].filter(Boolean).join(" ");
      return `[e${element.ref}] <${element.tag}${state ? ` ${state}` : ""}> ${element.text || element.placeholder || "(no label)"}${element.href ? ` -> ${element.href}` : ""}`;
    })
    .join("\n");
  return `URL: ${snapshot.url}\nTitle: ${snapshot.title || "(untitled)"}\n\nPage text:\n${snapshot.text || "(empty)"}\n\nInteractive elements:\n${elements || "(none)"}`;
}
