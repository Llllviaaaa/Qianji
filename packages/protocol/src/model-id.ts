/** Canonical form for comparing model IDs across providers and relays. */
export function normalizeModelId(id: string): string {
  return id
    .trim()
    .toLowerCase()
    .replace(/^models\//, "")
    // keep the last path segment: "vendor/model" and "models/vendor/model" become "model"
    .replace(/^.*\//, "")
    .replace(/:[^:]*$/, "")
    .replace(/[._\s]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/** A release date at the end of a normalized model ID. */
export const MODEL_DATE_SUFFIX = /-(\d{8}|\d{4}-\d{2}-\d{2}|\d{4})$/;
