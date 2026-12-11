/** Text shortening shared by the Bot store modules. */
export function truncateCodepoints(raw: string, maxChars: number): string {
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (normalized === "") return "";
  const chars = [...normalized];
  return chars.length <= maxChars ? normalized : `${chars.slice(0, Math.max(1, maxChars - 1)).join("")}…`;
}
