import type { QuestionAnswerItem, QuestionItem, QuestionOption } from "./shared.ts";

export const OTHER_OPTION_VALUE = "__qianji_other__";

export type QuestionOptionRow = Readonly<QuestionOption>;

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
  return !otherOpen && !current?.wasCustom && current?.value === optionValue;
}
