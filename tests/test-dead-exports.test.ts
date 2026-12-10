/**
 * Dead export guardrail (ADR 0026), the declaration-level companion of
 * test-reachability.
 *
 * An exported function, class or constant that no production code names is
 * either dead, or worse: a tested copy of a rule that production re-implements
 * elsewhere. Delete it, or make production call it. Types are not checked: the
 * protocol package declares wire shapes for consumers outside this repository. The exceptions are listed here with their reason, and
 * the list may only shrink: an entry that gains a caller or disappears fails.
 *
 * The check is by name, so it errs on the side of "used".
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const REPO_ROOT = resolve(__dirname, "..");
const SOURCE_DIRS = ["src", "packages", "plugins"];
const SKIPPED_DIRS = new Set(["node_modules", "dist", "plugin-types", "target", "gen", "resources", "test"]);

const TEST_KIT = "test kit: its callers are tests by design";
const TEST_SEAM = "test seam: resets or observes module state between tests";
const TEST_FACTORY = "test seam: builds an isolated instance of a module singleton";
const PUBLIC_API = "public API of a package or SDK that external plugins can call";
const TEST_ENTRY = "composes live pieces into the entry point tests drive";
const UNWIRED = "unwired feature awaiting a product decision (PD-14)";
const LEGACY_ALIAS = "legacy plugin alias awaiting a compatibility decision (PD-01)";

/** `file#name` -> why it may stay without a production reference. */
const ALLOWED: Record<string, string> = {
  "packages/testkit/src/index.ts#textReply": TEST_KIT,
  "packages/testkit/src/index.ts#toolReply": TEST_KIT,
  "packages/testkit/src/index.ts#errorReply": TEST_KIT,
  "packages/testkit/src/index.ts#useScriptedProvider": TEST_KIT,
  "packages/testkit/src/index.ts#goldenLog": TEST_KIT,

  "packages/prompt-context/src/cache.ts#getCacheStats": TEST_SEAM,
  "packages/prompt-context/src/cache.ts#clearPromptContextCaches": TEST_SEAM,
  "src/builtin-plugins/bot-mode/computer-studio/computerStudioStore.ts#resetComputerStudioStores": TEST_SEAM,
  "src/builtin-plugins/bot-mode/live2d/live2dDirectorStore.ts#resetLive2DDirectorStore": TEST_SEAM,
  "src/builtin-plugins/bot-mode/live2d/live2dLoader.ts#getRegisteredZipPackage": TEST_SEAM,
  "src/builtin-plugins/swarm/swarmStore.ts#resetSwarmStores": TEST_SEAM,
  "src/kernel/runtime/slotOverrides.ts#clearPluginTiers": TEST_SEAM,
  "src/lib/clientPluginBootstrap.ts#getBuiltinCorePluginCoordinator": TEST_SEAM,
  "src/lib/clientPluginBootstrap.ts#whenClientPluginServicesReady": TEST_SEAM,
  "src/lib/clientPluginState.ts#getClientRenderErrors": TEST_SEAM,

  "src/kernel/runtime/safeMode.ts#createSafeModeController": TEST_FACTORY,
  "src/kernel/runtime/slotOverrides.ts#createSlotOverridesStore": TEST_FACTORY,

  "packages/commands/src/index.ts#parseSlashCommand": PUBLIC_API,
  "packages/llm/src/assembler.ts#assemble": PUBLIC_API,
  "packages/llm/src/errors.ts#messageFromBody": PUBLIC_API,
  "packages/protocol/src/self-guard.ts#isSelfKillCommand": PUBLIC_API,
  "packages/tool-bash/src/index.ts#bashTool": PUBLIC_API,
  "packages/tool-bash/src/index.ts#powershellTool": PUBLIC_API,
  "src/kernel/slots/boundaries.tsx#useResource": PUBLIC_API,
  "src/kernel/store/index.ts#disposeScopeStores": PUBLIC_API,

  "packages/host/src/agent-plugins.ts#featureEntries": TEST_ENTRY,
  "packages/host/src/agent-plugins.ts#agentPlugins": TEST_ENTRY,
  "packages/host/src/secrets.ts#fileSecretResolver": TEST_ENTRY,
  "src/builtin-plugins/core-workbench/CoreTopbarControls.tsx#CoreTopbarControls": TEST_ENTRY,
  "src/kernel/services/shortcutService.ts#isReservedShortcutChord": TEST_ENTRY,
  "src/lib/clientPluginBootstrap.ts#registerBuiltinCorePlugins": TEST_ENTRY,
  "src/lib/harnessReplay.ts#replayToUi": TEST_ENTRY,
  "src/lib/taskPlan.ts#findLatestTurnPlanMessageId": TEST_ENTRY,
  "src/lib/taskPlan.ts#deriveTurnPlans": TEST_ENTRY,

  "packages/protocol/src/app-settings.ts#APP_SETTINGS_FIELD_NAMES": TEST_SEAM,
  "packages/protocol/src/bot-methods.ts#BOT_TASK_CARD_NAMESPACE": PUBLIC_API,
  "src/kernel/slots/boundaries.tsx#SessionProvider": PUBLIC_API,
  "src/lib/clientPluginBootstrap.ts#pidClientSdk": LEGACY_ALIAS,

  "packages/host/src/bot/computer/execution-gateway.ts#createExecutionGateway": UNWIRED,
  "src/lib/workspaceEditors.ts#rememberProjectEditor": UNWIRED,
};

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) sourceFiles(path, out);
    } else if (/\.(tsx?|mjs|js)$/.test(entry.name) && !/\.d\.ts$|\.test\.tsx?$/.test(entry.name)) {
      out.push(path);
    }
  }
  return out;
}

