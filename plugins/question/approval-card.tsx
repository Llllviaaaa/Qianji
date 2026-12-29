import { answerForCustomText, answerForOption, buildInitialQuestionAnswers, toggleMultiOptionAnswer } from "@qianji/protocol";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { SlotComponentProps, SlotPropsOf } from "@qianji/client-slots";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import {
  OTHER_OPTION_VALUE,
  buildQuestionOptionRows,
  isQuestionOptionActive,
  isTypingInExternalEditable,
} from "./approval-helpers.ts";
import {
  formatAnswerDisplay,
  isAllQuestionsAnswered,
  isQuestionAnswered,
  readQuestionEnvelope,
  serializeQuestionResponse,
  type QuestionAnswerItem,
  type QuestionEnvelope,
  type QuestionItem,
} from "./shared.ts";

type ApprovalProps = SlotComponentProps<
  SlotPropsOf<"conversation.approvalDialog">,
  "session",
  unknown,
  QuestionEnvelope
>;

export function QuestionApprovalCard({ request, onAnswer, selected }: ApprovalProps) {
  const envelope = selected ?? readQuestionEnvelope(request);
  const requestId = typeof request.id === "string" ? request.id : "";

  const [trackedRequestId, setTrackedRequestId] = useState(requestId);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, QuestionAnswerItem>>(() => buildInitialQuestionAnswers(envelope));
  const [custom, setCustom] = useState<Record<number, { text: string; open: boolean }>>({});
  const otherOpen = custom[index]?.open ?? false;
  const otherDraft = custom[index]?.text ?? "";
  const editOther = (open: boolean, text = otherDraft) => {
    setCustom((prev) => ({ ...prev, [index]: { open, text } }));
  };
  const [reviewing, setReviewing] = useState(false);
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const firstOptionRef = useRef<HTMLButtonElement>(null);
  const otherRef = useRef<HTMLButtonElement>(null);
  const returnToOther = useRef(false);
  const otherBarRef = useRef<HTMLDivElement>(null);
  const inputFieldRef = useRef<HTMLInputElement>(null);
  const textareaFieldRef = useRef<HTMLTextAreaElement>(null);

  if (trackedRequestId !== requestId) {
    setTrackedRequestId(requestId);
    setIndex(0);
    setAnswers(buildInitialQuestionAnswers(envelope));
    setCustom({});
    setReviewing(false);
    setSubmittedId(null);
  }

  const hasQuestions = Boolean(envelope && envelope.questions.length > 0);
  useEffect(() => {
    if (!hasQuestions || isTypingInExternalEditable(cardRef.current)) return;
    const selected = returnToOther.current ? otherRef.current : cardRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]');
    returnToOther.current = false;
    (inputFieldRef.current ?? textareaFieldRef.current ?? selected ?? firstOptionRef.current ?? cardRef.current)?.focus({ preventScroll: true });
    if (otherOpen) otherBarRef.current?.scrollIntoView({ block: "nearest" });
    else selected?.scrollIntoView({ block: "nearest" });
  }, [requestId, index, reviewing, otherOpen, hasQuestions]);

  if (!envelope || envelope.questions.length === 0) return null;

  const question = envelope.questions[index] ?? envelope.questions[0];
  if (!question) return null;

  const isSubmitting = submittedId === requestId && requestId !== "";
  const many = envelope.questions.length > 1;
  const current = answers[question.id];
  const currentDone = !otherOpen && isQuestionAnswered(question, current);
  const allDone = !Object.values(custom).some((draft) => draft.open) && isAllQuestionsAnswered(envelope, answers);

  const updateAnswer = (next: QuestionAnswerItem) => {
    setAnswers((prev) => ({ ...prev, [next.id]: next }));
  };

  const submitAnswerPayload = (payload: { value?: string; cancelled?: true }) => {
    if (isSubmitting) return;
    if (requestId !== "") setSubmittedId(requestId);
    onAnswer(requestId, payload);
  };

  const handleCancel = () => submitAnswerPayload({ cancelled: true });

  const collapseOther = () => {
    returnToOther.current = true;
    editOther(false);
  };

  const handleSubmitAll = () => {
    if (!allDone) return;
    const ordered = envelope.questions
      .map((q) => answers[q.id])
      .filter((item): item is QuestionAnswerItem => item !== undefined);
    submitAnswerPayload({ value: serializeQuestionResponse(ordered, false) });
  };

  const handleAdvance = () => {
    if (!currentDone) return;
    if (index < envelope.questions.length - 1) {
      setIndex(index + 1);
      return;
    }
    const pending = envelope.questions.findIndex((item, i) => custom[i]?.open || !isQuestionAnswered(item, answers[item.id]));
    if (pending !== -1) {
      setIndex(pending);
      return;
    }
    if (envelope.review && many) {
      setReviewing(true);
      return;
    }
    handleSubmitAll();
  };

  const toggleMultiOption = (target: QuestionItem, optValue: string, optLabel: string) => {
    updateAnswer(toggleMultiOptionAnswer(target, answers[target.id], optValue, optLabel));
  };

  const selectSingleOption = (target: QuestionItem, optValue: string, optLabel: string) => {
    if (optValue === OTHER_OPTION_VALUE) {
      editOther(true);
      return;
    }
    if (otherOpen) editOther(false);
    if (target.multiple) {
      toggleMultiOption(target, optValue, optLabel);
      return;
    }
    updateAnswer(answerForOption(target, optValue, optLabel));
  };

  const commitCustomOther = () => {
    const trimmed = otherDraft.trim();
    if (trimmed === "") return;
    if (question.multiple) {
      toggleMultiOption(question, trimmed, trimmed);
      editOther(false, "");
      return;
    }
    updateAnswer(answerForCustomText(question, trimmed));
    editOther(false, trimmed);
  };

  const optionRows = buildQuestionOptionRows(question);

  const handleCardKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent?.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (otherOpen) collapseOther();
      else handleCancel();
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    const inTextField =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLElement && target.isContentEditable);

    if (event.key === "Enter" && !otherOpen && !inTextField) {
      if (target instanceof HTMLElement && target.closest(".qj-question-footer, .qj-question-tabs, .qj-question-other-bar")) {
        return;
      }
      if (reviewing && allDone) {
        event.preventDefault();
        handleSubmitAll();
        return;
      }
      if (!reviewing && currentDone) {
        event.preventDefault();
        handleAdvance();
        return;
      }
    }

    if (reviewing || otherOpen || inTextField) return;
    if (question.type === "select" || question.type === "confirm") {
      const idx = Number(event.key) - 1;
      if (Number.isInteger(idx) && idx >= 0 && idx < Math.min(optionRows.length, 9)) {
        const picked = optionRows[idx];
        if (picked) {
          event.preventDefault();
          selectSingleOption(question, picked.value, picked.label);
        }
      }
    }
  };

  const headline =
    envelope.title ?? (many ? `需要你的回答（${index + 1}/${envelope.questions.length}）` : "需要你的回答");

  return (
    <section
      ref={cardRef}
      tabIndex={-1}
      className="qj-question-card"
      data-qj-plugin="question"
      data-question-dialog=""
      role="dialog"
      aria-label={headline}
      title={otherOpen ? "Enter 确认补充 · Esc 收起" : reviewing ? "Enter 提交 · Esc 取消" : "1-9 选择 · Enter 确认 · Esc 取消"}
      onKeyDown={handleCardKeyDown}
    >
      {many && (
        <div className="qj-question-progress">
          <div className="qj-question-tabs" role="tablist" aria-label={headline}>
            {envelope.questions.map((item, tabIdx) => {
              const done = !custom[tabIdx]?.open && isQuestionAnswered(item, answers[item.id]);
              const active = !reviewing && tabIdx === index;
              const label = item.header ?? `问题 ${tabIdx + 1}`;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={label}
                  title={label}
                  className={`qj-question-tab${active ? " is-active" : ""}${done ? " is-done" : ""}`}
                  onClick={() => {
                    setReviewing(false);
                    setIndex(tabIdx);
                  }}
                />
              );
            })}
            {envelope.review && (
              <button
                type="button"
                role="tab"
                aria-selected={reviewing}
                aria-label="审阅提交"
                title="审阅提交"
                disabled={!allDone}
                className={`qj-question-tab${reviewing ? " is-active" : ""}`}
                onClick={() => {
                  if (allDone) setReviewing(true);
                }}
              />
            )}
          </div>
          <span className="qj-question-step">
            {reviewing ? "审阅" : `${index + 1} / ${envelope.questions.length}`}
          </span>
        </div>
      )}

      <div className="qj-question-body">
      {reviewing ? (
        <>
          <div className="qj-question-title-row">
            <h2 className="qj-question-title">确认全部回答</h2>
          </div>
          <ul className="qj-question-review-list">
            {envelope.questions.map((item, itemIdx) => (
              <li
                key={item.id}
                className="qj-question-review-item"
                onClick={() => {
                  setReviewing(false);
                  setIndex(itemIdx);
                }}
                style={{ cursor: "pointer" }}
                title="点击返回修改此题"
              >
                <span className="qj-question-review-q">{item.question}</span>
                <span className="qj-question-review-a">{formatAnswerDisplay(item, answers[item.id])}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <div className="qj-question-title-row">
            <h2 className="qj-question-title">{question.question}</h2>
            {question.multiple && <span className="qj-question-mode-pill">可多选</span>}
          </div>

          {(question.type === "select" || question.type === "confirm") && (
            <div
              className="qj-question-options"
              role={question.multiple ? "group" : "radiogroup"}
              aria-label={question.question}
            >
              {optionRows.map((opt, optIdx) => {
                const isActive = isQuestionOptionActive(question, opt.value, current, otherOpen);

                return (
                  <button
                    key={`${opt.value}-${optIdx}`}
                    ref={opt.value === OTHER_OPTION_VALUE ? otherRef : optIdx === 0 ? firstOptionRef : undefined}
                    type="button"
                    role={question.multiple ? "checkbox" : "radio"}
                    aria-checked={isActive}
                    className={`qj-question-option${isActive ? " is-active" : ""}`}
                    onClick={() => selectSingleOption(question, opt.value, opt.label)}
                    onDoubleClick={() => {
                      if (!question.multiple && opt.value !== OTHER_OPTION_VALUE && !many) {
                        const directAns = answerForOption(question, opt.value, opt.label);
                        submitAnswerPayload({ value: serializeQuestionResponse([directAns], false) });
                      }
                    }}
                  >
                    <span className={`qj-question-indicator${question.multiple ? " is-multi" : ""}`}>
                      {isActive && <Check size={11} strokeWidth={2.6} />}
                    </span>
                    <span className="qj-question-opt-body">
                      <span className="qj-question-opt-head">
                        <span className="qj-question-opt-label">{opt.label}</span>
                        {opt.recommended && <span className="qj-question-rec-pill">推荐</span>}
                      </span>
                      {opt.value === OTHER_OPTION_VALUE && !otherOpen && current?.wasCustom
                        ? <span className="qj-question-opt-desc">{formatAnswerDisplay(question, current)}</span>
                        : opt.description && <span className="qj-question-opt-desc">{opt.description}</span>}
                    </span>
                    {optIdx < 9 && <span className="qj-question-kbd">{optIdx + 1}</span>}
                  </button>
                );
              })}
            </div>
          )}

          {(question.type === "input" || otherOpen) && (
            <input
              ref={inputFieldRef}
              type="text"
              className="qj-question-field"
              value={
                otherOpen
                  ? otherDraft
                  : typeof current?.value === "string"
                    ? current.value
                    : (question.prefill ?? "")
              }
              placeholder={question.placeholder ?? (otherOpen ? "输入自定义补充回答…" : "请输入回答…")}
              onChange={(e) => {
                if (otherOpen) {
                  editOther(true, e.target.value);
                  return;
                }
                updateAnswer({
                  id: question.id,
                  question: question.question,
                  type: "input",
                  value: e.target.value,
                  label: e.target.value,
                });
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent?.isComposing) return;
                e.preventDefault();
                if (otherOpen) commitCustomOther();
                else handleAdvance();
              }}
            />
          )}

          {question.type === "editor" && (
            <textarea
              ref={textareaFieldRef}
              className="qj-question-field"
              rows={5}
              value={typeof current?.value === "string" ? current.value : (question.prefill ?? "")}
              placeholder={question.placeholder ?? "请输入详细说明…"}
              onChange={(e) =>
                updateAnswer({
                  id: question.id,
                  question: question.question,
                  type: "editor",
                  value: e.target.value,
                  label: e.target.value,
                })
              }
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent?.isComposing) {
                  e.preventDefault();
                  handleAdvance();
                }
              }}
            />
          )}

          {otherOpen && (
            <div ref={otherBarRef} className="qj-question-other-bar">
              <button type="button" className="qj-q-btn" onClick={collapseOther}>
                收起补充框
              </button>
              <button
                type="button"
                className="qj-q-btn is-primary"
                disabled={otherDraft.trim() === ""}
                onClick={commitCustomOther}
              >
                <Check size={13} />
                <span>确认自定义答案</span>
              </button>
            </div>
          )}
        </>
      )}
      </div>

      <footer className="qj-question-footer">
        <button type="button" className="qj-q-btn" disabled={isSubmitting} onClick={handleCancel}>
          <X size={13.5} />
          <span>跳过提问</span>
        </button>

        <div className="qj-question-footer-right">
          {many && (reviewing || index > 0) && (
            <button
              type="button"
              className="qj-q-btn"
              disabled={isSubmitting}
              onClick={() => {
                if (reviewing) {
                  setReviewing(false);
                } else {
                  setIndex(Math.max(0, index - 1));
                }
              }}
            >
              <ArrowLeft size={13.5} />
              <span>上一题</span>
            </button>
          )}

          {!reviewing && many && (index < envelope.questions.length - 1 || envelope.review) ? (
            <button
              type="button"
              className="qj-q-btn is-primary"
              disabled={isSubmitting || !currentDone}
              onClick={handleAdvance}
            >
              <span>{index < envelope.questions.length - 1 ? "下一题" : "审阅答案"}</span>
              <ArrowRight size={13.5} />
            </button>
          ) : (
            <button
              type="button"
              className="qj-q-btn is-primary"
              disabled={isSubmitting || !allDone}
              onClick={handleSubmitAll}
            >
              <Check size={13.5} />
              <span>提交回答</span>
            </button>
          )}
        </div>
      </footer>
    </section>
  );
}
