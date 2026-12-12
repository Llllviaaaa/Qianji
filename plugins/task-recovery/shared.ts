export type StopReason = "interrupted" | "error" | "max-turns";
export interface RecoveryItem {
  sessionId: string;
  runId: string;
  version: number;
  started: number;
  cwd: string;
  title: string;
  objective: string;
  outcome: StopReason;
  completed: number;
  failed: number;
  unknown: number;
  writesPossible: boolean;
  steps: { name: string; status: "ok" | "failed" | "unknown"; seq: number }[];
  blocked?: string;
}
