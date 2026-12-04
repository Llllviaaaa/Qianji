/** PiDeck `ask_question` and Qianji `question`/`permission` structured envelopes.
 *  RPC opens one `ui/request` input dialog, so host plugins place structured JSON
 *  into `ctx.ui.ask(sessionId, { kind: "input", title, placeholder })`. */
import { isRecord } from "@qianji/protocol";

export const BATCH_ASK_ENVELOPE_KEY = "__piDeckBatchAsk";
export const BATCH_ASK_PLACEHOLDER = "__piDeckBatchAsk__";
export const QIANJI_QUESTION_ENVELOPE_KEY = "__qianjiQuestion";
export const QIANJI_QUESTION_PLACEHOLDER = "__qianjiQuestion__";
export const QIANJI_PERMISSION_ENVELOPE_KEY = "__qianjiPermission";
export const QIANJI_PERMISSION_PLACEHOLDER = "__qianjiPermission__";

export type BatchAskType = "select" | "confirm" | "input" | "editor";

export interface BatchAskOption {
  label: string;
  value: string;
  description?: string;
  recommended?: boolean;
}

export interface BatchAskQuestion {
  id: string;
  type: BatchAskType;
  question: string;
  header?: string;
  multiple?: boolean;
  options?: BatchAskOption[];
  allowOther?: boolean;
  placeholder?: string;
  prefill?: string;
}

export interface BatchAskEnvelope {
  title?: string;
  questions: BatchAskQuestion[];
  review: boolean;
}

export interface BatchAskAnswer {
  id: string;
  question?: string;
  type: string;
  value: string | string[] | boolean | null;
  values?: string[];
  label?: string;
  labels?: string[];
  wasCustom?: boolean;
}

function asType(value: unknown): BatchAskType {
  return value === "select" || value === "confirm" || value === "editor" || value === "input"
    ? value
    : "input";
}

function normalizeOptions(options: unknown): BatchAskOption[] {
  if (!Array.isArray(options)) return [];
  return options
    .map((option): BatchAskOption => {
      if (typeof option === "string") return { label: option, value: option };
      if (!isRecord(option)) return { label: "", value: "" };
      const label = String(option.label ?? "");
      return {
        label,
        value: String(option.value ?? label),
        ...(typeof option.description === "string" && option.description
          ? { description: option.description }
          : {}),
        ...(option.recommended === true ? { recommended: true } : {}),
      };
    })
    .filter((option) => option.label || option.value);
}

function normalizeQuestion(raw: unknown, index: number): BatchAskQuestion | null {
  if (!isRecord(raw)) return null;
  const type = asType(raw.type);
  const question = String(raw.question ?? "").trim();
  if (!question) return null;
  const header = typeof raw.header === "string" && raw.header.trim() !== "" ? raw.header.trim() : undefined;
  return {
    id: String(raw.id ?? `q${index + 1}`),
    type,
    question,
    ...(header !== undefined ? { header } : {}),
    ...(type === "select" && raw.multiple === true ? { multiple: true } : {}),
    options: type === "select" ? normalizeOptions(raw.options) : undefined,
    allowOther: type === "select" ? raw.allowOther !== false : undefined,
    placeholder: typeof raw.placeholder === "string" ? raw.placeholder : undefined,
    prefill: typeof raw.prefill === "string" ? raw.prefill : undefined,
  };
}

export function parseBatchAskEnvelope(title: string, placeholder?: string): BatchAskEnvelope | null {
  const looksLikeEnvelope =
    title.includes(BATCH_ASK_ENVELOPE_KEY) ||
    title.includes(QIANJI_QUESTION_ENVELOPE_KEY) ||
    placeholder === BATCH_ASK_PLACEHOLDER ||
    placeholder === QIANJI_QUESTION_PLACEHOLDER;
  if (!looksLikeEnvelope) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(title);
  } catch {
    return null;
  }
  if (
    !isRecord(parsed) ||
    (parsed[BATCH_ASK_ENVELOPE_KEY] !== 1 && parsed[QIANJI_QUESTION_ENVELOPE_KEY] !== 1)
  ) {
    return null;
  }
  if (!Array.isArray(parsed.questions) || parsed.questions.length === 0) return null;
  const questions = parsed.questions
    .map((question, index) => normalizeQuestion(question, index))
    .filter((question): question is BatchAskQuestion => Boolean(question));
  if (questions.length === 0) return null;
  const envelopeTitle = typeof parsed.title === "string" && parsed.title.trim() !== "" ? parsed.title.trim() : undefined;
  return {
    ...(envelopeTitle !== undefined ? { title: envelopeTitle } : {}),
    questions,
    review: parsed.review === true,
  };
}

export function isPermissionEnvelopeRequest(method: string, title?: string, placeholder?: string): boolean {
  if (method !== "input") return false;
  if (placeholder === QIANJI_PERMISSION_PLACEHOLDER) return true;
  return typeof title === "string" && title.includes(QIANJI_PERMISSION_ENVELOPE_KEY);
}

export function parsePermissionEnvelopeHeadline(title: string, placeholder?: string): string | null {
  if (placeholder !== QIANJI_PERMISSION_PLACEHOLDER && !title.includes(QIANJI_PERMISSION_ENVELOPE_KEY)) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(title);
    if (!isRecord(parsed) || parsed[QIANJI_PERMISSION_ENVELOPE_KEY] !== 1) return null;
    const rawTitle = typeof parsed.title === "string" ? parsed.title.trim() : "";
    return rawTitle || "需要权限确认";
  } catch {
    return null;
  }
}

export function serializeBatchAskResponse(answers: BatchAskAnswer[], cancelled = false): string {
  return JSON.stringify(cancelled ? { cancelled: true, answers } : { answers });
}

export function batchAskHeadline(envelope: BatchAskEnvelope): string {
  if (envelope.title) return envelope.title;
  if (envelope.questions.length === 1) return envelope.questions[0].question;
  return `需要回答 ${envelope.questions.length} 个问题`;
}

export function headlineForUiRequest(method: string, title?: string, placeholder?: string): string | undefined {
  if (method === "input" && title) {
    const permHeadline = parsePermissionEnvelopeHeadline(title, placeholder);
    if (permHeadline !== null) return permHeadline;
    const batch = parseBatchAskEnvelope(title, placeholder);
    if (batch) return batchAskHeadline(batch);
  }
  return title || undefined;
}

export function isBatchAskQuestionAnswered(
  question: BatchAskQuestion,
  answer: BatchAskAnswer | undefined,
): boolean {
  if (answer == null || answer.value === null || answer.value === undefined) return false;
  if (question.multiple) {
    return Array.isArray(answer.value) && answer.value.length > 0;
  }
  if (question.type === "confirm") {
    return typeof answer.value === "boolean";
  }
  return String(answer.value).trim() !== "";
}

export function isBatchAskComplete(envelope: BatchAskEnvelope, answers: Record<string, BatchAskAnswer>): boolean {
  return envelope.questions.every((question) => isBatchAskQuestionAnswered(question, answers[question.id]));
}
