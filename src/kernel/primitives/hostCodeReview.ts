import { buildCodeReviewCommand, sameLocalPath, type CodeReviewScope } from "@qianji/protocol";
import { describeError } from "../../lib/errors";
import { useAppStore } from "../../store";

/** Freeze the requested file set before opening a detached conversation. The plugin expands /review. */
export async function requestCodeReview(cwd: string, scope: CodeReviewScope, onSent: () => void): Promise<void> {
  try {
    const command = buildCodeReviewCommand(scope);
    const current = useAppStore.getState();
    if (current.settings?.reviewDelivery === "detached") {
      current.prepareNewTask();
      await useAppStore.getState().connect(cwd);
    }
    const active = useAppStore.getState();
    if (!sameLocalPath(active.cwd, cwd) || active.connection !== "running") {
      active.showToast("审查工作区未连接，请重新选择工作区。", "error");
      return;
    }
    if (active.isStreaming) {
      active.showToast("请等待当前任务完成后再发起审查。", "info");
      return;
    }
    if (await active.sendMessage(command)) onSent();
  } catch (error) {
    useAppStore.getState().showToast("无法发起审查，" + describeError(error), "error");
  }
}
