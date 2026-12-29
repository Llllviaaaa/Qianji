import { containsSensitivePreference, localPathKey } from "@qianji/protocol";

export interface SavedResult {
  id: string;
  file: string;
  title: string;
  text: string;
  savedAt: number;
}

export const resultsKey = (cwd: string) => "qianji:project-results:v1:" + localPathKey(cwd);

function valid(row: SavedResult): boolean {
  return Boolean(row && typeof row.id === "string" && row.id && typeof row.file === "string"
    && row.file.startsWith("harness:") && typeof row.title === "string" && row.title.trim()
    && typeof row.text === "string" && row.text.trim() && Number.isSafeInteger(row.savedAt)
    && row.savedAt > 0 && row.savedAt <= 8.64e15);
}

// Read only on user interaction. Never parse all saved bodies while rendering a message or typing.
export function readResults(cwd: string): SavedResult[] {
  if (!cwd.trim()) throw new Error("请先打开项目");
  try {
    const value: unknown = JSON.parse(localStorage.getItem(resultsKey(cwd)) ?? "[]");
    if (Array.isArray(value) && value.every(valid) && new Set(value.map(row => row.id)).size === value.length) return value;
  } catch { /* A failed read must never replace a collection with an empty one. */ }
  throw new Error("暂时无法读取项目成果，原内容未改动");
}

function write(cwd: string, rows: SavedResult[]) {
  try {
    if (rows.length) localStorage.setItem(resultsKey(cwd), JSON.stringify(rows));
    else localStorage.removeItem(resultsKey(cwd));
  } catch {
    throw new Error("无法更新本机成果，请检查存储空间或权限");
  }
}

export function saveResult(cwd: string, row: SavedResult) {
  if (!valid(row)) throw new Error("请检查成果标题和正文");
  if (containsSensitivePreference(row.title) || containsSensitivePreference(row.text)) {
    throw new Error("检测到可能的密码或密钥，请先移除敏感内容");
  }
  const latest = readResults(cwd);
  if (latest.some(item => item.file === row.file && item.text === row.text && item.title === row.title)) return false;
  if (latest.some(item => item.id === row.id)) throw new Error("成果编号重复，请重新保存");
  write(cwd, [row, ...latest]);
  return true;
}

export function removeResult(cwd: string, id: string) {
  const next = readResults(cwd).filter(item => item.id !== id);
  write(cwd, next);
  return next;
}
