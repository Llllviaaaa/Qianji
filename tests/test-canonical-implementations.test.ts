/**
 * Canonical-implementation guardrails (ADR 0026).
 *
 * 1. CANONICAL_HOMES pins shared helpers to their single home module. Any other
 *    function (declaration, or arrow/function expression bound to a variable)
 *    with the same name under src/, plugins/, or packages/<name>/src is a
 *    parallel implementation: import the canonical one instead.
 * 2. The clone ratchet finds function bodies of at least CLONE_MIN_LINES lines
 *    that are textually identical (whitespace-insensitive) across different
 *    files. KNOWN_CLONES lists the groups that predate the ratchet; it may only
 *    shrink. A new group fails with its locations; a listed group that no
 *    longer exists fails until its entry is removed. ALLOWED_CLONES holds the
 *    few intentional twins across plane boundaries, each with its reason.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const REPO_ROOT = resolve(__dirname, "..");
const CLONE_MIN_LINES = 5;

/**
 * Helper name -> the only file allowed to define it. `null` bans the name
 * everywhere (a retired local alias of a canonical helper).
 */
const CANONICAL_HOMES: Record<string, string | null> = {
  // Cross-plane pure contract utilities (@qianji/protocol).
  isRecord: "packages/protocol/src/utils.ts",
  isObjectRecord: null,
  errorMessage: "packages/protocol/src/utils.ts",
  normalizeWidgetId: "packages/protocol/src/utils.ts",
  // Host contract primitives (@qianji/kernel).
  bindCallerEffect: "packages/kernel/src/index.ts",
  writeFileAtomic: "packages/kernel/src/atomic-fs.ts",
  writeJsonAtomic: "packages/kernel/src/atomic-fs.ts",
  // JSON-RPC method parameter validation (@qianji/rpc).
  asObject: "packages/rpc/src/params.ts",
  reqString: "packages/rpc/src/params.ts",
  optString: "packages/rpc/src/params.ts",
  optBool: "packages/rpc/src/params.ts",
  optNumber: "packages/rpc/src/params.ts",
  optCwd: "packages/rpc/src/params.ts",
  reqExistingCwd: "packages/rpc/src/params.ts",
  optScope: "packages/rpc/src/params.ts",
  reqSession: "packages/rpc/src/params.ts",
  rethrowRpcError: "packages/rpc/src/params.ts",
  recordOf: null,
  optionalCwd: null,
  requiredExistingCwd: null,
  // Permissions service contract (@qianji/agent).
  sessionEffectiveMode: "packages/agent/src/permissions.ts",
  getEffectiveMode: null,
  // Session-log derivations (@qianji/session).
  finalAssistantText: "packages/session/src/derive.ts",
  finalText: null,
  finalTextAfter: null,
  // Delegated child-session write confinement (@qianji/subagents).
  confineSessionWritesToWorkspace: "packages/subagents/src/workspace-guard.ts",
  extractWriteTargets: "packages/subagents/src/workspace-guard.ts",
  trackConfinedSubagentWorkspace: null,
  // Host process environment (legacy PID_* fallbacks live only here, PD-03).
  computerHelperPathFromEnv: "packages/host/src/host-env.ts",
  harnessTokenFromEnv: "packages/host/src/host-env.ts",
  // Loopback web server port: `WebServer.boundPort()`.
  boundPort: null,
  boundWebServerPort: null,
  // Bot account connectors: one Gmail normalizer, one calendar day digest.
  normalizeGmailMessage: "packages/bot/src/connectors/gmail-message.ts",
  decodeBase64UrlUtf8: "packages/bot/src/connectors/gmail-message.ts",
  extractMimePlainText: "packages/bot/src/connectors/gmail-message.ts",
  summarizeCalendarDay: "packages/bot/src/connectors/calendar-connector.ts",
  formatClock: "packages/protocol/src/display-formats.ts",
  formatClockHm: null,
  // One formatter per label.
  formatByteSize: "packages/protocol/src/display-formats.ts",
  formatFeedRelativeTime: "packages/protocol/src/display-formats.ts",
  formatRelativeFeedTime: null,
  formatStepDuration: "src/builtin-plugins/bot-mode/botUiAtoms.ts",
  formatTraceDuration: null,
  formatDurationSec: null,
  formatDurationChinese: null,
  formatBytes: null,
  formatBytesMb: "plugins/observability/format.ts",
  formatMb: null,
  fmtHm: null,
  appendAttachedFiles: "packages/protocol/src/user-message.ts",
  splitAttachedFiles: "packages/protocol/src/user-message.ts",
  splitMessageHeaders: "packages/protocol/src/user-message.ts",
  parseSlashCommandText: "packages/protocol/src/user-message.ts",
  parseConfirmDiffMessage: "packages/protocol/src/message-formats.ts",
  extractInlineThinking: "packages/protocol/src/message-formats.ts",
  foldThinking: "packages/protocol/src/message-formats.ts",
  parseCodeCommentDirectives: "packages/protocol/src/message-formats.ts",
  stripCodeReviewDirectives: "packages/protocol/src/message-formats.ts",
  parseConfirmDiffSegments: null,
  timingSafeTokenEqual: "packages/kernel/src/token.ts",
  sameToken: null,
  // In-plugin shared helpers.
  renderBotFileKindIcon: "src/builtin-plugins/bot-mode/botFileDisplay.tsx",
  formatBotFileBytes: "src/builtin-plugins/bot-mode/botFileDisplay.tsx",
  resolveSlotRegistry: "src/builtin-plugins/core-settings/resolveSlotRegistry.ts",
  cloudApiBase: "packages/bot/src/connectors/api-base.ts",
  normalizeBase: null,
  resolveGitHubApiBase: null,
  // Renderer tool-call readers (src/lib/toolArgs.ts).
  normalizedToolName: "packages/protocol/src/tool-calls.ts",
  readPlanChange: "packages/protocol/src/task-plan.ts",
  latestTaskPlan: "packages/protocol/src/task-plan.ts",
  currentPlanStepIndex: "packages/protocol/src/task-plan.ts",
  toolNameTail: null,
  isCollapsibleNarrowViewport: "src/builtin-plugins/core-shell/narrowViewport.ts",
  grepWithNode: null,
  currentBranch: "packages/protocol/src/session-branch.ts",
  nextScheduledRun: null,
  spawnGit: "packages/kernel/src/git-process.ts",
  listAncestorDirs: "packages/prompt-context/src/context-files.ts",
  formatUptime: "plugins/observability/format.ts",
  downloadBlob: "src/builtin-plugins/bot-mode/downloadBlob.ts",
  triggerBrowserDownload: null,
  followPointer: "src/builtin-plugins/bot-mode/followPointer.ts",
  sanitizePluginCss: "packages/protocol/src/plugin-css.ts",
  sanitizeCssForFallbackScope: null,
  sanitizePluginCssBody: null,
  formatDraftCommentsPrompt: "packages/protocol/src/message-formats.ts",
  formatDraftDiffCommentsPrompt: null,
  buildInitialQuestionAnswers: "packages/protocol/src/question-envelope.ts",
  toggleMultiOptionAnswer: "packages/protocol/src/question-envelope.ts",
  parseEffortList: "packages/llm/src/effort-list.ts",
  formatCostValue: null,
  formatAttachmentBytes: null,
  leavesDirectory: "packages/kernel/src/path-containment.ts",
  zip: "packages/kernel/src/zip.ts",
  crc32: "packages/kernel/src/zip.ts",
  buildZipArchive: null,
  computeCrc32: null,
  parseFeedAttachment: "packages/bot/src/feed-payload.ts",
  extractAttachment: null,
  extractMetricsCard: null,
  extractSourceLinks: null,
  bindEffect: null,
  readUserDirective: "packages/protocol/src/user-message.ts",
  knownSkillNames: "packages/protocol/src/user-message.ts",
  buildKnownSkillSet: null,
  computeContextUsageMetrics: "packages/protocol/src/context-usage.ts",
  reviewCommentsOfMessage: "packages/protocol/src/message-formats.ts",
  reviewCommentsOfMessages: "packages/protocol/src/message-formats.ts",
  matchesNamePattern: "packages/protocol/src/contribution-matching.ts",
  answerForOption: "packages/protocol/src/question-envelope.ts",
  answerForCustomText: "packages/protocol/src/question-envelope.ts",
  findFileViewer: "packages/protocol/src/contribution-matching.ts",
  matchFileViewer: null,
  matchLegacyViewer: null,
  matchLegacyToolRenderer: null,
  deriveAiReviewComments: null,
  deriveCodeReviewComments: null,
  parseCodeReviewComments: null,
  aggregateDiffStats: "packages/protocol/src/unified-diff.ts",
  inferDevServerPort: "packages/protocol/src/preview-url.ts",
  readQuestionEnvelope: "packages/protocol/src/question-envelope.ts",
  serializeQuestionResponse: "packages/protocol/src/question-envelope.ts",
  isQuestionAnswered: "packages/protocol/src/question-envelope.ts",
  parseBatchAskEnvelope: null,
  serializeBatchAskResponse: null,
  isBatchAskQuestionAnswered: null,
  mergeAssistantTurn: "packages/protocol/src/assistant-turn.ts",
  workStepsFromMessages: null,
  buildWorkSteps: null,
  findFinalContentIndex: null,
  localPathKey: "packages/protocol/src/local-path.ts",
  sameLocalPath: "packages/protocol/src/local-path.ts",
  sameWorkspacePath: null,
  normalizePathKey: null,
  foldPathForMatch: "packages/protocol/src/path-match.ts",
  escapeHtml: "packages/protocol/src/escape.ts",
  escapeRegExp: "packages/protocol/src/escape.ts",
  escapeHtmlAttr: null,
  clipToLine: "src/lib/toolSkillMeta.ts",
  clipMetaText: null,
  normalizeSlash: null,
  normalizeSlashPath: null,
  readJsonRecord: "packages/host/src/control.ts",
  isTauriEnvironment: null,
  isTauriRuntime: null,
  isDesktopShell: "src/builtin-plugins/bot-mode/botUiAtoms.ts",
  normalizeReviewPath: "packages/protocol/src/message-formats.ts",
  matchesReviewPath: "packages/protocol/src/message-formats.ts",
  matchesDiffCommentPath: null,
  normalizePreviewUrl: "packages/protocol/src/preview-url.ts",
  sanitizePreviewUrl: "packages/protocol/src/preview-url.ts",
  parseLeadingSlashCommand: null,
  parseSubmittedSlashCommand: null,
  parseUnifiedDiff: "packages/protocol/src/unified-diff.ts",
  decodeGitPath: "packages/protocol/src/unified-diff.ts",
  stripGitPrefix: null,
  parseDiffRows: null,
  toolFilePath: "packages/protocol/src/tool-calls.ts",
  fileEditKind: "packages/protocol/src/tool-calls.ts",
  toolPathFromArgs: null,
  extractToolFilePath: null,
  outputActivity: null,
  renderDiagramSvg: "src/builtin-plugins/diagram-viewer/diagramEngine.ts",
  sanitizePlantUmlSvg: "src/builtin-plugins/diagram-viewer/diagramEngine.ts",
  resolveChatEnterAction: "src/builtin-plugins/core-composer/composerKeys.ts",
  insertNewlineAtSelection: "src/builtin-plugins/core-composer/composerKeys.ts",
  PlanProgressRing: "src/builtin-plugins/core-conversation/PlanProgressRing.tsx",
  sortEntries: "src/builtin-plugins/core-workbench/fileTreeEntries.tsx",
  renderFileGlyph: "src/builtin-plugins/core-workbench/fileTreeEntries.tsx",
  CanvasEmptyState: "src/builtin-plugins/intelligent-ui/canvasChrome.tsx",
  buildSandboxedWidgetHtml: "src/builtin-plugins/intelligent-ui/widgetSandbox.ts",
  saveWidgetExport: "src/builtin-plugins/intelligent-ui/widgetSandbox.ts",
  handleDialogShortcut: "src/builtin-plugins/core-conversation/conversationHelpers.ts",
  stripThinkBlocks: "packages/protocol/src/message-formats.ts",
  isFileWriteTool: "packages/protocol/src/tool-calls.ts",
  isWriteToolName: null,
  normalizeModelId: "packages/protocol/src/model-id.ts",
  readPermissionEnvelope: "packages/protocol/src/permission-envelope.ts",
  permissionAnswer: "packages/protocol/src/permission-envelope.ts",
  parseCoreFallbackPermission: null,
  parseFallbackPermissionEnvelope: null,
  parsePermissionEnvelopeHeadline: null,
  deriveLivePlan: null,
  derivePlanSteps: null,
  deriveIntelligentUis: "packages/protocol/src/intelligent-ui.ts",
  parseDeclarativeSpec: "packages/protocol/src/intelligent-ui-spec.ts",
  buildInitialWidgetState: "packages/protocol/src/intelligent-ui-spec.ts",
  normalizeToolName: null,
  deriveSessionWidgets: null,
  firstStringArg: "src/lib/toolArgs.ts",
  stringArg: null,
  argString: null,
  pickString: null,
  recordValue: null,
  // Renderer service plumbing (src/kernel/services/shared.ts).
  trackContextEffect: "src/kernel/services/shared.ts",
  combineDisposers: "src/kernel/services/shared.ts",
  publishSnapshot: "src/kernel/services/shared.ts",
  // Composer textarea sizing.
  useTextareaAutoGrow: "src/components/composer/useTextareaAutoGrow.ts",
};

