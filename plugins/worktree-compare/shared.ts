export interface Delta {
  path: string;
  added?: number;
  removed?: number;
  kind: "tracked" | "binary" | "untracked";
}
export interface Metrics {
  input: number;
  output: number;
  cost: number | null;
  turns: number;
  checks: { type: string; result: "ok" | "error" | "pending"; ts: string }[];
}
export interface Side {
  id: string;
  cwd: string;
  head: string;
  branch: string;
  commits: number;
  count: number;
  untracked: number;
  added: number;
  removed: number;
  metrics: Metrics;
}
export interface Comparison {
  source: Side;
  fork: Side;
  ancestor: string;
  createdAt: string;
  at: string;
  files: { path: string; left?: Delta; right?: Delta }[];
  total: number;
  common: number;
}
