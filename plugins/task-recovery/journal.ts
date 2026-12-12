import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { readDirectoryIdentity, writeJsonAtomic } from "@qianji/kernel";
import { isRecord } from "@qianji/protocol";
import type { Session } from "@qianji/session";
import type { Ticket } from "./model.ts";

const VALID_ID = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;

export function directoryIdentity(cwd: string): string {
  try {
    return readDirectoryIdentity(cwd, { followLinks: true }) ?? "";
  } catch {
    return "";
  }
}

export function modelIdentity(session: Session): string {
  const model = session.state().model;
  return model ? JSON.stringify([model.provider, model.model]) : "";
}

export function createTicket(session: Session, allowAuto: boolean): Ticket | undefined {
  if (session.header.parent || session.header.side || !VALID_ID.test(session.id)) return;
  const startSeq = session.events.findLast((e) => e.type === "user")?.seq;
  if (!startSeq) return;
  return {
    sessionId: session.id, runId: randomUUID(), startSeq, started: Date.now(), outcome: "interrupted",
    folder: directoryIdentity(session.header.cwd), model: modelIdentity(session), allowAuto,
  };
}

// One file per in-flight turn, outside the transcript. Never store prompts, tool arguments or results here.
export class Journal {
  private readonly dir: string;
  constructor(dataDir: string) {
    this.dir = join(dataDir, "task-recovery");
  }

  listIds(): string[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir).filter((entry) => entry.endsWith(".json"))
      .map((entry) => entry.slice(0, -5)).filter((id) => VALID_ID.test(id));
  }

  read(id: string): Ticket | undefined {
    if (!VALID_ID.test(id)) return;
    const path = join(this.dir, id + ".json");
    if (!existsSync(path)) return;
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!isRecord(value) || value.sessionId !== id || typeof value.runId !== "string" || !VALID_ID.test(value.runId)
      || typeof value.started !== "number" || typeof value.folder !== "string" || typeof value.model !== "string"
      || typeof value.startSeq !== "number" || !Number.isSafeInteger(value.startSeq) || value.startSeq < 1
      || !["interrupted", "error", "max-turns"].includes(String(value.outcome))
      || typeof value.allowAuto !== "boolean") throw new Error("任务恢复记录格式错误");
    return value as unknown as Ticket;
  }

  save(ticket: Ticket): void {
    if (!VALID_ID.test(ticket.sessionId)) throw new Error("会话编号无效");
    writeJsonAtomic(join(this.dir, ticket.sessionId + ".json"), ticket, { mode: 0o600 });
  }

  remove(id: string): void {
    if (!VALID_ID.test(id)) return;
    const path = join(this.dir, id + ".json");
    if (existsSync(path)) unlinkSync(path);
  }
}