/** Clone groups that predate the ratchet (keyed by `name @ file` members). Burn these down; never add to it. */
/**
 * Intentional clone groups: their members live in planes or bundled plugins that
 * must not share a module, so the duplication is the price of the boundary.
 */
const ALLOWED_CLONES: Readonly<Record<string, string>> = {
  "once @ packages/kernel/src/index.ts == once @ src/kernel/services/shared.ts":
    "Idempotent disposer in bindCallerEffect (Host) and trackContextEffect (renderer); src/ imports only @qianji/protocol from packages/ (ADR 0005).",
  "add @ src/kernel/services/shared.ts == onChange @ packages/bot/src/plugin-connectors.ts == subscribe @ plugins/session-usage/store.ts == subscribe @ plugins/smart-rewind/store.ts":
    "Set-based subscribe idiom in the renderer ServiceEmitter, the Host connector registry, and two bundled plugin stores that cannot import each other (ADR 0005, ADR 0017).",
  "failAll @ packages/mcp/src/client.ts == rejectPending @ packages/browser/src/cdp-client.ts":
    "Five-line pending-request teardown in two unrelated transports (CDP, MCP stdio); sharing it would add a package dependency for no shared rule.",
};

const KNOWN_CLONES: readonly string[] = [
  "HomeWorkspaceTrustBanner @ src/builtin-plugins/core-home/CoreHomePlugin.tsx == HubWorkspaceTrustBanner @ src/builtin-plugins/core-hubs/CoreHubsPlugin.tsx",
  "detectPaneDropZone @ src/builtin-plugins/core-workbench/tilingHelpers.ts == detectPaneDropZone @ src/lib/workbenchTiling.ts",
  "isTypingInExternalEditable @ plugins/permission/approval-card.tsx == isTypingInExternalEditable @ plugins/question/approval-helpers.ts",
  "walk @ src/builtin-plugins/core-workbench/tilingHelpers.ts == walk @ src/lib/workbenchTiling.ts",
];

