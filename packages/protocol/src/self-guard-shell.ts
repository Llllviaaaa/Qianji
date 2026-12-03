/**
 * Shell / PowerShell / CMD lexical parser, pipeline splitter, command-substitution
 * extractor, and nested wrapper-script unwrapper for `self-guard.ts`.
 */

const COMMAND_PREFIX_WRAPPERS = new Set([
  "sudo",
  "nohup",
  "command",
  "builtin",
  "time",
  "nice",
]);

export interface ParsedPipeline {
  segments: string[];
}

function decodeBase64Bytes(encoded: string): Uint8Array | undefined {
  const clean = encoded.trim().replace(/[\r\n\s]/g, "");
  if (clean.length === 0 || clean.length % 4 === 1 || /[^A-Za-z0-9+/=]/.test(clean)) {
    return undefined;
  }
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const output: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (ch === "=") break;
    const val = alphabet.indexOf(ch);
    if (val < 0) return undefined;
    buffer = (buffer << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(output);
}

export function decodeUtf16LeBase64(encoded: string): string | undefined {
  const bytes = decodeBase64Bytes(encoded);
  if (bytes === undefined || bytes.length < 2 || bytes.length % 2 !== 0) return undefined;
  let result = "";
  for (let i = 0; i < bytes.length; i += 2) {
    result += String.fromCharCode(bytes[i] | (bytes[i + 1] << 8));
  }
  return result;
}

export function stripOuterQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function normalizeVerb(raw: string): string {
  const unquoted = stripOuterQuotes(raw).trim();
  const slashIndex = Math.max(unquoted.lastIndexOf("/"), unquoted.lastIndexOf("\\"));
  const base = slashIndex >= 0 ? unquoted.slice(slashIndex + 1) : unquoted;
  return base.replace(/\.(?:exe|cmd|bat|com|ps1)$/i, "").toLowerCase();
}

export function unwrapTokenPunctuation(value: string): string {
  let cur = value.trim();
  for (let i = 0; i < 3; i += 1) {
    const next = stripOuterQuotes(cur.replace(/^[(){}[\];]+|[(){}[\];]+$/g, "").trim());
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

/**
 * Splits a shell script into top-level pipelines (`;`, `&&`, `||`, `&`, `\n`)
 * and pipeline segments (`|`) while respecting quotes and `(...)` nesting.
 */
export function splitPipelines(input: string): ParsedPipeline[] {
  const pipelines: ParsedPipeline[] = [];
  let currentSegments: string[] = [];
  let buf = "";
  let quote: "'" | '"' | null = null;
  let parenDepth = 0;

  const flushSegment = () => {
    const trimmed = buf.trim();
    if (trimmed.length > 0) currentSegments.push(trimmed);
    buf = "";
  };

  const flushPipeline = () => {
    flushSegment();
    if (currentSegments.length > 0) {
      pipelines.push({ segments: currentSegments });
      currentSegments = [];
    }
  };

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];

    if (quote !== null) {
      buf += ch;
      if (ch === "\\" && quote === '"' && (next === '"' || next === "\\" || next === "$" || next === "`")) {
        buf += next;
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      buf += ch;
      continue;
    }

    if (ch === "(") {
      parenDepth += 1;
      buf += ch;
      continue;
    }
    if (ch === ")" && parenDepth > 0) {
      parenDepth -= 1;
      buf += ch;
      continue;
    }

    if (parenDepth === 0) {
      if (ch === "\n" || ch === "\r" || ch === ";") {
        flushPipeline();
        continue;
      }
      if (ch === "&" && next === "&") {
        flushPipeline();
        i += 1;
        continue;
      }
      if (ch === "|" && next === "|") {
        flushPipeline();
        i += 1;
        continue;
      }
      if (ch === "|") {
        flushSegment();
        continue;
      }
      if (ch === "&") {
        // PowerShell call operator `& "cmd"` sits at the very start of a segment; background `&` sits after a command.
        if (buf.trim().length > 0 && next !== ">") {
          flushPipeline();
          continue;
        }
      }
    }

    buf += ch;
  }

  flushPipeline();
  return pipelines;
}

export function tokenizeSegment(segment: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let parenDepth = 0;

  const push = () => {
    if (current.length > 0) {
      tokens.push(current);
      current = "";
    }
  };

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    const next = segment[i + 1];
    if (quote !== null) {
      if (ch === "\\" && quote === '"' && (next === '"' || next === "\\")) {
        current += next;
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
        continue;
      }
      current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
      current += ch;
      continue;
    }
    if (ch === ")" && parenDepth > 0) {
      parenDepth -= 1;
      current += ch;
      continue;
    }
    if (parenDepth === 0 && /\s/.test(ch)) {
      push();
      continue;
    }
    current += ch;
  }
  push();
  return tokens;
}

export function extractCommandSubstitutions(input: string): string[] {
  const results: string[] = [];
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (ch === "\\" && (next === "$" || next === "`" || next === '"' || next === "'")) {
      i += 1;
      continue;
    }
    if (ch === '"' && quote === '"') {
      quote = null;
      continue;
    }
    if (ch === "'" && quote === null) {
      quote = "'";
      continue;
    }
    if (ch === '"' && quote === null) {
      quote = '"';
      continue;
    }
    if (ch === "$" && next === "(") {
      let depth = 1;
      let j = i + 2;
      let innerQuote: "'" | '"' | null = null;
      while (j < input.length && depth > 0) {
        const c = input[j];
        if (innerQuote !== null) {
          if (c === innerQuote) innerQuote = null;
        } else if (c === "'" || c === '"') {
          innerQuote = c;
        } else if (c === "(") {
          depth += 1;
        } else if (c === ")") {
          depth -= 1;
          if (depth === 0) break;
        }
        j += 1;
      }
      if (depth === 0) {
        results.push(input.slice(i + 2, j));
        i = j;
      }
      continue;
    }
    if (ch === "`") {
      let j = i + 1;
      while (j < input.length && input[j] !== "`") {
        if (input[j] === "\\") j += 1;
        j += 1;
      }
      if (j < input.length) {
        results.push(input.slice(i + 1, j));
        i = j;
      }
    }
  }
  return results;
}

