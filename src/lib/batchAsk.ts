/** Headlines for the structured question and permission requests plugins send. */
import {
  PERMISSION_ENVELOPE_KEY,
  PERMISSION_PLACEHOLDER,
  readPermissionEnvelope,
  readQuestionEnvelope,
  type QuestionEnvelope,
} from "@qianji/protocol";

export function isPermissionEnvelopeRequest(method: string, title?: string, placeholder?: string): boolean {
  if (method !== "input") return false;
  if (placeholder === PERMISSION_PLACEHOLDER) return true;
  return typeof title === "string" && title.includes(PERMISSION_ENVELOPE_KEY);
}

export function batchAskHeadline(envelope: QuestionEnvelope): string {
  if (envelope.title) return envelope.title;
  if (envelope.questions.length === 1) return envelope.questions[0].question;
  return `需要回答 ${envelope.questions.length} 个问题`;
}

export function headlineForUiRequest(method: string, title?: string, placeholder?: string): string | undefined {
  if (method === "input" && title) {
    const permission = readPermissionEnvelope({ method, title, placeholder });
    if (permission !== null) return permission.title;
    const batch = readQuestionEnvelope({ method, title, placeholder });
    if (batch) return batchAskHeadline(batch);
  }
  return title || undefined;
}
