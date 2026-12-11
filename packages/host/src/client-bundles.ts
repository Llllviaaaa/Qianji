/**
 * Compiles and serves plugin client UI bundles (`/plugins/<id>/client.js`) and
 * static assets (`/plugins/<id>/assets/*`) with ETag revalidation (ADR 0016).
 */
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, resolve } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import { CLIENT_SHARED_EXTERNALS } from "@qianji/protocol";
import { bundleClientEntryToCjs, looksLikeEsmSource, wrapInModuleLoader } from "./client-bundle-compiler.ts";
import { resolveInsideDir } from "./plugin-manifest.ts";
import { canonicalPath, pathComparisonKey } from "./plugin-paths.ts";
import "./web-server.ts";

export { CLIENT_SHARED_EXTERNALS };

export interface CompiledClientBundle {
  code: string;
  etag: string;
}

interface FileStamp {
  path: string;
  mtimeMs: number;
  size: number;
}

interface CachedBundle extends CompiledClientBundle {
  pluginDir: string;
  entryFile: string;
  trackedFiles: FileStamp[];
  revision: number;
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webm": "video/webm",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function shortSha1(input: string | Buffer): string {
  return createHash("sha1").update(input).digest("hex").slice(0, 12);
}

async function collectFileStamps(paths: Iterable<string>): Promise<FileStamp[]> {
  const unique = [...new Set([...paths].map((p) => resolve(p)))].sort();
  const stamps: FileStamp[] = [];
  for (const filePath of unique) {
    try {
      const info = await stat(filePath);
      stamps.push({ path: filePath, mtimeMs: info.mtimeMs, size: info.size });
    } catch {
      // File disappeared or virtual path: record sentinel so cache invalidates if needed.
      stamps.push({ path: filePath, mtimeMs: -1, size: -1 });
    }
  }
  return stamps;
}

