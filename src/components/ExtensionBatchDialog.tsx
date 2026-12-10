/**
 * Fallback multi-question / batch-ask dialog rendered by `ExtensionDialog`
 * when the dynamic `question` client plugin bundle is not mounted.
 *
 * Tracks state resets strictly by `requestId` (never object identity of a
 * re-parsed `envelope`) so parent re-renders never wipe selected options.
 */
import { useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ArrowRight, Check, CircleHelp, X } from "lucide-react";
import {
  isAllQuestionsAnswered,
  isQuestionAnswered,
  serializeQuestionResponse,
  type QuestionAnswerItem,
  type QuestionEnvelope,
  type QuestionItem,
} from "@qianji/protocol";
import { batchAskHeadline } from "../lib/batchAsk";

const OTHER_VALUE = "__other__";

function buildInitialAnswers(envelope: QuestionEnvelope): Record<string, QuestionAnswerItem> {
  const seeded: Record<string, QuestionAnswerItem> = {};
  for (const item of envelope.questions) {
    if ((item.type === "input" || item.type === "editor") && typeof item.prefill === "string" && item.prefill.trim() !== "") {
      seeded[item.id] = {
        id: item.id,
        question: item.question,
        type: item.type,
        value: item.prefill,
        label: item.prefill,
      };
    }
  }
  return seeded;
}

function formatBatchAnswer(answer: QuestionAnswerItem | undefined): string {
  if (!answer) return "未回答";
  if (Array.isArray(answer.labels) && answer.labels.length > 0) return answer.labels.join("、");
  if (answer.label) return answer.label;
  if (Array.isArray(answer.value)) return answer.value.join("、");
  if (typeof answer.value === "boolean") return answer.value ? "是" : "否";
  return String(answer.value ?? "");
}

