import { SUMMARY } from "../../builtin-plugins/core-home/homeTaskPrompts";

export type PromptConfig = Record<string, unknown>;
export interface Prompt {
  id: string;
  label: string;
  prompt: string;
  enabled: boolean;
  field?: string;
  labelField?: string;
  toggle?: string;
  fallback?: string;
  custom?: number;
}

const defaults = [
  ["architecture", "showArchitecture", "architecturePrompt", "architectureLabel", "梳理项目结构"],
  ["git-review", "showGitReview", "reviewPrompt", "reviewLabel", "审查未提交的更改"],
  ["summary", "showSummary", "summaryPrompt", "summaryLabel", "总结文件"],
  ["bug-hunt", "showBugHunt", "bugPrompt", "bugLabel", "排查潜在缺陷"],
] as const;

const text = (s: unknown) => typeof s === "string" ? s : "";
export const customId = (i: number) => i ? "custom-" + i : "custom";

function customRows(value: PromptConfig): Prompt[] {
  const first = { label: text(value.customLabel), prompt: text(value.customPrompt), enabled: value.customEnabled !== false };
  const extra = Array.isArray(value.extraPrompts) ? value.extraPrompts.map(row => ({
    label: text(row?.label), prompt: text(row?.prompt), enabled: row?.enabled !== false,
  })) : [];
  if (!first.label && !first.prompt && !extra.length) return [];
  return [first, ...extra].map((row, custom) => ({ ...row, id: customId(custom), custom }));
}

export function promptRows(value: PromptConfig, schema?: PromptConfig) {
  const properties = schema?.properties as Record<string, { default?: unknown }> | undefined;
  const rows: Prompt[] = defaults.map(([id, toggle, field, labelField, name]) => {
    const fallback = id === "summary" ? SUMMARY : text(properties?.[field]?.default);
    return {
      id, field, labelField, toggle, fallback, label: text(value[labelField]).trim() || name,
      prompt: text(value[field]).trim() || fallback, enabled: (value[toggle] ?? id !== "bug-hunt") === true,
    };
  });
  rows.push(...customRows(value));
  const order = Array.isArray(value.promptOrder) ? value.promptOrder : [];
  const rank = (row: Prompt) => order.includes(row.id) ? order.indexOf(row.id) : order.length;
  return rows.sort((a, b) => rank(a) - rank(b));
}

export function promptIssue(value: PromptConfig) {
  if (value.extraPrompts != null && !Array.isArray(value.extraPrompts)) return "请检查自定义指令列表";
  const labels = new Set<string>();
  for (const row of promptRows(value)) {
    if (!row.label.trim()) return "请再填入按钮名称";
    if (row.custom != null && !row.prompt.trim()) return "请再填入指令内容";
    if (labels.has(row.label.trim())) return "请给每条指令取不同的名称";
    labels.add(row.label.trim());
  }
}

export function writePrompt(value: PromptConfig, row: Prompt, remove = false): PromptConfig {
  if (row.toggle && row.field && row.labelField) {
    return { ...value, [row.toggle]: row.enabled, [row.field]: row.prompt, [row.labelField]: row.label };
  }
  const entries = customRows(value);
  const index = row.custom ?? entries.length;
  let next = value;
  if (remove) {
    entries.splice(index, 1);
    const order = promptRows(value).filter(item => item.id !== row.id).map(item =>
      item.custom != null && item.custom > index ? customId(item.custom - 1) : item.id);
    next = { ...value, promptOrder: order };
  } else {
    entries[index] = row;
  }
  const [first, ...rest] = entries;
  return {
    ...next, customLabel: first?.label ?? "", customPrompt: first?.prompt ?? "", customEnabled: first?.enabled ?? true,
    extraPrompts: rest.map(({ label, prompt, enabled }) => ({ label, prompt, enabled })),
  };
}
