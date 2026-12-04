import type { QuestionAnswerItem, QuestionEnvelope, QuestionItem } from "./shared.ts";

export const OTHER_OPTION_VALUE = "__qianji_other__";

export interface QuestionOptionRow {
  readonly label: string;
  readonly value: string;
  readonly description?: string;
  readonly recommended?: boolean;
}

export function isTypingInExternalEditable(cardEl: HTMLElement | null): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return false;
  if (cardEl !== null && cardEl.contains(active)) return false;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    return active.value.trim().length > 0;
  }
  if (active.isContentEditable) {
    return (active.textContent ?? "").trim().length > 0;
  }
  return false;
}

export function buildInitialQuestionAnswers(
  envelope: QuestionEnvelope | null,
): Record<string, QuestionAnswerItem> {
  if (!envelope) return {};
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

export function buildQuestionOptionRows(question: QuestionItem): QuestionOptionRow[] {
  if (question.type === "confirm") {
    return [
      { label: "是", value: "yes", recommended: false },
      { label: "否", value: "no", recommended: false },
    ];
  }
  return [
    ...(question.options ?? []),
    ...(question.allowOther !== false
      ? [{ label: "其他 / 自行补充…", value: OTHER_OPTION_VALUE, description: "输入自定义答案", recommended: false }]
      : []),
  ];
}

export function toggleMultiOptionAnswer(
  target: QuestionItem,
  existing: QuestionAnswerItem | undefined,
  optValue: string,
  optLabel: string,
): QuestionAnswerItem {
  const prevValues = Array.isArray(existing?.value) ? [...existing.value] : [];
  const prevLabels = Array.isArray(existing?.labels) ? [...existing.labels] : [...prevValues];
  const pos = prevValues.indexOf(optValue);
  if (pos >= 0) {
    prevValues.splice(pos, 1);
    prevLabels.splice(pos, 1);
  } else {
    prevValues.push(optValue);
    prevLabels.push(optLabel);
  }
  return {
    id: target.id,
    question: target.question,
    type: target.type,
    value: prevValues,
    values: prevValues,
    labels: prevLabels,
    label: prevLabels.join("、"),
  };
}

export function isQuestionOptionActive(
  question: QuestionItem,
  optionValue: string,
  current: QuestionAnswerItem | undefined,
  otherOpen: boolean,
): boolean {
  if (optionValue === OTHER_OPTION_VALUE) {
    return otherOpen || Boolean(!question.multiple && current?.wasCustom);
  }
  if (question.type === "confirm") {
    return (
      (optionValue === "yes" && current?.value === true) ||
      (optionValue === "no" && current?.value === false)
    );
  }
  if (question.multiple) {
    return Array.isArray(current?.value) && current.value.includes(optionValue);
  }
  return !current?.wasCustom && current?.value === optionValue;
}
