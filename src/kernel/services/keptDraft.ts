import { localPathKey, redactSensitiveText } from "@qianji/protocol";

const PREFIX = "qianji:kept-draft:v1:";
const WEEK = 7 * 24 * 60 * 60 * 1000;

export interface KeptDraft {
  key: string;
  revision: string;
  expiresAt: number;
}

export function keptDraftKey(cwd: string, sessionId: string): string {
  return PREFIX + JSON.stringify([localPathKey(cwd), sessionId]);
}

function eligible(text: string): boolean {
  return Boolean(text.trim()) && redactSensitiveText(text) === text;
}

// Only explicit, text-only opt-ins are ever written. Expiration is enforced
// on open and on read, even if the app was closed for the whole week.
export function readKept(key: string, requireRead = false) {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    if (requireRead) throw new Error("无法读取本机草稿，未覆盖已有内容");
    return;
  }
  if (raw === null) return;
  try {
    const row = JSON.parse(raw);
    const now = Date.now();
    if (row && Number.isFinite(row.expiresAt) && row.expiresAt > now && row.expiresAt <= now + WEEK
      && typeof row.revision === "string" && row.revision.trim() && typeof row.text === "string" && eligible(row.text)) {
      const saved: KeptDraft = { key, expiresAt: row.expiresAt, revision: row.revision };
      return { saved, text: row.text as string };
    }
  } catch { /* Only discard an entry we successfully read. */ }
  forgetKept(key);
}

export function sweepKeptDrafts(): number {
  let next = Infinity;
  try {
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const key = window.localStorage.key(i);
      if (key?.startsWith(PREFIX)) next = Math.min(next, readKept(key)?.saved.expiresAt ?? Infinity);
    }
  } catch { /* A locked profile still supports the in-memory composer. */ }
  return next;
}

export function forgetKept(key: string): boolean {
  try {
    window.localStorage.removeItem(key);
    return true;
  } catch { return false; }
}

export function updateKept(key: string, text: string, previous?: KeptDraft): KeptDraft | undefined {
  const latest = readKept(key, true)?.saved;
  if (latest?.revision !== previous?.revision) {
    throw new Error(latest ? "另一窗口已更新草稿，这里的修改仅保留在本窗口" : "本机保留已结束，草稿仍在当前窗口");
  }
  if (!text.trim() || !eligible(text)) {
    if (previous && !forgetKept(key)) throw new Error("无法删除本机草稿，请检查本机存储权限");
    if (text.trim()) throw new Error("检测到可能的密钥，草稿仅保留在本窗口");
    return;
  }
  try {
    const revision = crypto.randomUUID();
    const expiresAt = previous?.expiresAt ?? Date.now() + WEEK;
    window.localStorage.setItem(key, JSON.stringify({ revision, expiresAt, text }));
    return { key, revision, expiresAt };
  } catch {
    if (previous) forgetKept(key);
    throw new Error("无法在本机保留草稿，关闭窗口前请先复制文字");
  }
}
