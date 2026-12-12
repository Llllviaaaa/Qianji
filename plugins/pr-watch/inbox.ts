import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeJsonAtomic } from "@qianji/kernel";
import { isRecord } from "@qianji/protocol";
import { InboxInputError, parsePull, type WatchEvent, type WatchRow } from "./shared.ts";
import { GitHubReadError, type Observation } from "./github.ts";

interface RecordRow extends WatchRow {
  seen: string[];
}

type Observe = (key: string, signal: AbortSignal) => Promise<Observation>;
const STORAGE_ERROR = "无法读取 PR 跟进记录。请检查千机数据目录下的 pr-watch.json，原文件未覆盖。";

function readInboxRows(file: string): RecordRow[] {
  if (!existsSync(file)) return [];
  try {
    const state: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!isRecord(state) || state.version !== 1 || !Array.isArray(state.rows)) throw new Error();
    for (const row of state.rows) {
      if (!isRecord(row) || parsePull(row.key) !== row.key || typeof row.active !== "boolean"
        || typeof row.sha !== "string" || (row.sha !== "" && !/^[a-f0-9]{40}$/i.test(row.sha))
        || (row.readSha !== undefined && (typeof row.readSha !== "string" || !/^[a-f0-9]{40}$/i.test(row.readSha)))
        || !Array.isArray(row.seen) || !row.seen.every(id => typeof id === "string")
        || !Array.isArray(row.events) || !row.events.every(event => isRecord(event) &&
          ["check", "status", "inline", "comment", "review"].includes(String(event.kind)) &&
          typeof event.sha === "string" && /^[a-f0-9]{40}$/i.test(event.sha) && Number.isSafeInteger(event.id)
        )) throw new Error();
    }
    return state.rows as RecordRow[];
  } catch (cause) {
    throw new Error(STORAGE_ERROR, { cause });
  }
}

function merge(row: RecordRow, result: Observation): RecordRow {
  const seen = new Set(row.seen);
  const next: WatchEvent[] = [];
  const now = Date.now();
  const failed = new Set<string>();
  for (const { kind, id } of result.events) {
    const check = kind === "check" || kind === "status";
    // Discussions belong to the PR. A push must not make old comments new again.
    const identity = check ? `${result.sha}:${kind}:${id}` : `${kind}:${id}`;
    if (check) failed.add(identity);
    if (seen.has(identity)) continue;
    seen.add(identity);
    if (check || row.sha !== "") next.push({ kind, id, sha: result.sha, observedAt: now, read: false });
  }
  return {
    ...row, state: result.state, sha: result.sha, checkedAt: now, problem: undefined,
    failures: failed.size, active: result.state === "open", seen: [...seen],
    events: [...next, ...row.events].slice(0, 100),
  };
}

export class Inbox {
  private readonly file: string;
  private readonly rows = new Map<string, RecordRow>();
  private readonly jobs = new Map<string, { abort: AbortController; promise: Promise<void> }>();
  private disposed = false;

  constructor(dataDir: string, private readonly observe: Observe) {
    this.file = join(dataDir, "pr-watch.json");
    for (const row of readInboxRows(this.file)) this.rows.set(row.key, row);
  }

  list(): WatchRow[] {
    return [...this.rows.values()].map(({ key, active, sha, state, failures, checkedAt, problem, events, readSha }) =>
      ({ key, active, sha, state, failures, checkedAt, problem, events, readSha }));
  }

  private save(key: string, row?: RecordRow) {
    const next = new Map(this.rows);
    if (row) next.set(key, row);
    else next.delete(key);
    writeJsonAtomic(this.file, { version: 1, rows: [...next.values()] }, { mode: 0o600 });
    if (row) this.rows.set(key, row);
    else this.rows.delete(key);
  }

  async action(action: unknown, input: unknown, sha?: unknown): Promise<void> {
    if (this.disposed) throw new InboxInputError("PR 收件箱已关闭。");
    const key = parsePull(input);
    const row = this.rows.get(key);
    if (action === "add") {
      if (row) throw new InboxInputError("此 PR 已在收件箱中。");
      this.save(key, { key, active: true, state: "unknown", sha: "", failures: 0, checkedAt: 0, events: [], seen: [] });
      return this.refresh(key);
    }
    if (!row) throw new InboxInputError("未找到此 PR。");
    if (action === "pause" || action === "remove") {
      this.save(key, action === "pause" ? { ...row, active: false } : undefined);
      this.jobs.get(key)?.abort.abort();
      this.jobs.delete(key);
    } else if (action === "resume") {
      this.save(key, { ...row, active: true });
      return this.refresh(key);
    } else if (action === "refresh" && row.active) {
      return this.refresh(key);
    } else if (action === "markVersion") {
      if (!row.sha || row.sha !== sha) throw new InboxInputError("PR 版本已变，请先刷新并核对最新提交。");
      this.save(key, { ...row, readSha: row.sha });
    } else if (action === "read") {
      this.save(key, { ...row, events: row.events.map(event => ({ ...event, read: true })) });
    } else throw new InboxInputError("请先恢复跟进或选择有效操作。");
  }

  private refresh(key: string): Promise<void> {
    const job = this.jobs.get(key);
    if (job) return job.promise;
    const abort = new AbortController();
    const promise = this.update(key, abort.signal).finally(() => {
      if (this.jobs.get(key)?.abort === abort) this.jobs.delete(key);
    });
    this.jobs.set(key, { abort, promise });
    return promise;
  }

  private async update(key: string, signal: AbortSignal) {
    let result: Observation;
    try {
      result = await this.observe(key, signal);
    } catch (error) {
      const row = this.rows.get(key);
      if (row?.active && !signal.aborted) {
        this.save(key, { ...row, problem: error instanceof GitHubReadError ? error.message : "读取 GitHub 失败，请检查网络和 gh 登录状态。" });
      }
      return;
    }
    const row = this.rows.get(key);
    if (row?.active && !signal.aborted) this.save(key, merge(row, result));
  }

  async poll() {
    for (const key of [...this.rows.keys()]) {
      if (this.disposed) return;
      if (this.rows.get(key)?.active) await this.refresh(key);
    }
  }

  dispose() {
    this.disposed = true;
    for (const job of this.jobs.values()) job.abort.abort();
    this.jobs.clear();
  }
}
