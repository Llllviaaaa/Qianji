import type { Context } from "@deepseek-ai/cordis";
import { useSlotScope } from "@qianji/client-slots";
import { WorktreeFork } from "./WorktreeFork.tsx";

export const name = "worktree-fork";
export const inject = ["slots", "sessionService"];

export function apply(ctx: Context) {
  ctx.slots.register("conversation.message.actions", {
    id: "worktree-fork:assistant",
    order: 19,
    component: function ForkAction({ message, sessionFile }) {
      const { isolated } = useSlotScope();
      if (isolated || !sessionFile?.startsWith("harness:") || message.role !== "assistant" ||
          message.isStreaming || message.isError || message.isAborted || message.stopReason !== "stop") return null;
      const seq = Number(message.entryId);
      if (!Number.isSafeInteger(seq) || seq < 1) return null;
      return <WorktreeFork key={`${sessionFile}:${seq}`} sessionFile={sessionFile} seq={seq} />;
    },
  });
}
export default { name, inject, apply };
