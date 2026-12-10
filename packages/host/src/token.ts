import { timingSafeEqual } from "node:crypto";

/** Constant-time check of an offered secret; an empty or missing value never matches. */
export function timingSafeTokenEqual(actual: string | undefined, expected: string): boolean {
  if (typeof actual !== "string" || actual.length === 0 || expected.length === 0) return false;
  const bufA = Buffer.from(actual, "utf8");
  const bufB = Buffer.from(expected, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}