export function stripLeadingWrappers(tokens: readonly string[]): string[] {
  let idx = 0;
  while (idx < tokens.length) {
    const token = tokens[idx];
    if (token === "&" || token === ".") {
      idx += 1;
      continue;
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
      idx += 1;
      continue;
    }
    const lower = normalizeVerb(token);
    if (lower === "env") {
      idx += 1;
      while (idx < tokens.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx]) || tokens[idx].startsWith("-"))) {
        idx += 1;
      }
      continue;
    }
    if (COMMAND_PREFIX_WRAPPERS.has(lower)) {
      idx += 1;
      if (lower === "nice" && idx < tokens.length && tokens[idx] === "-n") {
        idx += 2;
      }
      continue;
    }
    break;
  }
  return tokens.slice(idx);
}

export function extractShellWrapperScript(verb: string, args: readonly string[]): string | undefined {
  if (verb === "cmd") {
    for (let i = 0; i < args.length; i += 1) {
      if (/^(?:\/+|-)[ck]$/i.test(args[i])) {
        return args.slice(i + 1).join(" ");
      }
    }
    return undefined;
  }

  if (verb === "powershell" || verb === "pwsh") {
    let i = 0;
    while (i < args.length) {
      const arg = args[i];
      if (/^-(?:e|ec|enc|encodedcommand)$/i.test(arg)) {
        const encoded = args[i + 1];
        return encoded === undefined ? undefined : decodeUtf16LeBase64(encoded);
      }
      if (/^-(?:c|command)$/i.test(arg)) {
        return args.slice(i + 1).join(" ");
      }
      if (/^-(?:f|file)$/i.test(arg)) {
        return undefined;
      }
      if (/^-(?:w|windowstyle|ep|ex|executionpolicy|inputformat|outputformat)$/i.test(arg)) {
        i += 2;
        continue;
      }
      if (arg.startsWith("-")) {
        i += 1;
        continue;
      }
      return args.slice(i).join(" ");
    }
    return undefined;
  }

  if (verb === "bash" || verb === "sh" || verb === "zsh" || verb === "dash" || verb === "ash" || verb === "ksh") {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (arg === "-c" || /^-[a-zA-Z]*c$/.test(arg)) {
        return args[i + 1];
      }
    }
    return undefined;
  }

  if (verb === "eval") {
    return args.join(" ");
  }

  return undefined;
}

export function extractXargsTarget(args: readonly string[]): string[] {
  let i = 0;
  while (i < args.length) {
    const arg = args[i];
    if (arg === "--") {
      i += 1;
      break;
    }
    if (/^-(?:n|L|I|i|P|s|d|E|e|a)$/.test(arg)) {
      i += 2;
      continue;
    }
    if (arg.startsWith("-")) {
      i += 1;
      continue;
    }
    break;
  }
  return args.slice(i);
}
