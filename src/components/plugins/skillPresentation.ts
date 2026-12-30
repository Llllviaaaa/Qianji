import type { SkillInfo, SkillScope } from "@qianji/protocol";

const builtinSkills: Record<string, { label: string; description: string }> = {
  "qianji-plugin-development": { label: "千机插件开发", description: "创建、验证和调试插件，扩展千机界面或添加工具。" },
  "swarm-coordinator": { label: "多智能体协作", description: "把复杂任务分给多个助手，并行完成调研、开发和验证。" },
  "swarm-monitor": { label: "协作进度监控", description: "查看各个助手的进度，跟踪任务分工和结果。" },
};

export function builtinCopy(skill: SkillInfo) {
  return skill.scope === "builtin" && !skill.pluginId && Object.hasOwn(builtinSkills, skill.name)
    ? builtinSkills[skill.name] : undefined;
}

export function scopeBadgeLabel(scope: SkillScope, readOnly?: boolean, pluginId?: string): string {
  if (pluginId) return `插件 · ${pluginId}`;
  if (scope === "builtin") return "内置只读";
  if (scope === "project") return "项目级";
  return readOnly ? "全局只读" : "全局用户";
}
