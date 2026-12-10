/**
 * Shared runtime type guards, identifier normalizers, and error formatting
 * helpers usable across both Harness Host packages (`packages/*`) and the
 * Renderer (`src/*`, per ADR 0005).
 */

export const MAX_WIDGET_ID_LEN = 80;

/** Type guard for plain non-null, non-array objects (`Record<string, unknown>`). */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Normalize an Intelligent UI widget identifier to `[a-z0-9_-]` (max 80 chars).
 * - Without `fallback` (strict mode): throws when `raw` is not a string or yields no alphanumeric characters.
 * - With `fallback` (lenient mode): returns `fallback` when `raw` is not a string, or `(cleaned || fallback).slice(0, 80)`.
 */
export function normalizeWidgetId(raw: unknown, fallback?: string): string {
  if (typeof raw !== "string") {
    if (fallback !== undefined) return fallback;
    throw new Error('Widget "id" must be a non-empty string.');
  }
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!normalized) {
    if (fallback !== undefined) return fallback.slice(0, MAX_WIDGET_ID_LEN);
    throw new Error('Widget "id" must contain at least one alphanumeric character.');
  }
  return normalized.slice(0, MAX_WIDGET_ID_LEN);
}

/** Extract a concise human-readable message from any thrown value. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const EFFORT_ID_RE = /^[a-zA-Z0-9._:-]{1,64}$/;

/** Whether `value` can name a reasoning effort, including custom tiers. */
export function isEffortId(value: string): boolean {
  return EFFORT_ID_RE.test(value);
}

const QUOTA_OR_BILLING_RE =
  /\b(?:insufficient_quota|credit_balance_exhausted|billing_hard_limit_reached|quota_exceeded|account_deactivated|insufficient_balance|balance_insufficient)\b|quota\s+exceeded|exceeded\s+your\s+current\s+quota|credit\s+balance\s+is\s+too\s+low|余额不足|额度不足|配额不足|已欠费|账户欠费/i;

/** Whether provider error text reports an exhausted quota or balance, which retrying cannot fix. */
export function isQuotaOrBillingText(text: string): boolean {
  return QUOTA_OR_BILLING_RE.test(text);
}
