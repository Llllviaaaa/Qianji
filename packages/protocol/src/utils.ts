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
