/** Compatibility names ADR 0027 removed. Shipped code and plugin docs must not read or offer them again. */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = resolve(__dirname, "..");
const ROOTS = ["src", "src-tauri/src", "packages", "plugins", "scripts", "skills"];
const SKIPPED_DIRS = new Set(["node_modules", "test", "dist", "target", "plugin-types"]);

const RETIRED: readonly { readonly what: string; readonly pattern: RegExp }[] = [
  { what: "`@pid/*` module aliases", pattern: /["'`]@pid\// },
  { what: "the `pid` manifest key", pattern: /\bpkg\.pid\b/ },
  {
    what: "the `ctx.contributions` plugin API",
    pattern: /\bctx\.contributions\b|inject[^\n]*["']contributions["']|\b(?:ClientContributionService|CLIENT_SLOT_CATALOG|LegacyContributionHost|SlotEntryHost)\b/,
  },
  { what: "the `PID_*` environment fallbacks", pattern: /\bPID_(?:HARNESS_TOKEN|COMPUTER_HELPER)\b/ },
  // `~/.pid` is still migrated once; nothing reads a `.pid` directory inside a workspace.
  { what: "the workspace `.pid/` directory", pattern: /(?:cwd|workspace|ancestor|dir|Cwd|Workspace)\w*(?:, |\.join\()"\.pid"|(?:<cwd>|<workspace>)\/\.pid\b/ },
];

function textFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIPPED_DIRS.has(entry.name) ? [] : textFiles(path);
    return /\.(?:tsx?|mjs|js|rs|md|json)$/.test(entry.name) ? [path] : [];
  });
}

describe("retired compatibility names", () => {
  const files = ROOTS.flatMap((root) => textFiles(join(REPO_ROOT, root))).map((path) => ({
    file: relative(REPO_ROOT, path).split(sep).join("/"),
    text: readFileSync(path, "utf8"),
  }));

  it.each(RETIRED)("does not bring back $what", ({ pattern }) => {
    expect(files.filter(({ text }) => pattern.test(text)).map(({ file }) => file)).toEqual([]);
  });
});
