import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * The `tar` that unpacks plugin archives. On Windows it is the system's bsdtar: a GNU tar
 * earlier on PATH (such as Git's) reads `C:\…` as a remote host and cannot open zip files.
 */
export function tarCommand(): string {
  if (process.platform !== "win32") return "tar";
  const system = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  return existsSync(system) ? system : "tar";
}
