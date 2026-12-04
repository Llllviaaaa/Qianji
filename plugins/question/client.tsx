import { useState } from "react";
import type { Context } from "@deepseek-ai/cordis";
import type { SlotComponentProps, SlotPropsOf } from "@qianji/client-slots";
import { ChevronDown, ChevronRight, CircleHelp, LoaderCircle } from "lucide-react";
import { QuestionApprovalCard } from "./approval-card.tsx";
import { buildInitialQuestionAnswers } from "./approval-helpers.ts";
import {
  normalizeQuestionnaireInput,
  parseQuestionEnvelopeFromRequest,
  parseQuestionResultPayload,
  type QuestionEnvelope,
} from "./shared.ts";
import { QUESTION_SCOPED_CSS } from "./styles.ts";

export { QuestionApprovalCard, buildInitialQuestionAnswers };

export const name = "question";
export const inject = ["slots", "styles"];

type ToolCallProps = SlotComponentProps<SlotPropsOf<"conversation.toolCall">, "session">;

export function QuestionToolCallCard({ call, state }: ToolCallProps) {
  const [expanded, setExpanded] = useState(true);
  const rawArgs = (typeof call.args === "object" && call.args !== null ? call.args : {}) as Record<string, unknown>;
  const parsedArgs = normalizeQuestionnaireInput(rawArgs, { maxQuestions: 12 });
  const parsedResult = parseQuestionResultPayload(call.result);

  const count = parsedResult?.answers.length ?? parsedArgs?.questions.length ?? 1;
  const titleText =
    parsedResult?.title ??
    parsedArgs?.title ??
    (count > 1 ? `追问了 ${count} 个问题` : (parsedArgs?.questions[0]?.question ?? "向你发起追问"));

  const statusBadge =
    state === "running"
      ? { label: "等待回答…", cls: "is-running" }
      : parsedResult?.status === "cancelled"
        ? { label: "已跳过", cls: "is-muted" }
        : parsedResult?.status === "unattended"
          ? { label: "默认处理", cls: "is-muted" }
          : state === "error"
            ? { label: "未完成", cls: "is-muted" }
            : { label: "已回答", cls: "" };

  const rows =
    parsedResult?.answers ??
    (parsedArgs?.questions ?? []).map((q) => ({
      id: q.id,
      question: q.question,
      display: state === "running" ? "等待选择…" : "—",
    }));

  return (
    <div className="qj-question-tool-card" data-qj-plugin="question" data-tool-card="question">
      <button
        type="button"
        className="qj-question-tool-head"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="qj-question-tool-title">
          {state === "running" ? <LoaderCircle size={13} /> : <CircleHelp size={13.5} />}
          <span>{titleText}</span>
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <span className={`qj-question-tool-status ${statusBadge.cls}`}>{statusBadge.label}</span>
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </span>
      </button>

      {expanded && rows.length > 0 && (
        <div className="qj-question-tool-rows">
          {rows.map((row) => (
            <div key={row.id} className="qj-question-tool-row">
              <span className="qj-question-tool-q">{row.question}</span>
              <span className="qj-question-tool-a">{row.display}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function apply(ctx: Context): void {
  ctx.styles.inject(QUESTION_SCOPED_CSS, "question:styles");

  ctx.slots.register<"conversation.approvalDialog", unknown, QuestionEnvelope>(
    "conversation.approvalDialog",
    {
      id: "question:approval-dialog",
      priority: 30,
      select: (props) => parseQuestionEnvelopeFromRequest(props.request) ?? false,
      component: QuestionApprovalCard,
    },
  );

  ctx.slots.register("conversation.toolCall", {
    id: "question:tool-call",
    key: ["question", "ask_question"],
    priority: 20,
    component: QuestionToolCallCard,
  });
}

export default {
  name,
  inject,
  apply,
};
