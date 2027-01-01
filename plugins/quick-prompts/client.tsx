import type { Context } from "@deepseek-ai/cordis";
import type { ReactNode } from "react";
import { openSettingsPage } from "@qianji/client";
import { Code2, GitCompare, Settings2, Sparkles, Zap } from "lucide-react";

export const name = "quick-prompts";
export const inject = ["slots", "styles"];

export interface QuickPromptsConfig {
  sendImmediately?: boolean;
  showArchitecture?: boolean;
  showBugHunt?: boolean;
  showGitReview?: boolean;
  customLabel?: string;
  customPrompt?: string;
}

const ARCH_PROMPT = "梳理当前项目的核心目录架构，指出值得优先优化的模块。";
const BUG_PROMPT = "排查当前项目里值得优先修复的潜在缺陷或边界情况，并给出修复建议。";
const GIT_PROMPT = "检查当前工作区的 Git 未提交变更，总结风险点并给出改进建议。";

export function apply(ctx: Context, rawConfig: QuickPromptsConfig = {}): void {
  const sendImmediately = rawConfig.sendImmediately === true;
  const addStarter = (id: string, order: number, label: string, icon: ReactNode, prompt: string) => {
    ctx.slots.register("home.quickActions", {
      id: `quick-prompts:${id}`,
      order,
      component: ({ prefillComposer, sendPrompt, quickChat }) => quickChat && id !== "custom" ? null : (
        <button
          type="button"
          className="dsh-home-starter-pill"
          title={(id === "custom" ? label + "\n" : "") + (sendImmediately ? "直接发送\n" : "添加到输入框\n") + prompt}
          onClick={() => (sendImmediately ? sendPrompt : prefillComposer)(prompt)}
        >
          {icon}
          <span className="qp-title">{label}</span>
          {sendImmediately && <small>直接发送</small>}
        </button>
      ),
    });
  };

  if (rawConfig.showArchitecture === true) {
    addStarter("architecture", 10, "梳理项目架构", <Code2 size={13} strokeWidth={1.8} />, ARCH_PROMPT);
  }
  if (rawConfig.showBugHunt === true) {
    addStarter("bug-hunt", 20, "排查潜在缺陷", <Sparkles size={13} strokeWidth={1.8} />, BUG_PROMPT);
  }
  if (rawConfig.showGitReview === true) {
    addStarter("git-review", 30, "审查未提交变更", <GitCompare size={13} strokeWidth={1.8} />, GIT_PROMPT);
  }

  const customLabel = typeof rawConfig.customLabel === "string" ? rawConfig.customLabel.trim() : "";
  const customPrompt = typeof rawConfig.customPrompt === "string" ? rawConfig.customPrompt.trim() : "";
  const hasCustom = customLabel !== "" && customPrompt !== "";
  if (hasCustom) {
    addStarter("custom", 40, customLabel, <Zap size={13} strokeWidth={1.8} />, customPrompt);
  }

  ctx.styles.inject(`
    .qp-title {
      min-width: 0;
      max-width: 16em;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    .qp-customize {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 0 10px;
      height: 34px;
      border: 0;
      background: transparent;
      border-radius: 12px;
      color: var(--qj-text-secondary);
      font: inherit;
      font-size: 12.5px;
      cursor: pointer;
    }
    .qp-customize:hover { background: var(--qj-bg-hover); color: var(--qj-text-primary); }
    .qp-customize:focus-visible { outline: 2px solid var(--qj-brand-primary); outline-offset: 2px; }
  `, "quick-prompts");
  ctx.slots.register("home.quickActions", {
    id: "quick-prompts:customize",
    order: 50,
    component: ({ quickChat }) => {
      const hasStarters = hasCustom || (!quickChat &&
        (rawConfig.showArchitecture || rawConfig.showBugHunt || rawConfig.showGitReview));
      const label = hasStarters ? "自定义首页快捷指令" : "添加快捷指令";
      return (
        <button
          type="button"
          className="qp-customize"
          aria-label={label}
          title={label}
          onClick={() => openSettingsPage("plugin:feature:active:quick-prompts")}
        >
          <Settings2 size={14} aria-hidden="true" />
          {hasStarters ? "自定义" : label}
        </button>
      );
    },
  });
}

export default {
  name,
  inject,
  apply,
};
