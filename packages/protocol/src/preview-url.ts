/** Which addresses the browser preview may open in its iframe. */

/** What the user typed in the address bar, with a scheme added when there is none. */
export function normalizePreviewUrl(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  // `localhost:5173` also looks like a scheme, so local hosts are recognised first.
  if (/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(trimmed)) return `http://${trimmed}`;
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

const SHELL_HOSTS = ["tauri.localhost", "ipc.localhost", "asset.localhost"];

/**
 * `raw` if it is safe to embed in a `sandbox="allow-scripts allow-same-origin"` iframe, else null.
 * Only `http:`/`https:` pass. The desktop shell's IPC hosts and the renderer's own origin are
 * refused, so an untrusted page cannot reach `window.parent`.
 */
export function sanitizePreviewUrl(raw: string, hostOrigin?: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const hostname = parsed.hostname.toLowerCase();
  if (hostname === "" || SHELL_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`))) {
    return null;
  }
  const ownOrigin = hostOrigin ?? (globalThis as { location?: { origin?: string } }).location?.origin;
  if (ownOrigin && ownOrigin !== "null" && parsed.origin.toLowerCase() === ownOrigin.toLowerCase()) {
    return null;
  }
  return trimmed;
}

/** Read literal dev configuration only. Never execute a project's JavaScript to guess its port. */
export function inferDevServerPort(pkgRaw: string, viteConfig = ""): number {
  let command = pkgRaw;
  try {
    const scripts = JSON.parse(pkgRaw)?.scripts;
    const dev = scripts?.dev ?? scripts?.start ?? scripts?.serve;
    command = typeof dev === "string" ? dev : "";
  } catch {
    // A caller may also pass the command line directly.
  }
  const portFlag = /(?:^|\s)(?:--port|-p)(?:=|\s+)(\d{1,5})(?=\s|$)/.exec(command);
  const config = viteConfig.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
  const server = /\bserver["']?\s*:\s*\{((?:[^{}]|\{[^{}]*\})*)\}/.exec(config)?.[1];
  const setting = server?.replace(/\{[^{}]*\}/g, "").match(/\bport["']?\s*:\s*(\d{1,5})\s*(?:,|$)/);
  for (const value of [portFlag?.[1], setting?.[1]]) {
    const parsed = Number(value);
    if (parsed > 0 && parsed < 65536) return parsed;
  }
  const framework = command || pkgRaw;
  if (/\bastro\b/i.test(framework)) return 4321;
  if (/\b(?:next|nuxt|react-scripts)\b/i.test(framework)) return 3000;
  if (/webpack-dev-server/i.test(framework)) return 8080;
  return 5173;
}
