/**
 * Questions for the user travel as an `input` UI request whose title is this
 * JSON envelope, and the answers come back as the request's value. The question
 * plugin writes it; every view reads and answers it through this module.
 * The `__piDeckBatchAsk` markers are the older spelling some extensions send.
 */
import { isRecord } from "./utils.ts";

export const QUESTION_ENVELOPE_KEY = "__qianjiQuestion";
export const QUESTION_PLACEHOLDER = "__qianjiQuestion__";
export const LEGACY_BATCH_ASK_KEY = "__piDeckBatchAsk";
export const LEGACY_BATCH_ASK_PLACEHOLDER = "__piDeckBatchAsk__";

export type QuestionKind = "select" | "confirm" | "input" | "editor";

export interface QuestionOption {
  label: string;
  value: string;
  description?: string;
  recommended?: boolean;
}

export interface QuestionItem {
  id: string;
  header?: string;
  type: QuestionKind;
  question: string;
  multiple?: boolean;
  options?: QuestionOption[];
  allowOther?: boolean;
  placeholder?: string;
  prefill?: string;
}

export interface QuestionEnvelope {
  title?: string;
  questions: QuestionItem[];
  review: boolean;
}

export interface QuestionAnswerItem {
  id: string;
  question?: string;
  type: QuestionKind;
  value: string | string[] | boolean | null;
  label?: string;
  values?: string[];
  labels?: string[];
  wasCustom?: boolean;
  note?: string;
}

export interface QuestionResponsePayload {
  cancelled?: boolean;
  answers: QuestionAnswerItem[];
}

const RECOMMENDED_PREFIX_RE = /^(?:\(\s*recommended\s*\)|（\s*推荐\s*）|\[\s*推荐\s*\]|\[\s*recommended\s*\])\s*/i;

export function stripRecommendedPrefix(rawLabel: string): { label: string; detectedRecommended: boolean } {
  const trimmed = rawLabel.trim();
  if (RECOMMENDED_PREFIX_RE.test(trimmed)) {
    const cleaned = trimmed.replace(RECOMMENDED_PREFIX_RE, "").trim();
    return { label: cleaned || trimmed, detectedRecommended: true };
  }
  return { label: trimmed, detectedRecommended: false };
}

/** A text field of a request. Numbers and booleans count: hand-written envelopes use them for ids and values. */
function readText(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  return typeof value === "number" || typeof value === "boolean" ? String(value) : undefined;
}

export function normalizeQuestionOptions(rawOptions: unknown): QuestionOption[] {
  if (!Array.isArray(rawOptions)) return [];
  const normalized: QuestionOption[] = [];
  for (const item of rawOptions) {
    if (typeof item === "string") {
      const { label, detectedRecommended } = stripRecommendedPrefix(item);
      if (label !== "") {
        normalized.push({
          label,
          value: label,
          ...(detectedRecommended ? { recommended: true } : {}),
        });
      }
      continue;
    }
    if (!isRecord(item)) continue;
    const { label, detectedRecommended } = stripRecommendedPrefix(readText(item.label) ?? readText(item.value) ?? "");
    const rawValue = readText(item.value)?.trim() || label;
    if (label === "" && rawValue === "") continue;
    const description =
      typeof item.description === "string" && item.description.trim() !== "" ? item.description.trim() : undefined;
    const recommended = item.recommended === true || detectedRecommended;
    normalized.push({
      label: label || rawValue,
      value: rawValue || label,
      ...(description === undefined ? {} : { description }),
      ...(recommended ? { recommended: true } : {}),
    });
  }
  return normalized;
}

export function normalizeQuestionKind(rawType: unknown, hasOptions: boolean): QuestionKind {
  if (rawType === "select" || rawType === "confirm" || rawType === "input" || rawType === "editor") {
    if (rawType === "select" && !hasOptions) return "input";
    return rawType;
  }
  return hasOptions ? "select" : "input";
}

export interface NormalizeQuestionsOptions {
  maxQuestions?: number;
  allowCustomAnswerByDefault?: boolean;
  defaultReview?: boolean;
}

