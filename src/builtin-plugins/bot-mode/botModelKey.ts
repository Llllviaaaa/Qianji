/** A model as the value of a select: `provider::model`, or empty to follow the default. */
export function encodeBotModelKey(ref?: { provider: string; model: string }): string {
  return ref?.provider && ref?.model ? `${ref.provider}::${ref.model}` : "";
}

export function decodeBotModelKey(raw: string): { provider: string; model: string } | null {
  const idx = raw.indexOf("::");
  if (idx <= 0 || idx >= raw.length - 2) return null;
  return { provider: raw.slice(0, idx), model: raw.slice(idx + 2) };
}
