/**
 * How a plugin contribution claims what it renders. These rules are part of the
 * plugin contract, so the slot kernel, the host views and the built-in views
 * must all read them the same way.
 */

/** Whether any pattern claims the name: exactly, as `*`, or as a `prefix*`. */
export function matchesNamePattern(patterns: readonly string[], name: string): boolean {
  const normalized = name.trim();
  return patterns.some((raw) => {
    const pattern = raw.trim();
    if (pattern === "") return false;
    if (pattern === "*" || pattern === normalized) return true;
    return pattern.endsWith("*") && normalized.startsWith(pattern.slice(0, -1));
  });
}

/**
 * The first viewer, in the given order, that claims a file by extension (with or
 * without the dot) or by MIME type (exact, or `type/*`). Case-insensitive.
 */
export function findFileViewer<T extends { extensions?: readonly string[]; mimeTypes?: readonly string[] }>(
  viewers: readonly T[],
  path: string,
  mimeType?: string,
): T | undefined {
  const lowerPath = path.trim().toLowerCase();
  const dot = lowerPath.lastIndexOf(".");
  const extension = dot >= 0 ? lowerPath.slice(dot + 1) : "";
  const mime = mimeType?.trim().toLowerCase() ?? "";

  const claimsExtension = (raw: string) => raw.trim().toLowerCase().replace(/^\./, "") === extension;
  const claimsMime = (raw: string) => {
    const pattern = raw.trim().toLowerCase();
    return pattern.endsWith("/*") ? mime.startsWith(pattern.slice(0, -1)) : pattern === mime;
  };

  return viewers.find(
    (viewer) =>
      (extension !== "" && (viewer.extensions?.some(claimsExtension) ?? false)) ||
      (mime !== "" && (viewer.mimeTypes?.some(claimsMime) ?? false)),
  );
}
