/**
 * Checkpoint inspection, conversation/code rewind execution, and adapter-local
 * confirmation dialog tracking for `HarnessRuntimes` (`src/lib/harnessRewind.ts`).
 */
import type {
  CheckpointListResult,
} from "@qianji/protocol";
import { isRpcMethodNotFound, type HarnessConnection } from "./harnessClient";
import type { TranscriptEvent } from "./transcript";

export type RewindMode = "both" | "conversation" | "code";

export interface RewindInspection {
  entryId: string;
  sessionId: string;
  userSeq: number;
  hasCheckpoint: boolean;
  checkpointUnavailable?: boolean;
  changed: boolean;
  files: string[];
}

export interface RewindExecutionResult {
  ok: boolean;
  mode: RewindMode;
  sessionId: string;
  toSeq: number;
  rewindSeq?: number;
  restoredFiles: string[];
}

/** Questions the adapter asks itself (rewinding files), answered through the same extension dialog. */
export class LocalQuestionRegistry {
  private readonly pending = new Map<string, { runtimeId: string; resolve: (confirmed: boolean) => void }>();

  ask(
    runtimeId: string,
    title: string,
    message: string,
    emit: (runtimeId: string, events: TranscriptEvent[]) => void,
  ): Promise<boolean> {
    const id = `harness-local-${Date.now().toString(36)}-${this.pending.size}`;
    return new Promise((resolve) => {
      this.pending.set(id, { runtimeId, resolve });
      emit(runtimeId, [{
        type: "ui-request",
        request: { type: "extension_ui_request", id, method: "confirm", title, message },
      }]);
    });
  }

  tryResolve(requestId: string, confirmed: boolean): boolean {
    const entry = this.pending.get(requestId);
    if (entry === undefined) return false;
    this.pending.delete(requestId);
    entry.resolve(confirmed);
    return true;
  }

  cancel(runtimeId?: string): void {
    for (const [id, entry] of [...this.pending.entries()]) {
      if (runtimeId === undefined || entry.runtimeId === runtimeId) {
        this.pending.delete(id);
        entry.resolve(false);
      }
    }
  }
}

export async function inspectSessionRewind(
  rpc: HarnessConnection,
  sessionId: string,
  entryId: string,
): Promise<RewindInspection> {
  const userSeq = Number(entryId);
  let checkpoints: CheckpointListResult["checkpoints"];
  try {
    ({ checkpoints } = await rpc.call("checkpoint.list", { sessionId }));
  } catch (error) {
    if (!isRpcMethodNotFound(error)) throw error;
    return { entryId, sessionId, userSeq, hasCheckpoint: false, checkpointUnavailable: true, changed: false, files: [] };
  }
  if (!checkpoints.some((checkpoint) => checkpoint.userSeq === userSeq)) {
    return { entryId, sessionId, userSeq, hasCheckpoint: false, changed: false, files: [] };
  }
  const diff = await rpc.call("checkpoint.diff", { sessionId, userSeq });
  return {
    entryId,
    sessionId,
    userSeq,
    hasCheckpoint: true,
    changed: diff.changed,
    files: [...diff.files],
  };
}

export async function executeSessionRewind(
  rpc: HarnessConnection,
  sessionId: string,
  entryId: string,
  mode: RewindMode = "both",
): Promise<RewindExecutionResult> {
  const inspected = await inspectSessionRewind(rpc, sessionId, entryId);
  const { userSeq } = inspected;
  if ((mode === "both" || mode === "code") && !inspected.hasCheckpoint) {
    throw new Error(inspected.checkpointUnavailable
      ? "代码检查点插件不可用，请启用 checkpoints 或选择仅回退对话。"
      : "本轮没有代码快照，请选择仅回退对话。");
  }
  let restoredFiles: string[] = [];
  if ((mode === "both" || mode === "code") && inspected.hasCheckpoint && inspected.changed) {
    const restored = await rpc.call("checkpoint.restore", { sessionId, userSeq });
    restoredFiles = restored.files.length > 0 ? [...restored.files] : [...inspected.files];
  }
  let rewindSeq: number | undefined;
  const toSeq = Math.max(0, userSeq - 1);
  if (mode === "both" || mode === "conversation") {
    const reason = mode === "conversation"
      ? "rewind conversation only"
      : "rewind to before a message";
    const appended = await rpc.call("session.rewind", { sessionId, toSeq, reason });
    rewindSeq = appended?.seq;
  }
  return {
    ok: true,
    mode,
    sessionId,
    toSeq,
    ...(rewindSeq === undefined ? {} : { rewindSeq }),
    restoredFiles,
  };
}

export async function confirmAndRewindSession(
  rpc: HarnessConnection,
  sessionId: string,
  entryId: string,
  askConfirm: (title: string, message: string) => Promise<boolean>,
): Promise<boolean> {
  const inspected = await inspectSessionRewind(rpc, sessionId, entryId);
  if (inspected.hasCheckpoint && inspected.changed) {
    const fileSummary = inspected.files.length > 0
      ? `${inspected.files.length} 个文件将恢复到此消息发送前的状态。`
      : "Git 暂存区将恢复到此消息发送前的状态。";
    const confirmed = await askConfirm(
      "回退消息和工作区？",
      `${fileSummary}\n\n此操作不会删除已有对话分支，你之后仍可从会话树切回。`,
    );
    if (!confirmed) return false;
  }
  const result = await executeSessionRewind(rpc, sessionId, entryId, inspected.hasCheckpoint ? "both" : "conversation");
  return result.ok;
}