const CORDIS_MODULE_EXPORTS = new Set(["apply", "name", "inject", "Config", "reusable"]);

function isDeclarationName(node: ts.Identifier): boolean {
  const parent = node.parent;
  return (
    (ts.isFunctionDeclaration(parent) || ts.isClassDeclaration(parent) || ts.isVariableDeclaration(parent)) &&
    parent.name === node
  );
}

/** Names of the functions, classes and constants a top-level statement exports. */
function exportedValueNames(statement: ts.Statement): string[] {
  if (!ts.canHaveModifiers(statement)) return [];
  const modifiers = ts.getModifiers(statement)?.map((modifier) => modifier.kind) ?? [];
  if (!modifiers.includes(ts.SyntaxKind.ExportKeyword) || modifiers.includes(ts.SyntaxKind.DefaultKeyword)) return [];
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap((d) => (ts.isIdentifier(d.name) ? [d.name.text] : []));
  }
  if (ts.isFunctionDeclaration(statement)) return statement.name && statement.body ? [statement.name.text] : [];
  if (ts.isClassDeclaration(statement)) return statement.name ? [statement.name.text] : [];
  return [];
}

function findDeadExports(): string[] {
  const used = new Set<string>();
  const exported: { key: string; name: string }[] = [];

  for (const file of SOURCE_DIRS.flatMap((dir) => sourceFiles(join(REPO_ROOT, dir)))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, "/");
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);

    const visit = (node: ts.Node): void => {
      // Import and re-export lists only move a name around. A rename
      // (`X as Y`) hides the later uses of X, so that one does count.
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const renames = (child: ts.Node): void => {
          if ((ts.isImportSpecifier(child) || ts.isExportSpecifier(child)) && child.propertyName) {
            used.add(child.propertyName.text);
          }
          ts.forEachChild(child, renames);
        };
        renames(node);
        return;
      }
      if (ts.isIdentifier(node) && !isDeclarationName(node)) used.add(node.text);
      // Names reached through strings, e.g. dynamic member access.
      if (ts.isStringLiteralLike(node)) used.add(node.text);
      ts.forEachChild(node, visit);
    };
    visit(source);

    for (const statement of source.statements) {
      for (const name of exportedValueNames(statement)) {
        // Cordis calls a plugin module's `apply`, and reads its `name` / `inject`, itself.
        if (!CORDIS_MODULE_EXPORTS.has(name)) exported.push({ key: `${rel}#${name}`, name });
      }
    }
  }

  return exported.filter((entry) => !used.has(entry.name)).map((entry) => entry.key).sort();
}

describe("Dead export guardrail", () => {
  const dead = findDeadExports();

  it("has no exported value without a production reference, beyond the listed ones", () => {
    expect(dead.filter((key) => !(key in ALLOWED))).toEqual([]);
  });

  it("keeps the exception list free of entries that no longer apply", () => {
    expect(Object.keys(ALLOWED).filter((key) => !dead.includes(key))).toEqual([]);
  });
});
