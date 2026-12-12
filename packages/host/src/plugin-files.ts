import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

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

/** Keep the old directory until the metadata write has also succeeded. */
export function atomicReplaceDir(sourceDir: string, targetDir: string, commit?: () => void): void {
  mkdirSync(dirname(targetDir), { recursive: true });
  const backupDir = join(dirname(targetDir), ".backup-" + randomBytes(10).toString("hex"));
  const hasOld = existsSync(targetDir);
  if (hasOld) renameSync(targetDir, backupDir);
  try {
    renameSync(sourceDir, targetDir);
    try {
      commit?.();
    } catch (error) {
      renameSync(targetDir, sourceDir);
      throw error;
    }
  } catch (error) {
    if (hasOld && !existsSync(targetDir)) renameSync(backupDir, targetDir);
    throw error;
  }
  if (hasOld) rmSync(backupDir, { recursive: true, force: true });
}
