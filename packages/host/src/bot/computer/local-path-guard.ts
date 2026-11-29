/**
 * Asymmetric local filesystem path guard with dual lexical + nearest-ancestor
 * `fs.realpath` symlink verification (`packages/host/src/bot/computer/local-path-guard.ts`).
 *
 * - Read / list / `copy_to_box`: permitted across the user's machine EXCEPT a fixed
 *   credential deny-list (SSH/GPG/cloud/GitHub CLI keys, OS keychains, Windows
 *   Credentials/Protect/Vault, browser cookies & login databases, credential files,
 *   and Qianji's own `dataDir` outside the Bot workspace).
 * - Write / `copy_from_box`: strictly confined inside `botWorkspaceDir`.
 */
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export class LocalPathGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocalPathGuardError";
  }
}

export const SENSITIVE_LOCAL_RULES = Object.freeze({
  homeDirs: [
    ".ssh",
    ".gnupg",
    ".aws",
    ".azure",
    ".kube",
    ".docker",
    ".config/gh",
    ".config/gcloud",
    ".password-store",
    ".rokbot-local",
    ".qianji",
    ".local/share/keyrings",
    "Library/Keychains",
    "Library/Cookies",
    "AppData/Roaming/Microsoft/Credentials",
    "AppData/Local/Microsoft/Credentials",
    "AppData/Roaming/Microsoft/Protect",
    "AppData/Local/Microsoft/Vault",
  ],
  systemDirs: ["/Library/Keychains"],
  fileNames: [
    "auth.json",
    "credentials.json",
    "secrets.json",
    "secrets.dat",
    "model.env",
    "setup-key",
    "android-signing.json",
    ".admin-password",
    ".netrc",
    ".git-credentials",
    "login data",
    "login data for account",
    "web data",
    "cookies",
    "cookies.sqlite",
    "cookies.binarycookies",
    "logins.json",
    "key3.db",
    "key4.db",
  ],
  filePrefixes: ["setup-key."],
});

const SENSITIVE_NOTE =
  "Qianji never reads or copies SSH/GPG keys, cloud or GitHub credentials, keychains, browser password/cookie stores, credential files, or Qianji's own internal data outside the workspace.";

function isInsideDir(
  api: typeof path.win32 | typeof path.posix,
  fold: (v: string) => string,
  base: string,
  candidate: string,
): boolean {
  const rel = api.relative(fold(api.resolve(base)), fold(api.resolve(candidate)));
  return rel === "" || (!rel.startsWith(`..${api.sep}`) && rel !== ".." && !api.isAbsolute(rel));
}

export function sensitiveLocalPath(
  target: string,
  options: {
    roots?: readonly string[];
    dataDir?: string;
    homes?: readonly string[];
    platform?: NodeJS.Platform;
  } = {},
): string | undefined {
  const platform = options.platform ?? process.platform;
  const api = platform === "win32" ? path.win32 : path.posix;
  const fold = platform === "linux" ? (v: string) => v : (v: string) => v.toLowerCase();
  const baseName = fold(api.basename(target));

  if (
    SENSITIVE_LOCAL_RULES.fileNames.includes(baseName) ||
    SENSITIVE_LOCAL_RULES.filePrefixes.some((prefix) => baseName.startsWith(prefix))
  ) {
    return `a credentials file named ${api.basename(target)}`;
  }

  const allowedRoots = (options.roots ?? []).filter((r): r is string => Boolean(r));
  const insideAllowedRoot = allowedRoots.some((root) => isInsideDir(api, fold, root, target));

  if (options.dataDir && !insideAllowedRoot && isInsideDir(api, fold, options.dataDir, target)) {
    return "Qianji's own application data folder";
  }

  const homes = options.homes && options.homes.length > 0 ? options.homes : [homedir()];
  for (const home of homes) {
    for (const relDir of SENSITIVE_LOCAL_RULES.homeDirs) {
      const fullDir = api.join(home, ...relDir.split("/"));
      if (relDir === ".qianji" && insideAllowedRoot) continue;
      if (isInsideDir(api, fold, fullDir, target)) {
        return `~/${relDir}`;
      }
    }
  }

  if (platform !== "win32") {
    for (const sysDir of SENSITIVE_LOCAL_RULES.systemDirs) {
      if (isInsideDir(api, fold, sysDir, target)) return sysDir;
    }
  }

  return undefined;
}

