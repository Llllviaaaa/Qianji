export const stages = {
  review: "审查",
  change: "修改",
  verify: "独立复核",
};
export type Stage = keyof typeof stages;
export const paths = {
  review: ["review", "verify"],
  change: ["review", "change", "verify"],
  inspect: ["review"],
  verify: ["verify"],
} as const satisfies Record<string, readonly Stage[]>;
export type WorkflowPath = keyof typeof paths;
export const pathLabels: Record<WorkflowPath, string> = {
  review: "只读审查 → 独立复核",
  change: "审查 → 确认修改 → 独立复核",
  inspect: "只做审查",
  verify: "只做独立复核",
};
export const focusHint: Record<Stage, string> = {
  review: "例如，检查导出文件名的编码和路径处理",
  change: "例如，只修改导出模块，保留原接口",
  verify: "例如，逐项检查中文、空格和重名文件",
};
export const MAX_ATTEMPTS = 12;
export const MAX_TURNS = 12;
export const MAX_FOCUS = 800;
export const MAX_NAME = 60;
export const MAX_TEMPLATES = 80;

export interface Recipe {
  goal: string;
  criteria: string;
  path: WorkflowPath;
  focus: Partial<Record<Stage, string>>;
  budget: number | null;
}

export interface TemplateRef { id: string; revision: string }
export interface SavedTemplate extends TemplateRef {
  title: string;
  recipe: Recipe;
  updated: number;
}

export interface LaunchPreview {
  key: string;
  revision: string | null;
  project: string;
  model: string;
  recipe: Recipe;
  sourceName?: string;
}
export type Status = "running" | "failed" | "passed" | "interrupted" | "cancelled";

export interface Attempt {
  callId: string;
  stage: Stage;
  status: Status;
  child?: string;
  note: string;
  tools: string[];
  turns: number;
  cost: number | null;
}

export interface Flow {
  id: string;
  revision: string;
  goal: string;
  criteria: string;
  reviewOnly: boolean;
  path?: WorkflowPath;
  focus?: Recipe["focus"];
  sourceName?: string;
  budget: number | null;
  attempts: Attempt[];
}
export interface Listing {
  flow?: Flow;
  missingFeature?: "subagents";
  problem?: string;
}

export function flowPath(flow: Flow): WorkflowPath {
  // Records created before v0.2 only stored the reviewOnly flag.
  return flow.path ?? (flow.reviewOnly ? "review" : "change");
}

export function nextStage(flow: Flow): Stage | undefined {
  return paths[flowPath(flow)].find((stage) => !flow.attempts.some((item) => item.stage === stage && item.status === "passed"));
}

export function costOf(flow: Flow): number | null {
  let total = 0;
  for (const attempt of flow.attempts) {
    if (attempt.cost === null) return null;
    total += attempt.cost;
  }
  return total;
}