export function normalizeQuestionnaireInput(
  rawArgs: Record<string, unknown>,
  opts: NormalizeQuestionsOptions = {},
): QuestionEnvelope | null {
  const maxQuestions = Math.max(1, Math.min(12, Math.floor(opts.maxQuestions ?? 6)));
  const allowCustomDefault = opts.allowCustomAnswerByDefault !== false;
  const rawList = Array.isArray(rawArgs.questions)
    ? rawArgs.questions
    : typeof rawArgs.question === "string" && rawArgs.question.trim() !== ""
      ? [rawArgs]
      : [];

  const questions: QuestionItem[] = [];
  const usedIds = new Set<string>();
  for (let index = 0; index < rawList.length && questions.length < maxQuestions; index += 1) {
    const raw = rawList[index];
    if (!isRecord(raw)) continue;
    const questionText = readText(raw.question)?.trim() ?? "";
    if (questionText === "") continue;
    const options = normalizeQuestionOptions(raw.options);
    const type = normalizeQuestionKind(raw.type, options.length > 0);
    let id = readText(raw.id)?.trim() || `q${questions.length + 1}`;
    if (usedIds.has(id)) {
      id = `${id}_${questions.length + 1}`;
    }
    usedIds.add(id);

    const header =
      typeof raw.header === "string" && raw.header.trim() !== ""
        ? raw.header.trim().slice(0, 20)
        : undefined;
    const multiple = type === "select" && (raw.multiple === true || raw.is_multi_select === true || raw.multiSelect === true);
    const allowOther =
      type === "select"
        ? typeof raw.allowOther === "boolean"
          ? raw.allowOther
          : typeof raw.custom === "boolean"
            ? raw.custom
            : allowCustomDefault
        : undefined;
    const placeholder =
      typeof raw.placeholder === "string" && raw.placeholder.trim() !== "" ? raw.placeholder.trim() : undefined;
    const prefill = typeof raw.prefill === "string" ? raw.prefill : undefined;

    questions.push({
      id,
      ...(header === undefined ? {} : { header }),
      type,
      question: questionText,
      ...(multiple ? { multiple: true } : {}),
      ...(type === "select" ? { options } : {}),
      ...(allowOther === undefined ? {} : { allowOther }),
      ...(placeholder === undefined ? {} : { placeholder }),
      ...(prefill === undefined ? {} : { prefill }),
    });
  }

  if (questions.length === 0) return null;

  const title = typeof rawArgs.title === "string" && rawArgs.title.trim() !== "" ? rawArgs.title.trim() : undefined;
  const review =
    typeof rawArgs.review === "boolean"
      ? rawArgs.review
      : (opts.defaultReview !== false && questions.length > 1);

  return {
    ...(title === undefined ? {} : { title }),
    questions,
    review,
  };
}

export function serializeQuestionEnvelope(envelope: QuestionEnvelope): string {
  return JSON.stringify({
    [QUESTION_ENVELOPE_KEY]: 1,
    ...(envelope.title === undefined ? {} : { title: envelope.title }),
    questions: envelope.questions,
    review: envelope.review,
  });
}

/** The questions carried by a UI request, or `null` if it is an ordinary one. */
export function readQuestionEnvelope(request: {
  readonly method?: unknown;
  readonly title?: unknown;
  readonly placeholder?: unknown;
}): QuestionEnvelope | null {
  if (request.method !== "input") return null;
  const title = typeof request.title === "string" ? request.title : "";
  const marked =
    request.placeholder === QUESTION_PLACEHOLDER ||
    request.placeholder === LEGACY_BATCH_ASK_PLACEHOLDER ||
    title.includes(QUESTION_ENVELOPE_KEY) ||
    title.includes(LEGACY_BATCH_ASK_KEY);
  if (!marked) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(title);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || (parsed[QUESTION_ENVELOPE_KEY] !== 1 && parsed[LEGACY_BATCH_ASK_KEY] !== 1)) {
    return null;
  }
  return normalizeQuestionnaireInput(parsed, {
    maxQuestions: 12,
    allowCustomAnswerByDefault: true,
    defaultReview: parsed.review === true,
  });
}

export function serializeQuestionResponse(answers: QuestionAnswerItem[], cancelled = false): string {
  const payload: QuestionResponsePayload = cancelled ? { cancelled: true, answers } : { answers };
  return JSON.stringify(payload);
}

export function isQuestionAnswered(question: QuestionItem, answer: QuestionAnswerItem | undefined): boolean {
  if (answer === undefined || answer.value === null || answer.value === undefined) return false;
  if (question.type === "confirm") return typeof answer.value === "boolean";
  if (question.multiple) {
    return Array.isArray(answer.value) && answer.value.length > 0;
  }
  if (Array.isArray(answer.value)) return answer.value.length > 0;
  return String(answer.value).trim() !== "";
}

export function isAllQuestionsAnswered(
  envelope: QuestionEnvelope,
  answers: Readonly<Record<string, QuestionAnswerItem>>,
): boolean {
  return envelope.questions.every((q) => isQuestionAnswered(q, answers[q.id]));
}

/** Answers a form starts with: the prefilled text questions. */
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

/** The answer that picking one option gives. A yes/no question (options `yes` / `no`) answers with a boolean. */
export function answerForOption(target: QuestionItem, optValue: string, optLabel: string): QuestionAnswerItem {
  const base = { id: target.id, question: target.question, type: target.type, label: optLabel };
  return target.type === "confirm" ? { ...base, value: optValue === "yes" } : { ...base, value: optValue, wasCustom: false };
}

/** The answer that typing one's own text gives to a single-choice question. */
export function answerForCustomText(target: QuestionItem, text: string): QuestionAnswerItem {
  return { id: target.id, question: target.question, type: target.type, value: text, label: text, wasCustom: true };
}

/** `existing` with one option of a multiple-choice question switched on or off. */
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