async function stampsMatch(recorded: readonly FileStamp[]): Promise<boolean> {
  if (recorded.length === 0) return false;
  for (const item of recorded) {
    try {
      const info = await stat(item.path);
      if (info.mtimeMs !== item.mtimeMs || info.size !== item.size) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

export class ClientBundleRegistry {
  private readonly cache = new Map<string, CachedBundle>();
  private readonly dirRevisions = new Map<string, number>();

  /** Bump the revision of `pluginDir` so multi-file edits invalidate cached client bundles. */
  invalidateDir(pluginDir: string): void {
    const dirKey = pathComparisonKey(pluginDir);
    const next = (this.dirRevisions.get(dirKey) ?? 0) + 1;
    this.dirRevisions.set(dirKey, next);
    for (const [key, cached] of this.cache) {
      if (pathComparisonKey(cached.pluginDir) === dirKey) this.cache.delete(key);
    }
  }

  clear(): void {
    this.cache.clear();
    this.dirRevisions.clear();
  }

  async compile(pluginId: string, pluginDir: string, entryFile: string): Promise<CompiledClientBundle> {
    await stat(entryFile);
    const dirKey = pathComparisonKey(pluginDir);
    const revision = this.dirRevisions.get(dirKey) ?? 0;
    const cacheKey = `${pluginId}::${pathComparisonKey(entryFile)}`;
    const existing = this.cache.get(cacheKey);
    if (existing !== undefined && existing.revision === revision && (await stampsMatch(existing.trackedFiles))) {
      return { code: existing.code, etag: existing.etag };
    }

    const raw = await readFile(entryFile, "utf8");
    let code: string;
    let trackedPaths: Set<string>;
    if ((entryFile.endsWith(".js") || entryFile.endsWith(".cjs")) && raw.includes("__ModuleLoader__.load(")) {
      code = raw;
      trackedPaths = new Set([canonicalPath(entryFile)]);
    } else if (!looksLikeEsmSource(entryFile, raw)) {
      code = wrapInModuleLoader(pluginId, raw, "client.js");
      trackedPaths = new Set([canonicalPath(entryFile)]);
    } else {
      const bundled = await bundleClientEntryToCjs(pluginId, pluginDir, entryFile);
      code = wrapInModuleLoader(pluginId, bundled.cjs, "client.js");
      trackedPaths = bundled.inputs;
    }

    const etag = `"${shortSha1(code)}"`;
    const trackedFiles = await collectFileStamps(trackedPaths);
    this.cache.set(cacheKey, {
      pluginDir: canonicalPath(pluginDir),
      entryFile: canonicalPath(entryFile),
      trackedFiles,
      revision,
      code,
      etag,
    });
    return { code, etag };
  }
}

export interface ClientRouteTarget {
  id: string;
  dir: string;
  clientEntry?: string;
  assetsDir?: string;
}

function browserFenceAllows(req: IncomingMessage): boolean {
  const fetchSite = req.headers["sec-fetch-site"];
  if (typeof fetchSite === "string" && fetchSite !== "same-origin" && fetchSite !== "none") {
    return false;
  }
  return true;
}

export function createPluginsHttpHandler(
  bundles: ClientBundleRegistry,
  resolveTarget: (pluginId: string, workspace?: string) => ClientRouteTarget | undefined,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    if (!browserFenceAllows(req)) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      res.end("forbidden");
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
      res.end("method not allowed");
      return;
    }

    const parsedUrl = new URL(req.url ?? "/", "http://harness.internal");
    const pathname = parsedUrl.pathname;
    const workspace = parsedUrl.searchParams.get("workspace") ?? undefined;

    const clientMatch = /^\/plugins\/([^/]+)\/client\.js$/.exec(pathname);
    if (clientMatch !== null && clientMatch[1] !== undefined) {
      let pluginId: string;
      try {
        pluginId = decodeURIComponent(clientMatch[1]);
      } catch {
        res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
        res.end("bad plugin id");
        return;
      }
      const target = resolveTarget(pluginId, workspace);
      if (target === undefined || target.clientEntry === undefined) {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        res.end("not found");
        return;
      }
      const compiled = await bundles.compile(target.id, target.dir, target.clientEntry);
      if (req.headers["if-none-match"] === compiled.etag) {
        res.writeHead(304, { "cache-control": "no-cache", etag: compiled.etag });
        res.end();
        return;
      }
      res.writeHead(200, {
        "content-type": "text/javascript; charset=utf-8",
        "cache-control": "no-cache",
        etag: compiled.etag,
      });
      res.end(req.method === "HEAD" ? undefined : compiled.code);
      return;
    }

    const assetMatch = /^\/plugins\/([^/]+)\/assets\/(.+)$/.exec(pathname);
    if (assetMatch !== null && assetMatch[1] !== undefined && assetMatch[2] !== undefined) {
      let pluginId: string;
      let relAsset: string;
      try {
        pluginId = decodeURIComponent(assetMatch[1]);
        relAsset = decodeURIComponent(assetMatch[2]);
      } catch {
        res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
        res.end("bad path");
        return;
      }
      const target = resolveTarget(pluginId, workspace);
      if (target === undefined || target.assetsDir === undefined) {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        res.end("not found");
        return;
      }
      const resolvedFile = resolveInsideDir(target.assetsDir, relAsset);
      if (resolvedFile === undefined) {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        res.end("not found");
        return;
      }
      const fileInfo = await stat(resolvedFile);
      if (!fileInfo.isFile()) {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        res.end("not found");
        return;
      }
      const body = await readFile(resolvedFile);
      const etag = `"${shortSha1(body)}"`;
      if (req.headers["if-none-match"] === etag) {
        res.writeHead(304, { "cache-control": "no-cache", etag });
        res.end();
        return;
      }
      const mime = MIME_BY_EXT[extname(resolvedFile).toLowerCase()] ?? "application/octet-stream";
      res.writeHead(200, {
        "content-type": mime,
        "cache-control": "no-cache",
        etag,
      });
      res.end(req.method === "HEAD" ? undefined : body);
      return;
    }

    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
  };
}

export function registerPluginsHttpRoute(
  ctx: Context,
  bundles: ClientBundleRegistry,
  resolveTarget: (pluginId: string, workspace?: string) => ClientRouteTarget | undefined,
): { dispose(): unknown } {
  return ctx.plugin({
    name: "qianji-plugins-http-bridge",
    inject: ["webServer"],
    apply: (innerCtx: Context) => {
      innerCtx.effect(
        () => innerCtx.webServer.register({
          kind: "prefix",
          path: "/plugins",
          handler: createPluginsHttpHandler(bundles, resolveTarget),
        }),
        "plugins /plugins/* http handler",
      );
    },
  });
}
