export const scopes = { staged: "已暂存", unstaged: "未暂存和未跟踪", uncommitted: "全部未提交", untracked: "仅未跟踪" };
export interface Scope { mode: keyof typeof scopes; filePath?: string }
export interface Preview extends Scope {
  key: string;
  count: number;
  files: string[];
  omitted: string[];
  skipped: number;
  lines: number;
}
export const verdicts = { confirmed: "复核支持", dismissed: "复核排除", unknown: "待确认" };
export const states = {
  reviewing: "两路审查中", verifying: "独立复核中", stale: "改动已变化", failed: "未完成", cancelled: "已停止",
  done: "审查完成", interrupted: "上次审查已中断", partial: "仅完成部分审查",
};
export interface Finding {
  file: string;
  channel: "staged" | "unstaged" | "untracked";
  line: number;
  side: "old" | "new";
  quote: string;
  reports: { by: string; reason: string }[];
  verdict: keyof typeof verdicts;
  evidence?: string;
}
export interface Review {
  id: string;
  preview: Preview;
  at: number;
  status: keyof typeof states;
  issues: Finding[];
  warnings: string[];
  children: { id: string; label: string; reads: number; turns: number }[];
}
export interface State {
  last?: Review;
  problem?: string;
  missingFeature?: "code-review" | "subagents";
}
export function busy(review?: Review) {
  return review?.status === "reviewing" || review?.status === "verifying";
}
