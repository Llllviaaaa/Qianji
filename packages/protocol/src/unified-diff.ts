/**
 * Reads `git diff` output into files, hunks and numbered lines, including
 * quoted (non-ASCII) paths, renames and binary files.
 */

export interface ParsedDiffLine {
  kind: "ctx" | "del" | "add" | "meta";
  text: string;
  oldNum: number | null;
  newNum: number | null;
}

export interface ParsedDiffHunk {
  oldStart: number;
  newStart: number;
  header: string;
  lines: ParsedDiffLine[];
}

export interface ParsedDiffFile {
  oldPath: string;
  newPath: string;
  binary: boolean;
  hunks: ParsedDiffHunk[];
}

export interface ParsedDiff {
  files: ParsedDiffFile[];
}

const QUOTED_PATH = '"(?:[^"\\\\]|\\\\.)*"';
const C_ESCAPES: Readonly<Record<string, number>> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
  '"': 34,
  "\\": 92,
};

const pathEncoder = new TextEncoder();
const pathDecoder = new TextDecoder();

export function decodeGitPath(raw: string): string {
  if (raw.length < 2 || !raw.startsWith('"') || !raw.endsWith('"')) return raw;
  const body = raw.slice(1, -1);
  const bytes: number[] = [];
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i] ?? "";
    if (char !== "\\") {
      for (const byte of pathEncoder.encode(char)) bytes.push(byte);
      continue;
    }
    const escaped = body[i + 1];
    const simple = escaped === undefined ? undefined : C_ESCAPES[escaped];
    if (simple !== undefined) {
      bytes.push(simple);
      i += 1;
      continue;
    }
    const octal = /^[0-7]{1,3}/.exec(body.slice(i + 1));
    if (octal !== null && octal[0] !== undefined) {
      bytes.push(Number.parseInt(octal[0], 8));
      i += octal[0].length;
      continue;
    }
    for (const byte of pathEncoder.encode(char)) bytes.push(byte);
  }
  return pathDecoder.decode(new Uint8Array(bytes));
}

function headerPath(raw: string): string {
  return decodeGitPath(raw.endsWith("\t") ? raw.slice(0, -1) : raw);
}

function parseHunkHeader(
  line: string,
): { oldStart: number; oldCount: number; newStart: number; newCount: number; header: string } | null {
  const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(line);
  if (match === null) return null;
  return {
    oldStart: Number(match[1] ?? 0),
    oldCount: Number(match[2] ?? 1),
    newStart: Number(match[3] ?? 0),
    newCount: Number(match[4] ?? 1),
    header: match[5] ?? "",
  };
}

function pathsFromGitHeader(rest: string): { oldPath: string; newPath: string } | null {
  const quoted = new RegExp(`^(${QUOTED_PATH}) (${QUOTED_PATH})$`).exec(rest);
  if (quoted !== null && quoted[1] !== undefined && quoted[2] !== undefined) {
    return { oldPath: decodeGitPath(quoted[1]), newPath: decodeGitPath(quoted[2]) };
  }
  for (let at = rest.indexOf(" b/"); at !== -1; at = rest.indexOf(" b/", at + 1)) {
    const oldPath = rest.slice(0, at);
    const newPath = rest.slice(at + 1);
    if (oldPath.startsWith("a/") && newPath.startsWith("b/") && oldPath.slice(2) === newPath.slice(2)) {
      return { oldPath, newPath };
    }
  }
  return null;
}

function pathsFromBinaryLine(raw: string): { oldPath: string; newPath: string } | null {
  const body = raw.slice("Binary files ".length).replace(/ differ$/, "");
  const quoted = new RegExp(`^(${QUOTED_PATH}) and (${QUOTED_PATH})$`).exec(body);
  if (quoted !== null && quoted[1] !== undefined && quoted[2] !== undefined) {
    return { oldPath: decodeGitPath(quoted[1]), newPath: decodeGitPath(quoted[2]) };
  }
  for (let at = body.indexOf(" and "); at !== -1; at = body.indexOf(" and ", at + 1)) {
    const oldPath = decodeGitPath(body.slice(0, at));
    const newPath = decodeGitPath(body.slice(at + " and ".length));
    const oldSide = oldPath === "/dev/null" || oldPath.startsWith("a/");
    const newSide = newPath === "/dev/null" || newPath.startsWith("b/");
    if (oldSide && newSide) return { oldPath, newPath };
  }
  return null;
}

