/**
 * One-time migration from legacy single-host `<rootDataDir>` layout into the
 * dedicated Bot Harness data directory (`<rootDataDir>/bot-harness`).
 *
 * Splits ONLY Bot-owned artifacts (`bot/`, Bot session JSONL logs, `scope: "bot"`
 * scheduled tasks & runs, and `bot-workspace/`) without touching Agent sessions,
 * Agent memory (`<rootDataDir>/memory.md`), or Agent schedules.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { migrateWorkspaceArtifacts } from "./bot/storage-paths.ts";

const MIGRATION_MARKER = ".migrated-v1";

export function resolveBotHarnessDataDir(rootDataDir: string): string {
  return join(rootDataDir, "bot-harness");
}

function writeAtomic(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, content, "utf8");
  renameSync(temp, file);
}

function moveFileSafe(src: string, dst: string): boolean {
  if (!existsSync(src) || existsSync(dst)) return false;
  mkdirSync(dirname(dst), { recursive: true });
  try {
    renameSync(src, dst);
    return true;
  } catch {
    try {
      cpSync(src, dst, { force: false, errorOnExist: false });
      rmSync(src, { force: true });
      return true;
    } catch {
      return false;
    }
  }
}

function moveBotSessionLogs(
  rootSessionsDir: string,
  botSessionsDir: string,
  sessionIds: ReadonlySet<string>,
): number {
  if (sessionIds.size === 0 || !existsSync(rootSessionsDir)) return 0;
  let moved = 0;
  const entries = readdirSync(rootSessionsDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory() && /^\d{4}-\d{2}$/.test(entry.name)) {
      const monthSrcDir = join(rootSessionsDir, entry.name);
      for (const file of readdirSync(monthSrcDir)) {
        if (!file.endsWith(".jsonl")) continue;
        const id = file.slice(0, -".jsonl".length);
        if (!sessionIds.has(id)) continue;
        if (moveFileSafe(join(monthSrcDir, file), join(botSessionsDir, entry.name, file))) {
          moved += 1;
        }
      }
    } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      const id = entry.name.slice(0, -".jsonl".length);
      if (!sessionIds.has(id)) continue;
      if (moveFileSafe(join(rootSessionsDir, entry.name), join(botSessionsDir, entry.name))) {
        moved += 1;
      }
    }
  }
  return moved;
}

function migrateBotSchedules(rootDataDir: string, botDataDir: string): { tasks: number; runs: number } {
  const rootSchedulesFile = join(rootDataDir, "schedules.json");
  const botSchedulesFile = join(botDataDir, "schedules.json");
  if (!existsSync(rootSchedulesFile) || existsSync(botSchedulesFile)) {
    return { tasks: 0, runs: 0 };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(rootSchedulesFile, "utf8"));
  } catch {
    return { tasks: 0, runs: 0 };
  }
  if (!Array.isArray(parsed)) return { tasks: 0, runs: 0 };

  const botTasks: unknown[] = [];
  const agentTasks: unknown[] = [];
  const botTaskIds = new Set<string>();
  for (const item of parsed) {
    const rec = typeof item === "object" && item !== null ? (item as Record<string, unknown>) : undefined;
    if (rec?.scope === "bot") {
      botTasks.push(item);
      if (typeof rec.id === "string" && rec.id.trim() !== "") botTaskIds.add(rec.id);
    } else {
      agentTasks.push(item);
    }
  }
  if (botTasks.length === 0) return { tasks: 0, runs: 0 };

  writeAtomic(botSchedulesFile, `${JSON.stringify(botTasks, null, 2)}\n`);
  writeAtomic(rootSchedulesFile, `${JSON.stringify(agentTasks, null, 2)}\n`);

  let movedRuns = 0;
  const rootRunsFile = join(rootDataDir, "schedule-runs.jsonl");
  const botRunsFile = join(botDataDir, "schedule-runs.jsonl");
  if (existsSync(rootRunsFile) && !existsSync(botRunsFile) && botTaskIds.size > 0) {
    const lines = readFileSync(rootRunsFile, "utf8").split(/\r?\n/).filter((l) => l.trim() !== "");
    const botLines: string[] = [];
    const agentLines: string[] = [];
    for (const line of lines) {
      try {
        const rec = JSON.parse(line) as { taskId?: unknown };
        if (typeof rec.taskId === "string" && botTaskIds.has(rec.taskId)) {
          botLines.push(line);
          movedRuns += 1;
          continue;
        }
      } catch {
        // Keep malformed lines untouched in Agent log.
      }
      agentLines.push(line);
    }
    if (botLines.length > 0) {
      writeAtomic(botRunsFile, `${botLines.join("\n")}\n`);
      writeAtomic(rootRunsFile, agentLines.length > 0 ? `${agentLines.join("\n")}\n` : "");
    }
  }
  return { tasks: botTasks.length, runs: movedRuns };
}

export function migrateLegacyBotHarnessData(rootDataDir: string, botDataDir: string): string[] {
  const markerFile = join(botDataDir, MIGRATION_MARKER);
  if (existsSync(markerFile)) return [];
  mkdirSync(botDataDir, { recursive: true });
  const notes: string[] = [];

  // 1. Copy `<rootDataDir>/bot` state and move ONLY Bot-owned session JSONL files.
  const legacyBotDir = join(rootDataDir, "bot");
  const targetBotDir = join(botDataDir, "bot");
  const legacyStateFile = join(legacyBotDir, "state.json");
  const targetStateFile = join(targetBotDir, "state.json");
  if (existsSync(legacyStateFile) && !existsSync(targetStateFile)) {
    try {
      cpSync(legacyBotDir, targetBotDir, { recursive: true, force: false, errorOnExist: false });
      const raw = JSON.parse(readFileSync(targetStateFile, "utf8")) as Record<string, unknown>;
      const sessionIds = new Set<string>();
      if (typeof raw.mainSessionId === "string" && raw.mainSessionId.trim() !== "") {
        sessionIds.add(raw.mainSessionId);
      }
      let stateMutated = false;
      if (Array.isArray(raw.sideThreads)) {
        for (const item of raw.sideThreads) {
          if (typeof item !== "object" || item === null) continue;
          const thread = item as Record<string, unknown>;
          if (typeof thread.sessionId === "string" && thread.sessionId.trim() !== "") {
            sessionIds.add(thread.sessionId);
          }
          if (typeof thread.sessionFile === "string" && thread.sessionFile.startsWith("harness:")) {
            thread.sessionFile = `bot-harness:${thread.sessionFile.slice("harness:".length)}`;
            stateMutated = true;
          }
        }
      }
      if (stateMutated) {
        writeAtomic(targetStateFile, `${JSON.stringify(raw, null, 2)}\n`);
      }

      const movedSessions = moveBotSessionLogs(join(rootDataDir, "sessions"), join(botDataDir, "sessions"), sessionIds);
      notes.push(`migrated Bot state and ${movedSessions} Bot session log(s) into ${botDataDir}`);

      // Initialize Bot's isolated memory.md solely from Bot's learnedPreferences (never copy Agent memory.md).
      const botMemoryFile = join(botDataDir, "memory.md");
      if (!existsSync(botMemoryFile) && Array.isArray(raw.learnedPreferences)) {
        const bullets = raw.learnedPreferences
          .map((p) => (typeof p === "object" && p !== null && typeof (p as { text?: unknown }).text === "string"
            ? (p as { text: string }).text.trim()
            : ""))
          .filter((t) => t !== "");
        if (bullets.length > 0) {
          writeAtomic(botMemoryFile, `# Bot Memory\n\n${bullets.map((b) => `- ${b}`).join("\n")}\n`);
          notes.push(`initialized isolated Bot memory.md with ${bullets.length} learned preference(s)`);
        }
      }
    } catch (error) {
      notes.push(`skipped legacy Bot state migration: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // 2. Partition `scope === "bot"` scheduled tasks & runs out of root schedules.json.
  try {
    const moved = migrateBotSchedules(rootDataDir, botDataDir);
    if (moved.tasks > 0) {
      notes.push(`moved ${moved.tasks} Bot scheduled task(s) and ${moved.runs} run(s) into ${botDataDir}`);
    }
  } catch (error) {
    notes.push(`skipped legacy Bot schedule migration: ${error instanceof Error ? error.message : String(error)}`);
  }

  // 3. Copy legacy default `<rootDataDir>/bot-workspace` artifacts into `<botDataDir>/bot-workspace`.
  const legacyWorkspace = join(rootDataDir, "bot-workspace");
  const targetWorkspace = join(botDataDir, "bot-workspace");
  if (existsSync(legacyWorkspace) && !existsSync(targetWorkspace)) {
    try {
      migrateWorkspaceArtifacts(legacyWorkspace, targetWorkspace);
      notes.push(`copied legacy bot-workspace artifacts into ${targetWorkspace}`);
    } catch (error) {
      notes.push(`skipped legacy bot-workspace migration: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  writeAtomic(markerFile, `${new Date().toISOString()}\n`);
  return notes;
}
