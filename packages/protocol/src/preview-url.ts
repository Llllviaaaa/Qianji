/** Which addresses the browser preview may open in its iframe. */

/** What the user typed in the address bar, with a scheme added when there is none. */
export function normalizePreviewUrl(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  // `localhost:5173` also looks like a scheme, so local hosts are recognised first.
  if (/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(trimmed)) return `http://${trimmed}`;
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

/** The port a project's dev server most likely uses, judged from its package.json. */
export function inferDevServerPort(pkgRaw: string): number {
  const portFlag = /--port(?:=|\s+)(\d{2,5})/.exec(pkgRaw) ?? /-p\s+(\d{2,5})/.exec(pkgRaw);
  if (portFlag?.[1] !== undefined) {
    const parsed = Number.parseInt(portFlag[1], 10);
    if (Number.isFinite(parsed) && parsed > 0 && parsed < 65536) return parsed;
  }
  if (/astro/i.test(pkgRaw)) return 4321;
  if (/next\b|nuxt|react-scripts/i.test(pkgRaw)) return 3000;
  if (/webpack-dev-server/i.test(pkgRaw)) return 8080;
  return 5173;
}
