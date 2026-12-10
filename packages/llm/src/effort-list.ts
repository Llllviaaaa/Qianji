/** Reasoning efforts a model listing advertises, always including a way to turn reasoning off. */
export function parseEffortList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const list: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const normalized = item.trim().toLowerCase();
    if (!/^[a-z0-9._:-]{1,64}$/.test(normalized) || seen.has(normalized)) continue;
    seen.add(normalized);
    list.push(normalized);
  }
  if (list.length === 0) return undefined;
  if (!seen.has("off") && !seen.has("none")) {
    return ["off", ...list];
  }
  return list;
}
