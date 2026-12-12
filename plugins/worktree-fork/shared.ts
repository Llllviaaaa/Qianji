export const PREVIEW_FORK = "worktreeFork.preview";
export const CREATE_FORK = "worktreeFork.create";

export interface ForkPreview {
  head: string;
  revision: string;
  count: number;
  files: { status: string; path: string }[];
  reason?: string;
}

export interface ForkResult {
  sessionId: string;
  cwd: string;
  branch: string;
}
