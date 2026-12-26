import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";

export interface VerifyLiveTaskOptions {
  live?: boolean;
  receipts?: boolean;
  env?: NodeJS.ProcessEnv;
  launch?: (executable: string, args: string[], options: SpawnSyncOptionsWithStringEncoding) =>
    { status: number | null; stdout: string; error?: NodeJS.ErrnoException };
}
export function verifyLiveTask(options?: VerifyLiveTaskOptions): {
  status: "passed" | "failed" | "skipped";
  message: string;
};
