/** Preserve distinct absolute POSIX paths. Drives and UNC shares use Windows comparison. */
export function localPathKey(path: string | null | undefined): string {
  const value = (path ?? "").trim();
  if (value.startsWith("/") && !value.startsWith("//")) return value.replace(/\/+$/, "") || "/";
  return value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/** Whether two paths name the same place. A missing path matches nothing. */
export function sameLocalPath(left: string | null | undefined, right: string | null | undefined): boolean {
  if (!left || !right) return false;
  return localPathKey(left) === localPathKey(right);
}
