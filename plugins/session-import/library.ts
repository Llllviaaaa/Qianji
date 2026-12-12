import { ImportIssue, type Transcript } from "./parser.ts";

export interface Archive extends Transcript { saved: number }
export interface Match {
  id: string;
  source: Archive["source"];
  saved: number;
  count: number;
  title: string;
  excerpt?: string;
  index: number;
}

const STORE = "transcripts";
const UNAVAILABLE = "无法访问本机记录，请检查应用存储权限和剩余空间。";
export const DUPLICATE = "这份对话已保存，无需重复导入。";

// Keep each connection scoped to one operation. Resolve writes only after commit, including on quota errors.
async function withLibrary<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, result: (value: T) => void) => void,
): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("qianji.session-import", 1);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => blocked ? request.result.close() : resolve(request.result);
    request.onerror = () => reject(new ImportIssue(UNAVAILABLE));
    request.onblocked = () => {
      blocked = true;
      reject(new ImportIssue("请关闭其他千机窗口后重试。"));
    };
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      let value: T;
      transaction.oncomplete = () => resolve(value);
      transaction.onabort = () => reject(new ImportIssue(
        transaction.error?.name === "ConstraintError" ? DUPLICATE : UNAVAILABLE,
      ));
      run(transaction.objectStore(STORE), next => { value = next; });
    });
  } finally {
    db.close();
  }
}

export function addArchive({ id, source, messages }: Transcript) {
  if (!messages.length) throw new ImportIssue("请至少保留一条对话。");
  // Intentionally project only saved fields. The unique key protects concurrent windows from overwriting edits.
  const entry: Archive = { id, source, messages, saved: Date.now() };
  return withLibrary<Archive>("readwrite", (store, result) => {
    store.add(entry);
    result(entry);
  });
}

export function fetchArchive(id: string) {
  return withLibrary<Archive | undefined>("readonly", (store, result) => {
    const query = store.get(id);
    query.onsuccess = () => result(query.result);
  });
}

export function removeArchive(id: string) {
  return withLibrary<void>("readwrite", store => { store.delete(id); });
}

export function archiveMatch(archive: Archive, query: string): Match | undefined {
  const { id, source, messages, saved } = archive;
  const term = query.trim().toLowerCase();
  const index = term && !source.toLowerCase().includes(term)
    ? messages.findIndex(m => m.text.toLowerCase().includes(term)) : 0;
  if (index < 0) return;
  const title = (messages.find(m => m.role === "user") ?? messages[0]).text;
  const body = messages[index].text;
  const start = Math.max(0, body.toLowerCase().indexOf(term) - 30);
  return {
    id, source, saved, count: messages.length, index,
    title: title.slice(0, 100).replace(/\s+/g, " "),
    excerpt: term && body !== title ? body.slice(start, start + 110).replace(/\s+/g, " ") : undefined,
  };
}

export function searchLibrary(query: string) {
  return withLibrary<Match[]>("readonly", (store, result) => {
    const matches: Match[] = [];
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        result(matches.sort((a, b) => b.saved - a.saved));
        return;
      }
      const match = archiveMatch(cursor.value, query);
      if (match) matches.push(match);
      cursor.continue();
    };
  });
}
