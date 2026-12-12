import { createHash } from "node:crypto";
import { closeSync, lstatSync, openSync, readdirSync, readlinkSync, readSync } from "node:fs";
import { join } from "node:path";
import { managedPluginDirName, managedPluginsRoot } from "./plugin-files.ts";

/** Include untracked, ignored and nested files (including .git), without following links.
 * Reuse one buffer even for large package archives or Git pack files. */
function installedTreeDigest(root: string): string | undefined {
  const hash = createHash("sha256");
  const chunk = Buffer.allocUnsafe(64 * 1024);
  function visit(path: string) {
    const entry = lstatSync(path);
    hash.update(JSON.stringify([path, entry.mode, entry.dev, entry.ino, entry.mtimeMs, entry.size]));
    if (entry.isSymbolicLink()) {
      hash.update(JSON.stringify(readlinkSync(path)));
    } else if (entry.isDirectory()) {
      for (const child of readdirSync(path).sort()) visit(join(path, child));
    } else if (entry.isFile()) {
      const fd = openSync(path, "r");
      try {
        let remaining = entry.size;
        while (remaining > 0) {
          const bytes = readSync(fd, chunk, 0, Math.min(chunk.length, remaining), null);
          if (!bytes) throw new Error("读取期间文件长度已变化");
          hash.update(chunk.subarray(0, bytes));
          remaining -= bytes;
        }
      } finally {
        closeSync(fd);
      }
    } else throw new Error("无法核对特殊文件");
  }
  if (!lstatSync(root, { throwIfNoEntry: false })) return undefined;
  visit(root);
  return hash.digest("hex");
}

/** Capture before copying or downloading. The second check and the swap must have no await between them. */
export function guardInstalledPlugin(dataDir: string, id: string) {
  const name = managedPluginDirName(id);
  if (!name || name.startsWith(".") || name.endsWith(".")) throw new Error("无效的插件目录标识");
  const directory = join(managedPluginsRoot(dataDir), name);
  const snapshot = () => {
    try {
      return installedTreeDigest(directory);
    } catch (error) {
      throw new Error(`无法核对插件 ${id} 的原目录，已停止更新。请检查文件是否正在写入。`, { cause: error });
    }
  };
  const original = snapshot();
  return {
    directory,
    check() {
      if (snapshot() !== original) throw new Error(`更新期间插件 ${id} 的原目录已变化，已停止替换。请确认本地修改后重试。`);
    },
  };
}