export function normalizeLocalPath(root: string | undefined, requested: string): string {
  if (typeof requested !== "string" || requested.trim() === "") {
    throw new LocalPathGuardError("File path is required");
  }
  let normalized = requested.trim();
  if (normalized.startsWith("file://")) {
    try {
      normalized = fileURLToPath(normalized);
    } catch {
      // Keep original string if malformed URI.
    }
  }
  normalized = normalized.replace(/^~(?=$|\/|\\)/, homedir());
  return root && !path.isAbsolute(normalized) ? path.resolve(root, normalized) : path.resolve(normalized);
}

/** Resolve symlinks/junctions on the nearest existing ancestor so nonexistent child paths cannot bypass checks. */
export async function realpathNearest(targetPath: string): Promise<string> {
  const suffix: string[] = [];
  let current = targetPath;
  for (;;) {
    try {
      const resolved = await realpath(current);
      return suffix.length === 0 ? resolved : path.join(resolved, ...suffix.reverse());
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw err;
      const parent = path.dirname(current);
      if (parent === current) return targetPath;
      suffix.push(path.basename(current));
      current = parent;
    }
  }
}

export async function resolveLocalReadPath(params: {
  root?: string;
  dataDir?: string;
  path: string;
  homes?: readonly string[];
}): Promise<string> {
  const { root, dataDir, path: requested, homes } = params;
  const resolved = normalizeLocalPath(root, requested);
  const roots = root ? [root] : [];

  const lexicalHit = sensitiveLocalPath(resolved, { roots, dataDir, homes });
  if (lexicalHit !== undefined) {
    throw new LocalPathGuardError(`Refused: ${requested} is a sensitive path (${lexicalHit}). ${SENSITIVE_NOTE}`);
  }

  const realTarget = await realpathNearest(resolved);
  const realRoot = root ? await realpathNearest(root).catch(() => root) : undefined;
  const realDataDir = dataDir ? await realpathNearest(dataDir).catch(() => dataDir) : undefined;
  const baseHomes = homes && homes.length > 0 ? [...homes] : [homedir()];
  const effectiveHomes: string[] = [];
  for (const h of [...baseHomes, homedir()]) {
    if (!effectiveHomes.includes(h)) effectiveHomes.push(h);
    const realH = await realpathNearest(h).catch(() => h);
    if (!effectiveHomes.includes(realH)) effectiveHomes.push(realH);
  }

  const realRoots = [root, realRoot].filter((r): r is string => Boolean(r));
  const realHit =
    sensitiveLocalPath(realTarget, { roots: realRoots, dataDir: realDataDir ?? dataDir, homes: effectiveHomes }) ??
    (realDataDir && dataDir && realDataDir !== dataDir
      ? sensitiveLocalPath(realTarget, { roots: realRoots, dataDir, homes: effectiveHomes })
      : undefined);

  if (realHit !== undefined) {
    throw new LocalPathGuardError(
      `Refused: ${requested} resolves through a symlink to ${realTarget}, a sensitive path (${realHit}). ${SENSITIVE_NOTE}`,
    );
  }
  return resolved;
}

export async function resolveLocalWritePath(params: { root: string; path: string }): Promise<string> {
  const { root, path: requested } = params;
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = normalizeLocalPath(resolvedRoot, requested);
  const fold = process.platform === "linux" ? (v: string) => v : (v: string) => v.toLowerCase();
  const api = process.platform === "win32" ? path.win32 : path.posix;

  if (!isInsideDir(api, fold, resolvedRoot, resolvedTarget)) {
    throw new LocalPathGuardError(
      `Refused to write ${requested}: files written or copied onto this computer stay strictly inside the local workspace (${resolvedRoot}).`,
    );
  }

  const realRoot = await realpathNearest(resolvedRoot).catch(() => resolvedRoot);
  const realTarget = await realpathNearest(resolvedTarget);
  if (!isInsideDir(api, fold, realRoot, realTarget)) {
    throw new LocalPathGuardError(
      `Refused to write ${requested}: it resolves through a symlink outside the local workspace (${resolvedRoot}).`,
    );
  }
  return resolvedTarget;
}
