import { isRecord, type QuestionAnswerItem, type QuestionItem, type QuestionResponsePayload } from "@qianji/protocol";

export {
  QUESTION_ENVELOPE_KEY,
  QUESTION_PLACEHOLDER,
  LEGACY_BATCH_ASK_KEY,
  LEGACY_BATCH_ASK_PLACEHOLDER,
  isAllQuestionsAnswered,
  isQuestionAnswered,
  normalizeQuestionKind,
  normalizeQuestionOptions,
  normalizeQuestionnaireInput,
  readQuestionEnvelope,
  serializeQuestionEnvelope,
  serializeQuestionResponse,
  stripRecommendedPrefix,
} from "@qianji/protocol";
export type {
  NormalizeQuestionsOptions,
  QuestionAnswerItem,
  QuestionEnvelope,
  QuestionItem,
  QuestionKind,
  QuestionOption,
  QuestionResponsePayload,
} from "@qianji/protocol";

export const QUESTION_NAMESPACE = "qianji-question";

export interface QuestionResultPayload {
  status: "answered" | "cancelled" | "unattended";
  title?: string;
  answers: Array<{
    id: string;
    header?: string;
    question: string;
    answer: string | string[] | boolean | null;
    display: string;
    wasCustom?: boolean;
    note?: string;
  }>;
  message?: string;
}

export interface QuestionHistoryRecord extends QuestionResultPayload {
  id: string;
  createdAt: number;
}

export function parseQuestionResponse(raw: unknown): QuestionResponsePayload | null {
  if (raw === undefined || raw === null) return { cancelled: true, answers: [] };
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed === "") return { cancelled: true, answers: [] };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!isRecord(parsed)) return null;
    const answers = Array.isArray(parsed.answers)
      ? parsed.answers.filter((item): item is QuestionAnswerItem => isRecord(item) && typeof item.id === "string")
      : [];
    return {
      cancelled: parsed.cancelled === true,
      answers,
    };
  } catch {
    return null;
  }
}

export function formatAnswerDisplay(question: QuestionItem, answer: QuestionAnswerItem | undefined): string {
  if (answer === undefined || answer.value === null || answer.value === undefined) return "未回答";
  if (question.type === "confirm") {
    return answer.value === true ? "是" : "否";
  }
  if (Array.isArray(answer.labels) && answer.labels.length > 0) {
    return answer.labels.join("、");
  }
  if (Array.isArray(answer.value)) {
    return answer.value.join("、");
  }
  if (typeof answer.label === "string" && answer.label.trim() !== "") {
    return answer.label.trim();
  }
  return String(answer.value);
}

export function parseQuestionResultPayload(rawResult: unknown): QuestionResultPayload | null {
  if (typeof rawResult !== "string" || rawResult.trim() === "") return null;
  try {
    const parsed: unknown = JSON.parse(rawResult);
    if (!isRecord(parsed) || typeof parsed.status !== "string" || !Array.isArray(parsed.answers)) {
      return null;
    }
    if (parsed.status !== "answered" && parsed.status !== "cancelled" && parsed.status !== "unattended") {
      return null;
    }
    return parsed as unknown as QuestionResultPayload;
  } catch {
    return null;
  }
}
