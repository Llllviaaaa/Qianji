import type { Context } from "@deepseek-ai/cordis";
import { getActiveSessionSnapshot, openWorkbenchTab, sendChatPrompt, showToast } from "@qianji/client";
import { GitCompare, Sparkles } from "lucide-react";

export const name = "code-review";
export const inject = ["menuService"];

export function apply(ctx: Context): void {
  ctx.menuService.register({
    id: "code-review:open-panel-tools",
    location: "menubar.tools",
    label: "打开代码审查面板",
    icon: <GitCompare size={13} />,
    order: 20,
    onSelect: () => {
      openWorkbenchTab("review");
    },
  });

  ctx.menuService.register({
    id: "code-review:run-ai-review-tools",
    location: "menubar.tools",
    label: "AI 审查未提交变更",
    icon: <Sparkles size={13} />,
    order: 21,
    onSelect: () => {
      if (getActiveSessionSnapshot().isStreaming) {
        showToast("请等待当前任务完成后再发起审查。", "info");
        return;
      }
      void sendChatPrompt("/review");
    },
  });

  ctx.menuService.register({
    id: "code-review:thread-open-review",
    location: "thread.more",
    label: "打开代码审查面板",
    order: 35,
    onSelect: () => {
      openWorkbenchTab("review");
    },
  });

  ctx.menuService.register({
    id: "code-review:file-context-review",
    location: "file.context",
    label: "请 AI 审查此文件",
    order: 30,
    when: ({ path }) => path.trim() !== "",
    onSelect: ({ absolutePath }) => {
      void sendChatPrompt("/review --file " + JSON.stringify(absolutePath), { prefillOnly: true });
    },
  });
}

export default {
  name,
  inject,
  apply,
};