export function ExtensionBatchDialog({
  requestId,
  envelope,
  onAnswer,
}: {
  requestId: string;
  envelope: QuestionEnvelope;
  onAnswer: (response: { value?: string; cancelled?: true }) => void;
}) {
  const [shownRequestId, setShownRequestId] = useState(requestId);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, QuestionAnswerItem>>(() => buildInitialAnswers(envelope));
  const [otherDraft, setOtherDraft] = useState("");
  const [otherOpen, setOtherOpen] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  if (shownRequestId !== requestId) {
    setShownRequestId(requestId);
    setIndex(0);
    setAnswers(buildInitialAnswers(envelope));
    setOtherDraft("");
    setOtherOpen(false);
    setReviewing(false);
    setSubmittedId(null);
  }

  const question = envelope.questions[index] ?? envelope.questions[0];
  if (!question) return null;

  const isSubmitting = submittedId === requestId && requestId !== "";
  const complete = isAllQuestionsAnswered(envelope, answers);
  const many = envelope.questions.length > 1;
  const current = answers[question.id];
  const currentDone = isQuestionAnswered(question, current);

  const setAnswer = (next: QuestionAnswerItem) => {
    setAnswers((prev) => ({ ...prev, [next.id]: next }));
  };

  const emitOnce = (payload: { value?: string; cancelled?: true }) => {
    if (isSubmitting) return;
    if (requestId !== "") setSubmittedId(requestId);
    onAnswer(payload);
  };

  const submit = () => {
    if (!complete) return;
    const ordered = envelope.questions
      .map((item) => answers[item.id])
      .filter((item): item is QuestionAnswerItem => item !== undefined);
    emitOnce({ value: serializeQuestionResponse(ordered) });
  };

  const goNext = () => {
    if (!currentDone) return;
    if (index < envelope.questions.length - 1) {
      setIndex(index + 1);
      setOtherOpen(false);
      setOtherDraft("");
      return;
    }
    if (envelope.review && many) {
      setReviewing(true);
      return;
    }
    submit();
  };

  const toggleMulti = (target: QuestionItem, value: string, label: string) => {
    const existing = answers[target.id];
    const prevValues = Array.isArray(existing?.value) ? [...existing.value] : [];
    const prevLabels = Array.isArray(existing?.labels) ? [...existing.labels] : [...prevValues];
    const pos = prevValues.indexOf(value);
    if (pos >= 0) {
      prevValues.splice(pos, 1);
      prevLabels.splice(pos, 1);
    } else {
      prevValues.push(value);
      prevLabels.push(label);
    }
    setAnswer({
      id: target.id,
      question: target.question,
      type: target.type,
      value: prevValues,
      values: prevValues,
      labels: prevLabels,
      label: prevLabels.join("、"),
    });
  };

  const pickOption = (target: QuestionItem, value: string, label: string) => {
    if (value === OTHER_VALUE) {
      setOtherOpen(true);
      return;
    }
    setOtherOpen(false);
    if (target.type === "confirm") {
      setAnswer({
        id: target.id,
        question: target.question,
        type: target.type,
        value: value === "yes" || value === "是",
        label,
      });
      return;
    }
    if (target.multiple) {
      toggleMulti(target, value, label);
      return;
    }
    setAnswer({ id: target.id, question: target.question, type: target.type, value, label, wasCustom: false });
  };

  const commitOther = () => {
    const text = otherDraft.trim();
    if (!text) return;
    if (question.multiple) {
      toggleMulti(question, text, text);
      setOtherDraft("");
      setOtherOpen(false);
      return;
    }
    setAnswer({
      id: question.id,
      question: question.question,
      type: question.type,
      value: text,
      label: text,
      wasCustom: true,
    });
    setOtherOpen(false);
  };

  const selectOptions =
    question.type === "confirm"
      ? [
          { label: "是", value: "yes", description: undefined as string | undefined, recommended: false },
          { label: "否", value: "no", description: undefined, recommended: false },
        ]
      : [
          ...(question.options ?? []),
          ...(question.allowOther !== false
            ? [{ label: "自行输入…", value: OTHER_VALUE, description: "输入自定义答案", recommended: false }]
            : []),
        ];

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      emitOnce({ cancelled: true });
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    const inTextField = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
    if (event.key === "Enter" && !otherOpen && !inTextField) {
      if (target instanceof HTMLElement && target.closest(".question-footer, .question-tabs, .question-other-actions")) {
        return;
      }
      if (reviewing && complete) {
        event.preventDefault();
        submit();
        return;
      }
      if (!reviewing && currentDone) {
        event.preventDefault();
        goNext();
        return;
      }
    }
    if (reviewing || otherOpen || inTextField) return;
    if (question.type !== "select" && question.type !== "confirm") return;
    const optionIndex = Number(event.key) - 1;
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= Math.min(selectOptions.length, 9)) return;
    const picked = selectOptions[optionIndex];
    if (!picked) return;
    event.preventDefault();
    pickOption(question, picked.value, picked.label);
  };

  return (
    <section
      className="question-card question-batch"
      role="dialog"
      aria-label={batchAskHeadline(envelope)}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
    >
      <header className="question-card-header">
        <span className="question-kind">
          <CircleHelp size={14} />
          {envelope.title ?? "需要你的回答"}
        </span>
        <span className="question-shortcut">
          {many ? `${index + 1}/${envelope.questions.length}` : "1-9 选择 · Enter 确认"}
        </span>
      </header>

      {many && (
        <div className="question-tabs" role="tablist">
          {envelope.questions.map((item, tabIndex) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tabIndex === index && !reviewing}
              className={`question-tab${tabIndex === index && !reviewing ? " active" : ""}${isQuestionAnswered(item, answers[item.id]) ? " is-done" : ""}`}
              onClick={() => {
                setReviewing(false);
                setIndex(tabIndex);
                setOtherOpen(false);
              }}
            >
              {item.header ?? item.id}
            </button>
          ))}
          {envelope.review && (
            <button
              type="button"
              role="tab"
              className={`question-tab${reviewing ? " active" : ""}`}
              disabled={!complete}
              onClick={() => complete && setReviewing(true)}
            >
              审阅
            </button>
          )}
        </div>
      )}

      {reviewing ? (
        <>
          <h2>确认全部回答</h2>
          <ul className="question-review">
            {envelope.questions.map((item) => (
              <li key={item.id}>
                <strong>{item.question}</strong>
                <span>{formatBatchAnswer(answers[item.id])}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <h2>{question.question}</h2>
          {(question.type === "select" || question.type === "confirm") && (
            <div
              className="question-options"
              role={question.multiple ? "group" : "radiogroup"}
              aria-label={question.question}
            >
              {selectOptions.map((option, optionIndex) => {
                const active = (() => {
                  if (option.value === OTHER_VALUE) {
                    return otherOpen || Boolean(!question.multiple && current?.wasCustom);
                  }
                  if (question.type === "confirm") {
                    return (
                      (option.value === "yes" && current?.value === true) ||
                      (option.value === "no" && current?.value === false)
                    );
                  }
                  if (question.multiple) {
                    return Array.isArray(current?.value) && current.value.includes(option.value);
                  }
                  return !otherOpen && !current?.wasCustom && current?.value === option.value;
                })();
                return (
                  <button
                    key={`${option.value}-${optionIndex}`}
                    type="button"
                    role={question.multiple ? "checkbox" : "radio"}
                    aria-checked={active}
                    className={`question-option ${active ? "active" : ""}`}
                    autoFocus={optionIndex === 0}
                    onClick={() => pickOption(question, option.value, option.label)}
                  >
                    <span className="question-option-indicator">{active && <Check size={11} strokeWidth={2.5} />}</span>
                    <span className="question-option-copy">
                      <span className="question-option-label">
                        {option.label}
                        {option.recommended ? "（推荐）" : ""}
                      </span>
                      {option.description ? <small className="question-option-desc">{option.description}</small> : null}
                    </span>
                    {optionIndex < 9 && <kbd>{optionIndex + 1}</kbd>}
                  </button>
                );
              })}
            </div>
          )}
          {(question.type === "input" || otherOpen) && (
            <input
              className="question-field"
              autoFocus={otherOpen || question.type === "input"}
              value={otherOpen ? otherDraft : typeof current?.value === "string" ? current.value : (question.prefill ?? "")}
              placeholder={question.placeholder ?? (otherOpen ? "输入自定义答案" : undefined)}
              onChange={(event) => {
                if (otherOpen) {
                  setOtherDraft(event.target.value);
                  return;
                }
                setAnswer({ id: question.id, question: question.question, type: question.type, value: event.target.value, label: event.target.value });
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (otherOpen) commitOther();
                else goNext();
              }}
            />
          )}
          {question.type === "editor" && (
            <textarea
              className="question-field"
              autoFocus
              rows={7}
              value={typeof current?.value === "string" ? current.value : (question.prefill ?? "")}
              onChange={(event) =>
                setAnswer({ id: question.id, question: question.question, type: question.type, value: event.target.value, label: event.target.value })
              }
            />
          )}
          {otherOpen && (
            <div className="question-other-actions">
              <button type="button" className="secondary-button" onClick={() => setOtherOpen(false)}>返回选项</button>
              <button type="button" className="primary-button" disabled={!otherDraft.trim()} onClick={commitOther}>使用此答案</button>
            </div>
          )}
        </>
      )}

      <footer className="question-footer">
        <button type="button" className="secondary-button" disabled={isSubmitting} onClick={() => emitOnce({ cancelled: true })}>
          <X size={14} />
          取消
        </button>
        {many && !reviewing && index > 0 && (
          <button type="button" className="secondary-button" disabled={isSubmitting} onClick={() => setIndex(index - 1)}>
            上一题
          </button>
        )}
        {many && !reviewing && (index < envelope.questions.length - 1 || envelope.review) ? (
          <button type="button" className="primary-button" disabled={isSubmitting || !currentDone} onClick={goNext}>
            <ArrowRight size={14} />
            {index < envelope.questions.length - 1 ? "下一题" : "审阅"}
          </button>
        ) : (
          <button type="button" className="primary-button" disabled={isSubmitting || !complete} onClick={submit}>
            <ArrowRight size={14} />
            提交回答
          </button>
        )}
      </footer>
    </section>
  );
}