/**
 * Function names that a plugin and the host each declare, with different bodies.
 * Each is either one job done twice, waiting on the decision it names
 * (docs/architecture/PENDING_DECISIONS.md), or two jobs that share a name.
 * `apply`, the plugin entry point, is not listed.
 */
const PARALLEL_NAMES: Readonly<Record<string, string>> = {
  computeTileLayout: "PD-13: pane tiling, in the built-in workbench and the host store.",
  insertPaneIntoTree: "PD-13: pane tiling.",
  pruneTreeToAllowed: "PD-13: pane tiling.",
  hasPaneInTree: "PD-13: pane tiling.",
  buildComposerPlaceholder: "PD-13: only the host composer mentions `@` file references.",
  formatRunDuration: "PD-13: the host returns styled parts with hours, the built-in a string in minutes and seconds.",
  formatMessageClock: "PD-13: the host adds the date for earlier days, the built-in shows the time only.",
  describeSafeModeReason: "PD-13: same cases, worded differently in the banner and the settings panel.",
  formatDuration: "Different jobs: a scheduled run, a live usage timer, English text in a tool guard error.",
  formatRunTime: "Different formats: the task page shows seconds, the bot editor shortens today to HH:MM.",
  isValidPluginId: "Different jobs: guessing a plugin name from a log line, validating a manifest id.",
  sessionKeyOf: "Different keys: a session file path, a session id with a default.",
};

