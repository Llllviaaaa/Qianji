import { Buffer } from "node:buffer";
import { isAbsolute, join } from "node:path";
import { lstat, open, realpath, stat } from "node:fs/promises";

async function recent(path) {
  const handle = await open(path, "r");
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.min(16384, size));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, size - buffer.length);
    return buffer.toString("utf8", 0, bytesRead).trim().slice(-4000);
  } finally {
    await handle.close();
  }
}

export default async function journal({ method, config, params }) {
  if (method === "disconnect") return true;
  const dir = config.directory?.trim();
  if (!dir || !isAbsolute(dir) || !(await stat(dir).catch(() => null))?.isDirectory()) {
    return { connected: false, message: "请选择已有的本地目录" };
  }
  const path = join(await realpath(dir), "qianji-journal.md");
  const file = await lstat(path).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (file && (!file.isFile() || file.nlink !== 1)) throw new Error("日志必须是普通文件");
  if (method === "status" || method === "connect") return { connected: true, accountLabel: path };
  if (method === "patrol") {
    if (!file?.size || Date.now() - file.mtimeMs > 86_400_000) return [];
    return [{ title: "工作日志有更新", summary: (await recent(path)).slice(-280) }];
  }
  if (params.name === "journal_recent") return file ? await recent(path) : "还没有工作记录。";
  if (params.name !== "journal_append") throw new Error("未知操作");
  const note = params.args.note.trim();
  if (!note || note.length > 4000) throw new Error("笔记长度须在 1 至 4000 字之间");
  const handle = await open(path, file ? "a" : "ax", 0o600);
  try {
    const current = await handle.stat();
    if (file && (file.ino !== current.ino || file.dev !== current.dev)) throw new Error("日志文件已变化");
    await handle.writeFile("\n## " + new Date().toISOString() + "\n\n" + note + "\n");
  } finally {
    await handle.close();
  }
  return "已追加到工作日志";
}
