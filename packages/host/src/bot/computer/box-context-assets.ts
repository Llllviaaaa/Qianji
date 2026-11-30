/**
 * Resolves or materializes the Docker build context (`deploy/box/`) for the
 * local Linux virtual desktop (`qianji-box:local`).
 *
 * In source checkouts, points directly to `deploy/box/`. In packaged desktop
 * builds (`qianji-harness.exe`), materializes the build-time embedded assets
 * into `<dataDir>/bot/box-build-context/` atomically with SHA-256 caching.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

declare const QIANJI_BUNDLED_BOX_DOCKERFILE: string | undefined;
declare const QIANJI_BUNDLED_BOX_DAEMON_MJS: string | undefined;
declare const QIANJI_BUNDLED_BOX_DESKTOP_SESSION_PY: string | undefined;

export interface BoxBuildContextAssets {
  readonly dockerfile: string;
  readonly boxDaemonMjs: string;
  readonly desktopSessionPy: string;
}

function readBundledAssets(): BoxBuildContextAssets | null {
  const dockerfile =
    typeof QIANJI_BUNDLED_BOX_DOCKERFILE === "string" ? QIANJI_BUNDLED_BOX_DOCKERFILE : "";
  const boxDaemonMjs =
    typeof QIANJI_BUNDLED_BOX_DAEMON_MJS === "string" ? QIANJI_BUNDLED_BOX_DAEMON_MJS : "";
  const desktopSessionPy =
    typeof QIANJI_BUNDLED_BOX_DESKTOP_SESSION_PY === "string" ? QIANJI_BUNDLED_BOX_DESKTOP_SESSION_PY : "";
  if (dockerfile.trim() === "" || boxDaemonMjs.trim() === "" || desktopSessionPy.trim() === "") {
    return null;
  }
  return { dockerfile, boxDaemonMjs, desktopSessionPy };
}

function writeAtomicUtf8(targetPath: string, content: string): void {
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, content, "utf8");
  renameSync(tmpPath, targetPath);
}

export function materializeBoxBuildContext(
  dataDir: string,
  assets: BoxBuildContextAssets,
): string {
  const contextDir = join(dataDir, "bot", "box-build-context");
  mkdirSync(contextDir, { recursive: true });
  const digest = createHash("sha256")
    .update(assets.dockerfile)
    .update("\0")
    .update(assets.boxDaemonMjs)
    .update("\0")
    .update(assets.desktopSessionPy)
    .digest("hex");

  const hashFile = join(contextDir, ".manifest-hash");
  const dockerfilePath = join(contextDir, "Dockerfile");
  const daemonPath = join(contextDir, "box-daemon.mjs");
  const sessionPath = join(contextDir, "desktop-session.py");
  if (
    existsSync(hashFile) &&
    existsSync(dockerfilePath) &&
    existsSync(daemonPath) &&
    existsSync(sessionPath)
  ) {
    try {
      if (readFileSync(hashFile, "utf8").trim() === digest) {
        return contextDir;
      }
    } catch {
      // Rewrite below if hash cannot be read.
    }
  }

  writeAtomicUtf8(dockerfilePath, assets.dockerfile);
  writeAtomicUtf8(daemonPath, assets.boxDaemonMjs);
  writeAtomicUtf8(sessionPath, assets.desktopSessionPy);
  writeAtomicUtf8(hashFile, `${digest}\n`);
  return contextDir;
}

export function resolveBoxBuildContextDir(
  dataDir: string,
  options?: {
    readonly skipRepoLookup?: boolean;
    readonly bundledOverride?: BoxBuildContextAssets | null;
  },
): string | undefined {
  if (options?.skipRepoLookup !== true) {
    const candidates = [
      resolve(process.cwd(), "deploy", "box"),
      ...(typeof import.meta.dirname === "string"
        ? [resolve(import.meta.dirname, "..", "..", "..", "..", "..", "deploy", "box")]
        : []),
    ];
    const repoDir = candidates.find((dir) => existsSync(join(dir, "Dockerfile")));
    if (repoDir !== undefined) return repoDir;
  }

  const assets =
    options?.bundledOverride !== undefined ? options.bundledOverride : readBundledAssets();
  if (assets === null) return undefined;
  return materializeBoxBuildContext(dataDir, assets);
}
