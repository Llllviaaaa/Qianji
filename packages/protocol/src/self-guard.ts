/**
 * Self-preservation command guard: detects shell / PowerShell / CMD / WMI
 * invocations that would terminate Qianji (`qianji` / `qianji-harness`) or its
 * live host PIDs while avoiding false positives on normal developer commands
 * such as `git commit -m "fix taskkill qianji"` or `rg qianji`.
 */
import {
  UPSTREAM_PROCESS_QUERY_VERBS,
  checkInlineRuntimeKill,
  isPosixZeroSignalProbe,
  matchesProtectedPidToken,
  posixKillTargetsProtectedPid,
  segmentMentionsQianjiProcess,
  segmentTargetsProtectedPid,
  stopProcessTargetsProtectedPid,
  taskkillTargetsProtectedPid,
} from "./self-guard-matchers.ts";
import {
  extractCommandSubstitutions,
  extractShellWrapperScript,
  extractXargsTarget,
  normalizeVerb,
  splitPipelines,
  stripLeadingWrappers,
  stripOuterQuotes,
  tokenizeSegment,
} from "./self-guard-shell.ts";

const SELF_KILL_REASON =
  "已拦截针对千机自身进程（qianji / qianji-harness）的终止命令，防止应用自杀闪退。";

const MAX_RECURSION_DEPTH = 6;

/**
 * Returns a human-readable block reason when `command` attempts to kill
 * `qianji`, `qianji-harness`, or any PID in `protectedPids`; otherwise `undefined`.
 */
