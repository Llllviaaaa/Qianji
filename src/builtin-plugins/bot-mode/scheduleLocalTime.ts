/** datetime-local stores a wall clock reading, never an ISO UTC stamp. */
export function toDatetimeLocalValue(epochMs?: number | null): string {
  if (epochMs == null || !Number.isFinite(new Date(epochMs).getTime())) return "";
  const dt = new Date(epochMs);
  return new Date(epochMs - dt.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function parseLocalRunAt(value: string): number | undefined {
  const ms = new Date(value).getTime();
  // Reject invalid values and non-existent times in a DST gap.
  return Number.isFinite(ms) && toDatetimeLocalValue(ms) === value ? ms : undefined;
}
