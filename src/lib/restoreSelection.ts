export interface RestoreFile {
  path: string;
  header: string;
  hunks: string[];
}

/** Preserve the exact Git bytes (including CRLF and missing final newline markers).
 * Unknown headers, mode changes, lossy text and ambiguous paths are never applied. */
export function restorePreview(diff: string, paths: readonly string[]): RestoreFile[] {
  const targets = new Set(paths);
  const found = new Map<string, RestoreFile | null>();
  for (const section of diff.split(/(?<=\n)(?=diff --git )/)) {
    const [header, ...hunks] = section.split(/(?<=\n)(?=@@ -\d)/);
    if (!hunks.length || section.includes("\uFFFD") || !section.endsWith("\n")) continue;
    const match = /^diff --git a\/([^\n\t\r\\"]+) b\/\1\n(deleted file mode 100(?:644|755)\n)?index [a-f\d]+\.\.[a-f\d]+(?: 100(?:644|755))?\n--- a\/\1\t?\n\+\+\+ (b\/\1\t?|\/dev\/null)\n$/.exec(header);
    if (!match || Boolean(match[2]) !== (match[3] === "/dev/null")) continue;
    const path = match[1];
    if (!targets.has(path) || path.split("/").some(part => !part || part === "." || part === "..")) continue;
    if (hunks.some(hunk => !/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@[^\n]*\n(?:[ +\-\\][^\n]*\n)+$/.test(hunk))) continue;
    found.set(path, found.has(path) ? null : { path, header, hunks });
  }
  return [...found.values()].filter((file): file is RestoreFile => file !== null);
}

export function restorePatch(files: RestoreFile[], selected: ReadonlySet<string>) {
  return files.map(({ path, header, hunks }) => {
    const body = hunks.filter((_, index) => selected.has(hunkKey(path, index))).join("");
    return body ? header + body : "";
  }).join("");
}

export function hunkKey(path: string, index: number) {
  return JSON.stringify([path, index]);
}
