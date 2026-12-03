/**
 * Process-name, protected-PID, POSIX signal-probe, and inline runtime kill
 * matchers for `self-guard.ts`.
 */
import { stripOuterQuotes, unwrapTokenPunctuation } from "./self-guard-shell.ts";

const BENIGN_TEXT_VERBS = new Set([
  "echo",
  "printf",
  "git",
  "rg",
  "grep",
  "egrep",
  "fgrep",
  "findstr",
  "cat",
  "type",
  "head",
  "tail",
  "wc",
  "ls",
  "dir",
]);

export const UPSTREAM_PROCESS_QUERY_VERBS = new Set([
  "ps",
  "pgrep",
  "pidof",
  "tasklist",
  "get-process",
  "gps",
  "get-ciminstance",
  "gcim",
  "get-wmiobject",
  "gwmi",
  "wmic",
  "grep",
  "egrep",
  "fgrep",
  "rg",
  "findstr",
  "where-object",
  "where",
  "?",
  "awk",
  "gawk",
  "sed",
  "cut",
  "tr",
  "foreach-object",
  "foreach",
  "%",
  "select-object",
  "select",
]);

/**
 * True if `token` (an argument, filter value, or pattern) targets the `qianji`
 * or `qianji-harness` process/binary rather than an unrelated file inside a
 * folder whose name happens to contain `qianji`.
 */
const QIANJI_IMAGE_PATTERN =
  /^\*?(?:qianji|qianji-harness)(?:-(?:x86_64|aarch64|i686)-[a-z0-9_-]+)?\*?(?:\.exe)?\*?$/i;

