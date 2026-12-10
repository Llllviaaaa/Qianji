/**
 * Plugin stylesheets are wrapped in `@layer`/`@scope` blocks. Balancing braces,
 * strings and comments stops a stylesheet from closing that wrapper early and
 * styling the host. The renderer and the plugin bundler both go through here.
 */

function isCssIdentChar(ch: string | undefined): boolean {
  if (ch === undefined || ch === "") return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 45 ||
    code === 95 ||
    code >= 128
  );
}

/** With `rewriteRootToScope`, a bare `:root` selector becomes `:scope`. */
export function sanitizePluginCss(css: string, rewriteRootToScope = false): string {
  let out = "";
  let depth = 0;
  let i = 0;
  while (i < css.length) {
    const ch = css[i];
    const next = css[i + 1];
    if (ch === "/" && next === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end === -1) {
        out += `${css.slice(i)}*/`;
        break;
      }
      out += css.slice(i, end + 2);
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += quote;
      i += 1;
      let closed = false;
      while (i < css.length) {
        const c = css[i];
        out += c;
        i += 1;
        if (c === "\\" && i < css.length) {
          out += css[i];
          i += 1;
          continue;
        }
        if (c === quote) {
          closed = true;
          break;
        }
      }
      if (!closed) out += quote;
      continue;
    }
    if (ch === "{") {
      depth += 1;
      out += "{";
      i += 1;
      continue;
    }
    if (ch === "}") {
      if (depth > 0) {
        depth -= 1;
        out += "}";
      }
      i += 1;
      continue;
    }
    if (
      rewriteRootToScope &&
      ch === ":" &&
      css.slice(i, i + 5).toLowerCase() === ":root" &&
      !isCssIdentChar(i > 0 ? css[i - 1] : undefined) &&
      !isCssIdentChar(css[i + 5])
    ) {
      const afterRoot = css[i + 5];
      if (afterRoot !== "[" && afterRoot !== "." && afterRoot !== ":") {
        out += ":scope";
        i += 5;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  if (depth > 0) {
    out += "}".repeat(depth);
  }
  return out;
}
