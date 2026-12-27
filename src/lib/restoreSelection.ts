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

/** Read the diff in reverse for the preview. The apply path only uses the original patch. */
export function undoHunkView(hunk: string) {
  const [header, ...lines] = hunk.split("\n");
  const start = Number(/ \+(\d+)/.exec(header)?.[1] ?? 0);
  type Part = { kind: "remove" | "restore" | "context"; lines: string[]; noNewline: boolean; lineEnding?: string };
  const parts: Part[] = [];
  let remove = 0;
  let restore = 0;
  for (const line of lines) {
    if (!line) continue;
    const last = parts.at(-1);
    if (line.startsWith("\\")) {
      if (last) last.noNewline = true;
      continue;
    }
    const kind = line.startsWith("+") ? "remove" : line.startsWith("-") ? "restore" : "context";
    if (kind === "remove") remove++;
    if (kind === "restore") restore++;
    const text = line.slice(1);
    if (last?.kind === kind) last.lines.push(text);
    else parts.push({ kind, lines: [text], noNewline: false });
  }
  // Label otherwise identical replacement blocks before hiding CR in the preview.
  for (const [index, before] of parts.entries()) {
    const after = parts[index + 1];
    if (before.kind !== "restore" || after?.kind !== "remove" || before.noNewline || after.noNewline ||
        before.lines.length !== after.lines.length) continue;
    if (!before.lines.every((line, i) => line.replace(/\r$/, "") === after.lines[i].replace(/\r$/, "")) ||
        !before.lines.some((line, i) => line !== after.lines[i])) continue;
    for (const part of [before, after]) {
      const crlf = part.lines.filter(line => line.endsWith("\r")).length;
      part.lineEnding = crlf === 0 ? "LF" : crlf === part.lines.length ? "CRLF" : "混合 CRLF 和 LF";
    }
  }
  for (const part of parts) part.lines = part.lines.map(line => line.replace(/\r$/, ""));
  return { start, remove, restore, parts };
}
