/** Preserve distinct absolute POSIX paths. Drives and UNC shares use Windows comparison. */
export function localPathKey(path: string | null | undefined): string {
  // A trailing space can be part of a directory name on POSIX.
  const value = path?.startsWith("/") && !path.startsWith("//") ? path : (path ?? "").trim();
  if (value.startsWith("/") && !value.startsWith("//")) return value.replace(/\/+$/, "") || "/";
  return value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/** Whether two paths name the same place. A missing path matches nothing. */
export function sameLocalPath(left: string | null | undefined, right: string | null | undefined): boolean {
  if (!left || !right) return false;
  return localPathKey(left) === localPathKey(right);
}
