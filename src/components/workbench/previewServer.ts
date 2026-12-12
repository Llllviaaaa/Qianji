import { inferDevServerPort, sanitizePreviewUrl } from "@qianji/protocol";

/** Only check one inferred loopback URL. A response says nothing about the app behind it. */
export async function checkPreviewServer(
  read: (path: string) => Promise<string>,
  signal: AbortSignal,
): Promise<{ url: string; state: "blocked" | "responded" | "unconfirmed" }> {
  const pkg = await read("package.json").catch(() => "");
  let viteConfig = "";
  for (const ext of ["ts", "js", "mts", "mjs", "cts", "cjs"]) {
    signal.throwIfAborted();
    viteConfig = await read(`vite.config.${ext}`).catch(() => "");
    if (viteConfig) break;
  }
  signal.throwIfAborted();
  const url = `http://127.0.0.1:${inferDevServerPort(pkg, viteConfig)}`;
  if (!sanitizePreviewUrl(url)) return { url, state: "blocked" };
  try {
    await fetch(url, {
      method: "HEAD",
      mode: "cors",
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]),
    });
    return { url, state: "responded" };
  } catch {
    return { url, state: "unconfirmed" };
  }
}