export function parseUnifiedDiff(text: string): ParsedDiff {
  const files: ParsedDiffFile[] = [];
  let current: ParsedDiffFile | null = null;
  let inHunk = false;
  let hunk: ParsedDiffHunk | null = null;
  let oldNum = 0;
  let newNum = 0;
  let oldEnd = 0;
  let newEnd = 0;

  const flushHunk = (): void => {
    if (current !== null && hunk !== null) current.hunks.push(hunk);
    hunk = null;
    inHunk = false;
  };

  for (const raw of text.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      flushHunk();
      current = { oldPath: "", newPath: "", binary: false, hunks: [] };
      const headPaths = pathsFromGitHeader(raw.slice("diff --git ".length));
      if (headPaths !== null) {
        current.oldPath = headPaths.oldPath;
        current.newPath = headPaths.newPath;
      }
      files.push(current);
      continue;
    }
    if (current === null) continue;
    if (raw.startsWith("rename from ")) {
      current.oldPath = decodeGitPath(raw.slice("rename from ".length));
      continue;
    }
    if (raw.startsWith("rename to ")) {
      current.newPath = decodeGitPath(raw.slice("rename to ".length));
      continue;
    }
    if (raw.startsWith("Binary files ") || raw === "GIT binary patch") {
      flushHunk();
      current.binary = true;
      if (raw.startsWith("Binary files ")) {
        const binPaths = pathsFromBinaryLine(raw);
        if (binPaths !== null) {
          current.oldPath = binPaths.oldPath;
          current.newPath = binPaths.newPath;
        }
      }
      continue;
    }
    if (!inHunk && raw.startsWith("--- ")) {
      flushHunk();
      current.oldPath = headerPath(raw.slice(4));
      continue;
    }
    if (!inHunk && raw.startsWith("+++ ")) {
      current.newPath = headerPath(raw.slice(4));
      continue;
    }
    const header = parseHunkHeader(raw);
    if (header !== null) {
      flushHunk();
      hunk = { oldStart: header.oldStart, newStart: header.newStart, header: header.header, lines: [] };
      oldNum = header.oldStart;
      newNum = header.newStart;
      oldEnd = header.oldStart + header.oldCount;
      newEnd = header.newStart + header.newCount;
      inHunk = true;
      continue;
    }
    if (!inHunk || hunk === null) continue;
    // With `diff.suppressBlankEmpty`, git writes a blank context line without its leading space.
    const blankContext = (raw === "" || raw === "\r") && oldNum < oldEnd && newNum < newEnd;
    const marker = blankContext ? " " : raw[0];
    if (marker === "\\") {
      hunk.lines.push({ kind: "meta", text: raw.slice(1), oldNum: null, newNum: null });
      continue;
    }
    if (marker === " ") {
      hunk.lines.push({ kind: "ctx", text: raw.slice(1), oldNum, newNum });
      oldNum += 1;
      newNum += 1;
    } else if (marker === "-") {
      hunk.lines.push({ kind: "del", text: raw.slice(1), oldNum, newNum: null });
      oldNum += 1;
    } else if (marker === "+") {
      hunk.lines.push({ kind: "add", text: raw.slice(1), oldNum: null, newNum });
      newNum += 1;
    } else {
      flushHunk();
    }
  }
  flushHunk();
  return { files };
}

export function displayPath(path: string): string {
  if (path === "/dev/null") return path;
  if (path.startsWith("a/") || path.startsWith("b/")) return path.slice(2);
  return path;
}

/** Added and removed line totals of a whole diff. */
export function aggregateDiffStats(diff: string | undefined | null): { add: number; del: number } {
  let add = 0;
  let del = 0;
  if (!diff) return { add, del };
  for (const line of diff.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) add += 1;
    else if (line.startsWith("-") && !line.startsWith("---")) del += 1;
  }
  return { add, del };
}