export function inspectSelfKillCommand(
  command: string,
  protectedPids?: ReadonlySet<number>,
  depth = 0,
): string | undefined {
  if (depth > MAX_RECURSION_DEPTH) return undefined;
  const trimmed = command.trim();
  if (!trimmed) return undefined;

  for (const sub of extractCommandSubstitutions(trimmed)) {
    const subViolation = inspectSelfKillCommand(sub, protectedPids, depth + 1);
    if (subViolation !== undefined) return subViolation;
  }

  for (const pipeline of splitPipelines(trimmed)) {
    let upstreamTargetsQianji = false;
    const rawPipeline = pipeline.segments.join(" | ");

    for (const rawSegment of pipeline.segments) {
      const strippedParen = rawSegment.trim();
      if (
        (strippedParen.startsWith("(") && strippedParen.endsWith(")")) ||
        (strippedParen.startsWith("{") && strippedParen.endsWith("}"))
      ) {
        const inner = strippedParen.slice(1, -1).trim();
        // Guard against `(Get-Process qianji).Kill()` which starts with `(` but closes before `.Kill()`
        if (inner && inspectSelfKillCommand(inner, protectedPids, depth + 1) !== undefined) {
          return SELF_KILL_REASON;
        }
      }

      const rawTokens = tokenizeSegment(rawSegment);
      const tokens = stripLeadingWrappers(rawTokens);
      if (tokens.length === 0) continue;

      const verb = normalizeVerb(tokens[0]);
      const args = tokens.slice(1);

      const nestedScript = extractShellWrapperScript(verb, args);
      if (nestedScript !== undefined) {
        const nestedViolation = inspectSelfKillCommand(nestedScript, protectedPids, depth + 1);
        if (nestedViolation !== undefined) return nestedViolation;
      }

      if (checkInlineRuntimeKill(verb, rawPipeline, protectedPids)) {
        return SELF_KILL_REASON;
      }

      if (verb === "xargs") {
        const target = extractXargsTarget(args);
        if (target.length > 0) {
          const targetVerb = normalizeVerb(target[0]);
          if (
            upstreamTargetsQianji &&
            (targetVerb === "kill" ||
              targetVerb === "taskkill" ||
              targetVerb === "tskill" ||
              targetVerb === "stop-process" ||
              targetVerb === "spps")
          ) {
            return SELF_KILL_REASON;
          }
          const xargsNested = inspectSelfKillCommand(target.join(" "), protectedPids, depth + 1);
          if (xargsNested !== undefined) return xargsNested;
        }
      }

      if (verb === "taskkill" || verb === "tskill") {
        if (segmentMentionsQianjiProcess(args, rawSegment) || taskkillTargetsProtectedPid(args, protectedPids)) {
          return SELF_KILL_REASON;
        }
        if (verb === "tskill" && args.some((arg) => matchesProtectedPidToken(arg, protectedPids))) {
          return SELF_KILL_REASON;
        }
      } else if (verb === "stop-process" || verb === "spps") {
        if (
          upstreamTargetsQianji ||
          segmentMentionsQianjiProcess(args, rawSegment) ||
          stopProcessTargetsProtectedPid(args, protectedPids)
        ) {
          return SELF_KILL_REASON;
        }
      } else if (verb === "pkill" || verb === "killall" || verb === "skill") {
        if (segmentMentionsQianjiProcess(args, rawSegment)) {
          return SELF_KILL_REASON;
        }
      } else if (verb === "kill") {
        // Covers POSIX `kill` (including `kill $(pgrep qianji)`) and PowerShell's `kill` alias for `Stop-Process`.
        if (!isPosixZeroSignalProbe(args)) {
          const substitutionTargetsQianji = extractCommandSubstitutions(rawSegment).some((sub) =>
            /\bqianji(?:-harness)?(?:-(?:x86_64|aarch64|i686)-[a-z0-9_-]+)?(?:\.exe)?\b/i.test(sub),
          );
          if (
            upstreamTargetsQianji ||
            substitutionTargetsQianji ||
            segmentMentionsQianjiProcess(args, rawSegment) ||
            posixKillTargetsProtectedPid(args, protectedPids) ||
            stopProcessTargetsProtectedPid(args, protectedPids)
          ) {
            return SELF_KILL_REASON;
          }
        }
      } else if (verb === "wmic") {
        const isProcessTarget = args.some((arg) => normalizeVerb(arg) === "process");
        const isDestructive = args.some((arg) => /^(?:delete|terminate)$/i.test(stripOuterQuotes(arg)));
        const targetsProtectedPid =
          protectedPids !== undefined &&
          Array.from(protectedPids).some((pid) =>
            new RegExp(`\\bprocessid\\s*=\\s*['"]?${pid}['"]?\\b`, "i").test(rawSegment),
          );
        if (isProcessTarget && isDestructive && (segmentMentionsQianjiProcess(args, rawSegment) || targetsProtectedPid)) {
          return SELF_KILL_REASON;
        }
      } else if (
        (verb === "invoke-cimmethod" || verb === "icim" || verb === "invoke-wmimethod" || verb === "iwmi") &&
        upstreamTargetsQianji &&
        args.some((arg) => /^terminate$/i.test(stripOuterQuotes(arg)))
      ) {
        return SELF_KILL_REASON;
      } else if ((verb === "remove-ciminstance" || verb === "rcim" || verb === "remove-wmiobject" || verb === "rwmi") && upstreamTargetsQianji) {
        return SELF_KILL_REASON;
      } else if (
        (verb === "foreach-object" || verb === "foreach" || verb === "%") &&
        upstreamTargetsQianji &&
        /\.\s*(?:kill|closemainwindow)\s*\(/i.test(rawSegment)
      ) {
        return SELF_KILL_REASON;
      }

      if (
        UPSTREAM_PROCESS_QUERY_VERBS.has(verb) &&
        (segmentMentionsQianjiProcess(args, rawSegment) ||
          segmentTargetsProtectedPid(args, rawSegment, protectedPids))
      ) {
        upstreamTargetsQianji = true;
      } else if (
        /\[(?:system\.)?diagnostics\.process\]::getprocessesbyname\s*\([^)]*\bqianji(?:-harness)?/i.test(
          rawSegment,
        )
      ) {
        upstreamTargetsQianji = true;
      }
    }
  }

  return undefined;
}

export function isSelfKillCommand(command: string, protectedPids?: ReadonlySet<number>): boolean {
  return inspectSelfKillCommand(command, protectedPids) !== undefined;
}
