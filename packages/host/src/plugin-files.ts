import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { readDirectoryIdentity } from "@qianji/kernel";

export function managedPluginsRoot(dataDir: string): string {
  return join(dataDir, "plugins");
}

export function managedPluginDirName(pluginId: string): string {
  return pluginId.replace(/^@/, "at-").replace(/[^a-zA-Z0-9._-]+/g, "__");
}

export function makeStagingDir(dataDir: string): string {
  const root = managedPluginsRoot(dataDir);
  mkdirSync(root, { recursive: true });
  const dir = join(root, `.staging-${Date.now()}-${randomBytes(4).toString("hex")}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Cleanup after a successful swap must not turn it into an apparent failed install. */
export function discardPluginStage(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    process.emitWarning(`无法清理插件暂存目录 ${path}`);
  }
}

/** Keep the old directory out of discovery, but available until activation has also succeeded. */
export function beginDirectorySwap(targetDir: string, sourceDir?: string) {
  mkdirSync(dirname(targetDir), { recursive: true });
  const backup = join(dirname(targetDir), ".backup-" + randomBytes(10).toString("hex"));
  const previous = readDirectoryIdentity(targetDir);
  const incoming = sourceDir ? readDirectoryIdentity(sourceDir) : undefined;
  const hasOld = previous !== undefined;
  if (hasOld) renameSync(targetDir, backup);
  try {
    if (sourceDir) renameSync(sourceDir, targetDir);
  } catch (error) {
    if (hasOld) renameSync(backup, targetDir);
    throw error;
  }
  function assertOwnership() {
    if (readDirectoryIdentity(targetDir) !== incoming || readDirectoryIdentity(backup) !== previous) {
      throw new Error("插件目录在操作期间已被其他程序更换，已保留文件，请检查 " + targetDir +
        (hasOld ? " 和 " + backup : ""));
    }
  }
  return {
    assertOwnership,
    finish() {
      assertOwnership();
      if (hasOld) discardPluginStage(backup);
    },
    restore() {
      assertOwnership();
      // A locked directory must never cause the old backup to be deleted.
      if (sourceDir && existsSync(targetDir)) renameSync(targetDir, sourceDir);
      if (hasOld) renameSync(backup, targetDir);
    },
  };
}