function tokenTargetsQianjiProcess(rawToken: string): boolean {
  const cleaned = unwrapTokenPunctuation(rawToken);
  if (!cleaned) return false;

  // Handle key=value, /IM:qianji.exe, WMI/taskkill filters, and PowerShell scriptblock expressions.
  const filterParts = cleaned.split(/[\s=:,'"{}()[\];]+/).filter(Boolean);
  const candidates = filterParts.length > 1 ? [cleaned, ...filterParts] : [cleaned];

  for (const candidate of candidates) {
    const token = unwrapTokenPunctuation(candidate).replace(/^%+/, "*").replace(/%+$/, "*");
    if (!token || token.startsWith("-")) continue;

    const hasPathSep = token.includes("/") || token.includes("\\");
    if (hasPathSep) {
      const slash = Math.max(token.lastIndexOf("/"), token.lastIndexOf("\\"));
      const base = token.slice(slash + 1);
      if (QIANJI_IMAGE_PATTERN.test(base)) {
        return true;
      }
      continue;
    }

    if (QIANJI_IMAGE_PATTERN.test(token)) {
      return true;
    }
  }
  return false;
}

export function segmentMentionsQianjiProcess(tokens: readonly string[], rawSegment: string): boolean {
  if (tokens.some((token) => tokenTargetsQianjiProcess(token))) return true;
  if (
    /(?:imagename|name|commandline|processname|path)\s*(?:-?[ic]?(?:eq|like|match)|=)\s*['"]?[%*]?(?:qianji|qianji-harness)(?:-(?:x86_64|aarch64|i686)-[a-z0-9_-]+)?\*?(?:\.exe)?[%*]?['"]?/i.test(
      rawSegment,
    )
  ) {
    return true;
  }
  return /(?:name|processname|commandline|path)\s*\.\s*(?:contains|startswith|equals)\s*\(\s*['"](?:qianji|qianji-harness)(?:\.exe)?['"]/i.test(
    rawSegment,
  );
}

export function matchesProtectedPidToken(raw: string, protectedPids?: ReadonlySet<number>): boolean {
  const token = stripOuterQuotes(raw).trim();
  if (!token) return false;
  if (/^\$\{?PPID\}?$/.test(token)) return true;
  if (protectedPids === undefined || protectedPids.size === 0) return false;
  for (const part of token.split(",")) {
    const trimmed = part.trim();
    if (/^\d+$/.test(trimmed) && protectedPids.has(Number(trimmed))) {
      return true;
    }
  }
  return false;
}

function filterMatchesProtectedPid(filter: string, protectedPids?: ReadonlySet<number>): boolean {
  if (protectedPids === undefined || protectedPids.size === 0) return false;
  const cleaned = unwrapTokenPunctuation(filter);
  for (const pid of protectedPids) {
    if (new RegExp(`\\bpid\\s+eq\\s+${pid}\\b`, "i").test(cleaned)) return true;
  }
  return false;
}

export function taskkillTargetsProtectedPid(args: readonly string[], protectedPids?: ReadonlySet<number>): boolean {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (/^(?:\/+|-)pid$/i.test(arg)) {
      if (i + 1 < args.length && matchesProtectedPidToken(args[i + 1], protectedPids)) return true;
      continue;
    }
    const colonMatch = /^(?:\/+|-)pid:(.*)$/i.exec(arg);
    if (colonMatch && matchesProtectedPidToken(colonMatch[1], protectedPids)) return true;
    if (/^(?:\/+|-)fi$/i.test(arg) && i + 1 < args.length) {
      if (filterMatchesProtectedPid(args[i + 1], protectedPids)) return true;
      continue;
    }
    const fiColonMatch = /^(?:\/+|-)fi:(.*)$/i.exec(arg);
    if (fiColonMatch) {
      const combined = i + 1 < args.length ? `${fiColonMatch[1]} ${args.slice(i + 1).join(" ")}` : fiColonMatch[1];
      if (filterMatchesProtectedPid(combined, protectedPids)) return true;
    }
  }
  return false;
}

export function stopProcessTargetsProtectedPid(args: readonly string[], protectedPids?: ReadonlySet<number>): boolean {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (/^-id$/i.test(arg)) {
      if (i + 1 < args.length && matchesProtectedPidToken(args[i + 1], protectedPids)) return true;
      i += 1;
      continue;
    }
    if (!arg.startsWith("-") && matchesProtectedPidToken(arg, protectedPids)) {
      return true;
    }
  }
  return false;
}

export function segmentTargetsProtectedPid(
  args: readonly string[],
  rawSegment: string,
  protectedPids?: ReadonlySet<number>,
): boolean {
  if (protectedPids === undefined || protectedPids.size === 0) return false;
  for (let i = 0; i < args.length; i += 1) {
    if (/^-(?:id|pid)$/i.test(args[i]) && i + 1 < args.length) {
      if (matchesProtectedPidToken(args[i + 1], protectedPids)) return true;
    }
  }
  const pidExprRe = /(?:\b(?:id|pid|processid)\b|\$_\.(?:id|processid))\s*(?:-?[ic]?eq|=)\s*['"]?(\d+)['"]?/gi;
  let match = pidExprRe.exec(rawSegment);
  while (match !== null) {
    if (protectedPids.has(Number(match[1]))) return true;
    match = pidExprRe.exec(rawSegment);
  }
  return false;
}

export function isPosixZeroSignalProbe(args: readonly string[]): boolean {
  for (let i = 0; i < args.length; i += 1) {
    const arg = stripOuterQuotes(args[i]);
    if (arg === "--") break;
    if (/^-(?:sig)?0$/i.test(arg) || /^--signal=(?:sig)?0$/i.test(arg)) {
      return true;
    }
    if ((arg === "-s" || arg === "-n" || arg === "--signal") && i + 1 < args.length) {
      if (/^(?:sig)?0$/i.test(stripOuterQuotes(args[i + 1]))) {
        return true;
      }
      i += 1;
    }
  }
  return false;
}

export function posixKillTargetsProtectedPid(args: readonly string[], protectedPids?: ReadonlySet<number>): boolean {
  if (isPosixZeroSignalProbe(args)) return false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--") continue;
    if (arg === "-s" || arg === "-n" || arg === "--signal") {
      i += 1;
      continue;
    }
    if (arg.startsWith("-")) continue;
    if (matchesProtectedPidToken(arg, protectedPids)) return true;
  }
  return false;
}

function isZeroSignalLiteral(raw: string | undefined): boolean {
  if (raw === undefined) return false;
  const cleaned = stripOuterQuotes(raw.trim());
  return cleaned === "0" || cleaned.toUpperCase() === "SIG0";
}

export function checkInlineRuntimeKill(
  verb: string,
  rawPipeline: string,
  protectedPids?: ReadonlySet<number>,
): boolean {
  if (BENIGN_TEXT_VERBS.has(verb)) return false;

  // PowerShell `(Get-Process qianji).Kill()` or `Get-Process qianji | ForEach-Object { $_.Kill() }`
  if (
    /\b(?:get-process|gps)\b[^;]*\bqianji(?:-harness)?(?:-(?:x86_64|aarch64|i686)-[a-z0-9_-]+)?(?:\.exe)?\b[^;]*\.\s*(?:kill|closemainwindow)\s*\(/i.test(
      rawPipeline,
    )
  ) {
    return true;
  }

  // .NET `[System.Diagnostics.Process]::GetProcessesByName('qianji')` with `.Kill()` / `Stop-Process`
  if (
    /\[(?:system\.)?diagnostics\.process\]::getprocessesbyname\s*\([^)]*\bqianji(?:-harness)?(?:-(?:x86_64|aarch64|i686)-[a-z0-9_-]+)?(?:\.exe)?\b[^)]*\)[^;]*(?:\.\s*(?:kill|closemainwindow)\s*\(|\b(?:stop-process|spps|kill)\b)/i.test(
      rawPipeline,
    )
  ) {
    return true;
  }

  // PowerShell `(Get-Process -Id <PID>).Kill()` or `[System.Diagnostics.Process]::GetProcessById(<PID>).Kill()`
  if (protectedPids !== undefined && protectedPids.size > 0) {
    const psPidKillRe =
      /(?:\b(?:get-process|gps)\b[^;]*?-id\s+(\d+)\b|\[(?:system\.)?diagnostics\.process\]::getprocessbyid\s*\(\s*(\d+)\s*\))[^;]*\.\s*(?:kill|closemainwindow)\s*\(/gi;
    let psMatch = psPidKillRe.exec(rawPipeline);
    while (psMatch !== null) {
      const pidNum = Number(psMatch[1] ?? psMatch[2]);
      if (protectedPids.has(pidNum)) return true;
      psMatch = psPidKillRe.exec(rawPipeline);
    }
  }

  // WMI / CIM process termination referencing qianji
  if (
    /\bwin32_process\b[^]*?\bqianji(?:-harness)?(?:-(?:x86_64|aarch64|i686)-[a-z0-9_-]+)?(?:\.exe)?\b[^]*?\b(?:terminate|remove-ciminstance|remove-wmiobject)\b/i.test(
      rawPipeline,
    )
  ) {
    return true;
  }

  // Inline `node -e "process.kill(process.ppid)"` or `python -c "os.kill(os.getppid(), 9)"`
  const ppidKillRe =
    /\b(?:process|os)\.kill\s*\(\s*(?:process\.ppid|os\.getppid\s*\(\s*\))(?:\s*,\s*([^)]+?))?\s*\)/g;
  let ppidMatch = ppidKillRe.exec(rawPipeline);
  while (ppidMatch !== null) {
    if (!isZeroSignalLiteral(ppidMatch[1])) return true;
    ppidMatch = ppidKillRe.exec(rawPipeline);
  }

  // Inline `node -e "process.kill(PID)"` or `python -c "os.kill(PID, ...)"` (excluding signal-0 probes)
  if (protectedPids !== undefined && protectedPids.size > 0) {
    const killCallRe = /\b(?:process|os)\.kill\s*\(\s*(\d+)\b(?:\s*,\s*([^)]+?))?\s*\)/g;
    let match = killCallRe.exec(rawPipeline);
    while (match !== null) {
      if (!isZeroSignalLiteral(match[2]) && protectedPids.has(Number(match[1]))) {
        return true;
      }
      match = killCallRe.exec(rawPipeline);
    }
  }

  return false;
}
