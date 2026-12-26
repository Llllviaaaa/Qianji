/** Markdown backing files belong only to generated local spaces. */
import {
  appendFileSync, closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "@qianji/kernel";
import { ErrorCode, type BotSpaceSummary } from "@qianji/protocol";
import { RpcError } from "@qianji/rpc";
import { truncateCodepoints } from "./store-text.ts";

/** The document is already changed. A failed index write must not invite replay. */
export function persistSpaceIndex(store: { persist(): void }, action: "append" | "create" | "delete", id: string): void {
  try {
    store.persist();
  } catch (cause) {
    const status = {
      append: "笔记正文已写入，空间索引保存失败。请先核对文档，不要重复追加。",
      create: "空间文档已创建，空间索引保存失败。请先核对文档，不要重复创建。",
      delete: "空间文档已删除或不存在，空间索引保存失败。请先核对空间列表，不要重复删除。",
    }[action];
    const error = new RpcError(ErrorCode.InternalError, status + "（spaces/" + id + ".md）", "space-index-" + action);
    error.cause = cause;
    throw error;
  }
}

export function localSpaceId(id: string): boolean {
  return /^space-[0-9a-f]{8}$/i.test(id);
}

function spaceFile(workspace: string, id: string, create = false) {
  if (!localSpaceId(id)) throw new Error("空间标识无效，请核对空间");
  const dir = join(workspace, "spaces");
  if (create) mkdirSync(dir, { recursive: true });
  const folder = lstatSync(dir, { throwIfNoEntry: false });
  if (folder && !folder.isDirectory()) throw new Error("空间目录无效，请检查目录或链接");
  const file = join(dir, id + ".md");
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error("空间文档无效，请检查文件或链接");
  return { file, stat };
}

export function createSpaceDocument(workspace: string, space: BotSpaceSummary): void {
  const { file, stat } = spaceFile(workspace, space.id, true);
  if (stat) throw new Error("空间文档已存在，请重新创建");
  writeFileAtomic(file, "# " + space.title + "\n\n" + space.description + "\n");
}

export function deleteSpaceDocument(workspace: string, id: string): void {
  const { file, stat } = spaceFile(workspace, id);
  if (stat) unlinkSync(file);
}

export function appendSpaceNote(
  workspace: string, spaces: BotSpaceSummary[], title: string, note: string | undefined,
): BotSpaceSummary {
  if (!note?.trim()) throw new Error("请提供要追加的空间笔记");
  const key = title.trim().toLowerCase();
  const matches = spaces.filter(space => space.title.trim().toLowerCase() === key);
  const [space] = matches;
  if (!space) throw new Error("未找到同名空间，请核对完整标题");
  if (matches.length > 1) throw new Error("存在多个同名空间，无法确定要更新的文档");
  const { file, stat } = spaceFile(workspace, space.id);
  if (!stat) throw new Error("空间文档已移走或删除，未追加笔记");
  // Append to the existing file only. A rewrite from the preview would lose
  // edits made in another editor, and a missing file must never be recreated.
  const fd = openSync(file, constants.O_WRONLY | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== stat.dev || opened.ino !== stat.ino) {
      throw new Error("空间文档发生变化，请重试");
    }
    appendFileSync(fd, "\n" + note + "\n");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  const description = space.description + " · " + truncateCodepoints(note, 120);
  if (space.handoff?.summary === space.description) space.handoff.summary = description;
  space.description = description;
  space.updatedAt = Date.now();
  space.updatedLabel = "刚刚";
  return space;
}
