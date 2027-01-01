import { useId, useMemo, useState, type ReactNode } from "react";
import { ChevronRight, ChevronUp, CircleCheck, LoaderCircle } from "lucide-react";
import { currentPlanStepIndex, deriveLiveTaskPlan } from "../lib/envSources";
import { useAppStore } from "../store";
import { PlanProgressRing } from "../builtin-plugins/core-conversation/PlanProgressRing";
import { PlanSteps } from "./ConversationPlan";

/** The running turn's active plan (including an unfinished session plan continued from an interrupted/earlier turn), pinned above the composer while streaming. */
export function LivePlanBar() {
  const messages = useAppStore((state) => state.messages);
  const isStreaming = useAppStore((state) => state.isStreaming);
  const plan = useMemo(() => (isStreaming ? deriveLiveTaskPlan(messages) : null), [isStreaming, messages]);
  const [expanded, setExpanded] = useState(false);
  const stepsId = useId();

  if (!plan) return null;

  const total = plan.steps.length;
  const finished = plan.completed === total;
  const stepIndex = currentPlanStepIndex(plan);
  const label = finished ? `计划 ${total}/${total} 已完成` : `第 ${stepIndex + 1}/${total} 步`;
  const detail = finished ? plan.explanation : plan.steps[stepIndex].text;
  const toggleLabel = expanded ? "收起计划" : "展开计划";

  return (
    <section className={`live-plan${expanded ? " is-expanded" : ""}`} aria-label="当前计划进度">
      {expanded && <PlanSteps id={stepsId} steps={plan.steps} live />}
      <button
        type="button"
        className="live-plan-toggle"
        title={toggleLabel}
        aria-expanded={expanded}
        aria-controls={stepsId}
        onClick={() => setExpanded((value) => !value)}
      >
        <PlanProgressRing completed={plan.completed} total={total} />
        <strong>{label}</strong>
        {detail && <span title={detail}>{detail}</span>}
        <ChevronUp className={expanded ? "open" : undefined} size={14} strokeWidth={1.8} aria-hidden="true" />
      </button>
    </section>
  );
}

/** Keep execution details available without hiding the active step between tool outputs. */
export function RunningPlan({ children }: { children: ReactNode }) {
  const messages = useAppStore(state => state.messages);
  const plan = useMemo(() => deriveLiveTaskPlan(messages), [messages]);
  const [collapsed, setCollapsed] = useState(false);
  const stepsId = useId();
  if (!plan || !plan.steps.length) return children;
  const done = plan.completed === plan.steps.length;
  const current = plan.steps[currentPlanStepIndex(plan)];
  return (
    <section className="qj-current-plan" aria-label="当前计划进度">
      <button type="button" className="qj-current-step" aria-expanded={!collapsed}
        aria-controls={stepsId} onClick={() => setCollapsed(value => !value)}>
        {done ? <CircleCheck size={17} /> : <LoaderCircle size={17} className="spinner-icon" />}
        <strong>{done ? "计划已完成" : current?.text ?? plan.explanation}</strong>
        <ChevronRight size={15} />
      </button>
      <p role="status">已完成 {plan.completed} 项，共 {plan.steps.length} 项</p>
      {!collapsed && <PlanSteps id={stepsId} steps={plan.steps} live />}
      {children && <details className="qj-plan-log">
        <summary>查看执行记录</summary>
        {children}
      </details>}
    </section>
  );
}