interface FunctionSite {
  readonly file: string;
  /** Class methods are members of their class, not free-standing helpers. */
  readonly isMethod: boolean;
  /** A function declaration at module level. */
  readonly isTopLevel: boolean;
  readonly name: string;
  readonly line: number;
  readonly bodyLines: number;
  readonly body: string;
}

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "node_modules" || entry.name === "plugin-types" ? [] : sourceFiles(path);
    }
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [path] : [];
  });
}

const ROOTS = [
  join(REPO_ROOT, "src"),
  join(REPO_ROOT, "plugins"),
  ...readdirSync(join(REPO_ROOT, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(REPO_ROOT, "packages", entry.name, "src")),
];

function functionName(node: ts.Node, source: ts.SourceFile): string {
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name !== undefined) {
    return node.name.getText(source);
  }
  const parent = node.parent;
  if (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) {
    return parent.name.getText(source);
  }
  return "<anonymous>";
}

function collectSites(): FunctionSite[] {
  const sites: FunctionSite[] = [];
  for (const absolute of ROOTS.flatMap(sourceFiles)) {
    const file = relative(REPO_ROOT, absolute).split(sep).join("/");
    const text = readFileSync(absolute, "utf8");
    const source = ts.createSourceFile(
      absolute,
      text,
      ts.ScriptTarget.Latest,
      true,
      absolute.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const visit = (node: ts.Node): void => {
      if (
        ts.isFunctionDeclaration(node)
        || ts.isMethodDeclaration(node)
        || ts.isArrowFunction(node)
        || ts.isFunctionExpression(node)
      ) {
        const body = node.body;
        if (body !== undefined && ts.isBlock(body)) {
          const start = source.getLineAndCharacterOfPosition(body.getStart(source)).line;
          const end = source.getLineAndCharacterOfPosition(body.getEnd()).line;
          sites.push({
            file,
            isMethod: ts.isMethodDeclaration(node),
            isTopLevel: ts.isFunctionDeclaration(node) && ts.isSourceFile(node.parent),
            name: functionName(node, source),
            line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
            bodyLines: end - start + 1,
            body: body.getText(source).replace(/\s+/g, " "),
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return sites;
}

const SITES = collectSites();

function cloneGroups(): Map<string, FunctionSite[]> {
  const byBody = new Map<string, FunctionSite[]>();
  for (const site of SITES) {
    if (site.bodyLines < CLONE_MIN_LINES) continue;
    const group = byBody.get(site.body);
    if (group === undefined) byBody.set(site.body, [site]);
    else group.push(site);
  }
  const groups = new Map<string, FunctionSite[]>();
  for (const group of byBody.values()) {
    if (new Set(group.map((site) => site.file)).size < 2) continue;
    const key = [...new Set(group.map((site) => `${site.name} @ ${site.file}`))].sort().join(" == ");
    groups.set(key, group);
  }
  return groups;
}

/** Lower-case, non-hook functions declared on both the plugin and the host side with differing bodies. */
function parallelNames(): Map<string, FunctionSite[]> {
  const byName = new Map<string, FunctionSite[]>();
  for (const site of SITES) {
    if (!site.isTopLevel || !/^[a-z]/.test(site.name) || /^use[A-Z]/.test(site.name) || site.name === "apply") continue;
    byName.set(site.name, [...(byName.get(site.name) ?? []), site]);
  }
  const isPlugin = (file: string) => file.startsWith("plugins/") || file.startsWith("src/builtin-plugins/");
  return new Map(
    [...byName].filter(
      ([, sites]) =>
        new Set(sites.map((site) => isPlugin(site.file))).size === 2 && new Set(sites.map((site) => site.body)).size > 1,
    ),
  );
}

describe("canonical implementations", () => {
  it("explains every name a plugin and the host implement differently", () => {
    const unexplained = [...parallelNames()]
      .filter(([name]) => !Object.hasOwn(PARALLEL_NAMES, name))
      .map(([name, sites]) => `${name} at ${sites.map((site) => `${site.file}:${site.line}`).join(", ")}`);
    expect(unexplained).toEqual([]);
  });

  it("keeps PARALLEL_NAMES current: entries whose duplication is gone must be removed", () => {
    const current = parallelNames();
    expect(Object.keys(PARALLEL_NAMES).filter((name) => !current.has(name))).toEqual([]);
  });

  it("defines each canonical helper only in its home module", () => {
    const violations: string[] = [];
    for (const site of SITES) {
      if (site.isMethod || !Object.hasOwn(CANONICAL_HOMES, site.name)) continue;
      const home = CANONICAL_HOMES[site.name];
      if (home === site.file) continue;
      violations.push(
        home === null
          ? `${site.file}:${site.line} defines retired helper ${site.name}; use its canonical replacement`
          : `${site.file}:${site.line} redefines ${site.name}; import it from ${home}`,
      );
    }
    expect(violations).toEqual([]);
  });

  it("keeps every canonical home in place", () => {
    const missing = Object.entries(CANONICAL_HOMES)
      .filter(([name, home]) => home !== null && !SITES.some((site) => site.name === name && site.file === home))
      .map(([name, home]) => `${name} is no longer defined in ${home}; update CANONICAL_HOMES`);
    expect(missing).toEqual([]);
  });

  it(`adds no new identical function bodies (>= ${CLONE_MIN_LINES} lines) across files`, () => {
    const known = new Set([...KNOWN_CLONES, ...Object.keys(ALLOWED_CLONES)]);
    const fresh = [...cloneGroups()]
      .filter(([key]) => !known.has(key))
      .map(([key, group]) => `${key}\n    at ${group.map((site) => `${site.file}:${site.line}`).join(", ")}`);
    expect(fresh).toEqual([]);
  });

  it("burns KNOWN_CLONES down: entries whose duplication is gone must be removed", () => {
    const current = cloneGroups();
    expect(KNOWN_CLONES.filter((key) => !current.has(key))).toEqual([]);
  });

  it("keeps ALLOWED_CLONES current: entries whose duplication is gone must be removed", () => {
    const current = cloneGroups();
    expect(Object.keys(ALLOWED_CLONES).filter((key) => !current.has(key))).toEqual([]);
  });

  it("gives a host view no second implementation inside a built-in plugin", () => {
    // ADR 0027: the `host.*` view is the only one. If it crashes, the slot kernel shows a card with Retry.
    const withFallback = sourceFiles(join(REPO_ROOT, "src", "builtin-plugins")).flatMap((absolute) => {
      const source = ts.createSourceFile(absolute, readFileSync(absolute, "utf8"), ts.ScriptTarget.Latest, true);
      const found: string[] = [];
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && node.expression.getText(source).endsWith("renderFactory")) {
          const [name, , options] = node.arguments;
          if (name !== undefined && ts.isStringLiteral(name) && name.text.startsWith("host.")
            && options?.getText(source).includes("fallback")) {
            found.push(`${relative(REPO_ROOT, absolute).split(sep).join("/")} ${name.text}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      return found;
    });
    // The one entry is a single "loading" line, not a second providers page.
    expect(withFallback).toEqual(["src/builtin-plugins/bot-mode/BotModelsSettingsPane.tsx host.settings.providers"]);
  });

  it("reads a caught value's message through `errorMessage`", () => {
    // A cast yields `undefined` when what was thrown is not an `Error`.
    const casts = ROOTS.flatMap(sourceFiles)
      .filter((path) => /\(\w+ as Error\)\.message/.test(readFileSync(path, "utf8")))
      .map((path) => relative(REPO_ROOT, path).split(sep).join("/"));
    expect(casts).toEqual([]);
  });

  it("detects the desktop shell only through the named helpers", () => {
    // The host UI shares one; each built-in plugin that needs it has its own, since plugins may not import host modules.
    const allowed = [
      "src/builtin-plugins/bot-mode/botUiAtoms.ts",
      "src/builtin-plugins/core-shell/CoreShellMenubar.tsx",
      "src/dev/tauriStub.ts",
      "src/lib/tauriRuntime.ts",
    ];
    const using = sourceFiles(join(REPO_ROOT, "src"))
      .filter((path) => readFileSync(path, "utf8").includes("__TAURI_INTERNALS__"))
      .map((path) => relative(REPO_ROOT, path).split(sep).join("/"))
      .sort();
    expect(using).toEqual(allowed);
  });
});
