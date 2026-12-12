import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { ESLint } from "eslint";
import ts from "typescript";
import { afterAll, beforeAll, describe, it } from "vitest";
import {
  scaffoldPluginFiles,
  THEME_TOKENS_CATALOG,
  verifyPluginDirectory,
  type PluginTemplateKind,
} from "../packages/host/src/plugin-dev-tools";
import { generatePluginTypes } from "../scripts/generate-plugin-types.mjs";
import { FEATURE_SLOT_CATALOG } from "../packages/host/src/plugin-dev-catalog";
import * as UiPrimitives from "../src/components/ui";

const REPO_ROOT = resolve(__dirname, "..");
const LEGACY_STYLES_WATERMARK = 4338;

function countPhysicalLines(relPath: string): number {
  const raw = readFileSync(join(REPO_ROOT, relPath), "utf8").replace(/\r\n/g, "\n").replace(/\n$/, "");
  return raw.split("\n").length;
}

let previousProgram: ts.Program | undefined;

function runProgrammaticTypecheck(projectDir: string): string[] {
  const configPath = join(projectDir, "tsconfig.json");
  const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
  if (configFile.error) {
    return [ts.flattenDiagnosticMessageText(configFile.error.messageText, "\n")];
  }
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, projectDir);
  const program = ts.createProgram({
    rootNames: parsed.fileNames,
    options: { ...parsed.options, noEmit: true },
    oldProgram: previousProgram,
  });
  previousProgram = program;
  const diagnostics = ts.getPreEmitDiagnostics(program);
  return diagnostics.map((diag) => {
    const msg = ts.flattenDiagnosticMessageText(diag.messageText, "\n");
    if (!diag.file || diag.start === undefined) return msg;
    const pos = diag.file.getLineAndCharacterOfPosition(diag.start);
    return `${diag.file.fileName}:${pos.line + 1}:${pos.character + 1} - ${msg}`;
  });
}

function writeExternalPluginTsconfig(targetDir: string, pluginTypesDir: string, include: string[]): void {
  const typesRel = relative(targetDir, pluginTypesDir).replace(/\\/g, "/");
  const tsconfig = {
    extends: `${typesRel}/tsconfig.plugin.json`,
    compilerOptions: {
      baseUrl: ".",
      paths: {
        "react/jsx-runtime": [`${typesRel}/react/jsx-runtime.d.ts`],
        "react/jsx-dev-runtime": [`${typesRel}/react/jsx-dev-runtime.d.ts`],
        "*": [`${typesRel}/*/index.d.ts`, `${typesRel}/*`],
      },
    },
    include,
  };
  writeFileSync(join(targetDir, "tsconfig.json"), `${JSON.stringify(tsconfig, null, 2)}\n`, "utf8");
}

describe("Phase 5: Architectural guardrails, watermarks, ESLint gates & template compilation", () => {
  let sharedTypesRoot = "";
  let sharedPluginTypesDir = "";

  beforeAll(() => {
    sharedTypesRoot = mkdtempSync(join(tmpdir(), "qj-guardrail-shared-types-"));
    sharedPluginTypesDir = join(sharedTypesRoot, "plugin-types");
    generatePluginTypes({ repoRoot: REPO_ROOT, targetDir: sharedPluginTypesDir });
  });

  afterAll(() => {
    if (sharedTypesRoot) {
      rmSync(sharedTypesRoot, { recursive: true, force: true });
    }
  });

  it("locks legacy src/styles.css line watermark and @layer cascade ordering", () => {
    const legacyLines = countPhysicalLines("src/styles.css");
    assert.ok(
      legacyLines <= LEGACY_STYLES_WATERMARK,
      `src/styles.css grew to ${legacyLines} lines (watermark: ${LEGACY_STYLES_WATERMARK}). Place new UI styles in @layer components or plugin @scope styles.`,
    );

    const indexCss = readFileSync(join(REPO_ROOT, "src/styles/index.css"), "utf8");
    assert.match(
      indexCss,
      /@layer\s+theme,\s*base,\s*plugin-ui,\s*legacy,\s*skin,\s*components,\s*plugin-skin,\s*utilities\s*;/,
      "src/styles/index.css must declare the authoritative @layer order with plugin-ui before legacy/skin/components and plugin-skin between components and utilities",
    );
  });

  it("enforces microkernel <= 150 line budget on src/App.tsx and <= 350 budget across the other 6 entry files", () => {
    const appLines = countPhysicalLines("src/App.tsx");
    assert.ok(
      appLines <= 150,
      `src/App.tsx is ${appLines} physical lines (ADR 0023 microkernel boot stub budget <= 150).`,
    );
    const entryBudgets = [
      "src/components/PluginsSettingsPanel.tsx",
      "src/components/ModelsPage.tsx",
      "src/components/IntelligentUiCard.tsx",
      "src/builtin-plugins/core-sidebar/CoreSidebarPlugin.tsx",
      "src/components/Message.tsx",
      "src/components/Composer.tsx",
    ];
    for (const relPath of entryBudgets) {
      const lines = countPhysicalLines(relPath);
      assert.ok(
        lines <= 350,
        `${relPath} is ${lines} physical lines (budget <= 350). Extract subcomponents or hooks into its feature folder.`,
      );
    }
  });

  it("enforces ESLint guardrail forbidding raw contribution .render() outside ErrorBoundary.tsx", async () => {
    const eslint = new ESLint({ cwd: REPO_ROOT });
    const badCode = [
      'import type { ReactNode } from "react";',
      "export function UnsafeHost({ item }: { item: { render: (ctx: object) => ReactNode } }) {",
      "  return <div>{item.render({})}</div>;",
      "}",
      "",
    ].join("\n");

    const [badResult] = await eslint.lintText(badCode, {
      filePath: join(REPO_ROOT, "src/components/UnsafeSlotCaller.tsx"),
    });
    assert.ok(badResult, "expected lint result for virtual component");
    assert.ok(
      badResult.messages.some(
        (m) => m.ruleId === "no-restricted-syntax" && m.message.includes("<SlotHost>"),
      ),
      `expected no-restricted-syntax error for raw item.render(), got: ${JSON.stringify(badResult.messages)}`,
    );

    const [badPluginResult] = await eslint.lintText(badCode, {
      filePath: join(REPO_ROOT, "src/builtin-plugins/core-shell/UnsafeSlotCaller.tsx"),
    });
    assert.ok(badPluginResult, "expected lint result for virtual builtin plugin component");
    assert.ok(
      badPluginResult.messages.some(
        (m) => m.ruleId === "no-restricted-syntax" && m.message.includes("<SlotHost>"),
      ),
      `expected no-restricted-syntax error for raw item.render() in builtin-plugins, got: ${JSON.stringify(badPluginResult.messages)}`,
    );

    const [allowedBoundaryResult] = await eslint.lintFiles([
      join(REPO_ROOT, "src/components/common/ErrorBoundary.tsx"),
    ]);
    assert.ok(allowedBoundaryResult);
    assert.deepEqual(allowedBoundaryResult.messages, []);
  }, 90_000);

  it("verifies --qj-* semantic token parity across qianji_inspect and tokens.css plus all 8 UI primitives", () => {
    const tokensCss = readFileSync(join(REPO_ROOT, "src/styles/tokens.css"), "utf8");
    const lightSplitIndex = tokensCss.indexOf(':root[data-theme="light"]');
    assert.ok(lightSplitIndex > 0, 'tokens.css must contain :root and :root[data-theme="light"] blocks');

    const rootDarkSection = tokensCss.slice(0, lightSplitIndex);
    const rootLightSection = tokensCss.slice(lightSplitIndex);

    const colorTokenGroups = [
      ...THEME_TOKENS_CATALOG.tokens.backgrounds,
      ...THEME_TOKENS_CATALOG.tokens.text,
      ...THEME_TOKENS_CATALOG.tokens.borders,
      ...THEME_TOKENS_CATALOG.tokens.brandAndStatus,
    ];
    for (const token of colorTokenGroups) {
      assert.ok(rootDarkSection.includes(`${token}:`), `missing ${token} in :root dark block of tokens.css`);
      assert.ok(
        rootLightSection.includes(`${token}:`),
        `missing ${token} in :root[data-theme="light"] block of tokens.css`,
      );
    }
    for (const token of THEME_TOKENS_CATALOG.tokens.typographyAndRadius) {
      assert.ok(rootDarkSection.includes(`${token}:`), `missing ${token} in :root block of tokens.css`);
    }

    const requiredPrimitives = [
      "Button",
      "Dialog",
      "Tabs",
      "Select",
      "Switch",
      "Input",
      "Badge",
      "Tooltip",
    ] as const;
    for (const primitive of requiredPrimitives) {
      assert.ok(
        primitive in UiPrimitives && UiPrimitives[primitive] !== undefined,
        `src/components/ui/index.ts must export ${primitive}`,
      );
    }
  });

  it("compiles all 3 skill templates and all 5 scaffold templates with zero-dependency tsc --noEmit and ClientBundleRegistry", async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "qj-guardrail-templates-"));
    try {
      const pluginTypesDir = sharedPluginTypesDir;

      const staticTemplateSpecs: Array<{ kind: PluginTemplateKind; include: string[] }> = [
        { kind: "tool-only", include: ["index.ts"] },
        { kind: "ui-slot-widget", include: ["client.tsx"] },
        { kind: "fullstack-panel", include: ["index.ts", "client.tsx"] },
      ];

      for (const spec of staticTemplateSpecs) {
        // 1. Verify static template in skills/qianji-plugin-development/templates/<kind>
        const staticCopyDir = join(tempRoot, `skill-template-${spec.kind}`);
        cpSync(
          join(REPO_ROOT, "skills/qianji-plugin-development/templates", spec.kind),
          staticCopyDir,
          { recursive: true },
        );
        writeExternalPluginTsconfig(staticCopyDir, pluginTypesDir, spec.include);
        const staticDiagnostics = runProgrammaticTypecheck(staticCopyDir);
        assert.deepEqual(
          staticDiagnostics,
          [],
          `skill template "${spec.kind}" failed tsc --noEmit:\n${staticDiagnostics.join("\n")}`,
        );
        const staticVerify = await verifyPluginDirectory(staticCopyDir);
        assert.equal(
          staticVerify.ok,
          true,
          `skill template "${spec.kind}" failed verifyPluginDirectory: ${staticVerify.errors.join("; ")}`,
        );
      }

      const scaffoldKinds: PluginTemplateKind[] = [
        "tool-only",
        "ui-slot-widget",
        "fullstack-panel",
        "connector",
        "core-override",
        "global-skin",
      ];
      for (const kind of scaffoldKinds) {
        // 2. Verify dynamic scaffoldPluginFiles output for all 5 template kinds
        const scaffoldDir = join(tempRoot, `scaffold-${kind}`);
        scaffoldPluginFiles({
          pluginId: `ci-check-${kind}`,
          displayName: `CI Check ${kind}`,
          template: kind,
          targetDir: scaffoldDir,
          pluginTypesDir,
        });
        const scaffoldDiagnostics = runProgrammaticTypecheck(scaffoldDir);
        assert.deepEqual(
          scaffoldDiagnostics,
          [],
          `scaffoldPluginFiles("${kind}") failed tsc --noEmit:\n${scaffoldDiagnostics.join("\n")}`,
        );
        const scaffoldVerify = await verifyPluginDirectory(scaffoldDir);
        assert.equal(
          scaffoldVerify.ok,
          true,
          `scaffoldPluginFiles("${kind}") failed verifyPluginDirectory: ${scaffoldVerify.errors.join("; ")}`,
        );
      }
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }, 90_000);

  it("ensures session Markdown export is deduplicated in CoreShellMenubar, CoreShellTopbar, and useMicrokernelBootstrap", () => {
    const menubarSource = readFileSync(join(REPO_ROOT, "src/builtin-plugins/core-shell/CoreShellMenubar.tsx"), "utf8");
    const topbarSource = readFileSync(join(REPO_ROOT, "src/builtin-plugins/core-shell/CoreShellTopbar.tsx"), "utf8");
    const bootstrapSource = readFileSync(join(REPO_ROOT, "src/kernel/runtime/useMicrokernelBootstrap.ts"), "utf8");
    const appSource = readFileSync(join(REPO_ROOT, "src/App.tsx"), "utf8");

    const menubarCalls = menubarSource.match(/requestExportMarkdown\s*\(/g) ?? [];
    const topbarCalls = topbarSource.match(/requestExportMarkdown\s*\(/g) ?? [];
    const bootstrapHandlers = bootstrapSource.match(/onExportMarkdownRequest\s*\(/g) ?? [];
    assert.equal(
      menubarCalls.length,
      1,
      `CoreShellMenubar.tsx must invoke requestExportMarkdown() in exactly one menu item (found ${menubarCalls.length})`,
    );
    assert.equal(
      topbarCalls.length,
      1,
      `CoreShellTopbar.tsx must invoke requestExportMarkdown() in exactly one menu item (found ${topbarCalls.length})`,
    );
    assert.equal(
      bootstrapHandlers.length,
      1,
      `useMicrokernelBootstrap.ts must register exactly one onExportMarkdownRequest() handler (found ${bootstrapHandlers.length})`,
    );
    assert.ok(
      !menubarSource.includes("exportSessionMarkdown")
        && !topbarSource.includes("exportSessionMarkdown")
        && !bootstrapSource.includes("exportSessionMarkdown")
        && !appSource.includes("exportSessionMarkdown"),
      "duplicate exportSessionMarkdown handler must stay removed",
    );
  });

  it("verifies skill reference docs only register into real slots and type-checks reference snippets against plugin-types", async () => {
    const { CORE_SLOT_CATALOG } = await import("@qianji/protocol");
    const { CORE_SLOT_SPECS } = await import("../src/kernel/slots/coreSlotMap");

    // Lock 1:1 parity between protocol CORE_SLOT_CATALOG (used by qianji_inspect) and frontend CORE_SLOT_SPECS
    const specKeys = Object.keys(CORE_SLOT_SPECS).sort();
    const catalogIds = CORE_SLOT_CATALOG.map((slot) => slot.id).sort();
    assert.deepEqual(
      catalogIds,
      specKeys,
      "CORE_SLOT_CATALOG in @qianji/protocol must stay 1:1 aligned with CORE_SLOT_SPECS in src/kernel/slots/coreSlotMap.ts",
    );
    for (const slot of CORE_SLOT_CATALOG) {
      const spec = CORE_SLOT_SPECS[slot.id as keyof typeof CORE_SLOT_SPECS];
      assert.equal(slot.kind, spec.kind, `CORE_SLOT_CATALOG "${slot.id}" kind drift (${slot.kind} !== ${spec.kind})`);
      assert.equal(slot.scope, spec.scope, `CORE_SLOT_CATALOG "${slot.id}" scope drift (${slot.scope} !== ${spec.scope})`);
    }
    const knownSlots = [...specKeys, ...FEATURE_SLOT_CATALOG.map(slot => slot.id)];
    const offlineTypes = readFileSync(join(REPO_ROOT, "scripts/plugin-types-client-kernel.mjs"), "utf8");
    const frontendTypes = readFileSync(join(REPO_ROOT, "src/kernel/slots/index.ts"), "utf8");
    for (const { id } of FEATURE_SLOT_CATALOG) {
      assert.ok(offlineTypes.includes(`"${id}": SlotSpec<`), `Missing offline slot types for ${id}`);
      assert.ok(frontendTypes.includes(`"${id}": {`), `Missing frontend slot types for ${id}`);
    }

    const refFiles = [
      "skills/qianji-plugin-development/SKILL.md",
      "skills/qianji-plugin-development/references/ui-placement-guide.md",
      "skills/qianji-plugin-development/references/manifest-and-host.md",
      "skills/qianji-plugin-development/references/client-slots-and-sdk.md",
      "skills/qianji-plugin-development/references/appearance-and-pets.md",
    ];
    for (const relPath of refFiles) {
      const content = readFileSync(join(REPO_ROOT, relPath), "utf8");
      for (const match of content.matchAll(/slots\.register\(\s*"([A-Za-z0-9_.]+)"/g)) {
        const slotKey = match[1] ?? "";
        assert.ok(knownSlots.includes(slotKey), `${relPath} registers into the unknown slot "${slotKey}"`);
      }
    }

    // Typecheck fenced ts/tsx code blocks in reference docs against generated plugin-types
    const tempRoot = mkdtempSync(join(tmpdir(), "qj-guardrail-doc-snippets-"));
    try {
      const pluginTypesDir = sharedPluginTypesDir;
      const snippetsDir = join(tempRoot, "snippets");
      cpSync(join(REPO_ROOT, "skills/qianji-plugin-development/templates/fullstack-panel"), snippetsDir, {
        recursive: true,
      });

      const includeFiles: string[] = [];
      let blockIdx = 0;
      for (const relPath of [
        "skills/qianji-plugin-development/references/manifest-and-host.md",
        "skills/qianji-plugin-development/references/appearance-and-pets.md",
        "skills/qianji-plugin-development/references/client-slots-and-sdk.md",
      ]) {
        const md = readFileSync(join(REPO_ROOT, relPath), "utf8");
        for (const match of md.matchAll(/```(ts|tsx)\r?\n([\s\S]*?)```/g)) {
          const ext = match[1] === "tsx" ? "tsx" : "ts";
          const code = match[2] ?? "";
          blockIdx += 1;
          const fileName = `doc_snippet_${blockIdx}.${ext}`;
          writeFileSync(join(snippetsDir, fileName), code, "utf8");
          includeFiles.push(fileName);
        }
      }
      assert.ok(includeFiles.length >= 3, "expected at least 3 ts/tsx snippets across reference docs");
      writeExternalPluginTsconfig(snippetsDir, pluginTypesDir, includeFiles);
      const diagnostics = runProgrammaticTypecheck(snippetsDir);
      assert.deepEqual(
        diagnostics,
        [],
        `Reference doc ts/tsx snippets failed tsc --noEmit against plugin-types:\n${diagnostics.join("\n")}`,
      );
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }, 90_000);

  it("compiles a host IM bridge plugin using sessions, agents, ui.attach, credentials, and events against offline plugin-types", async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "qj-guardrail-im-plugin-"));
    try {
      const pluginTypesDir = sharedPluginTypesDir;
      const pluginDir = join(tempRoot, "im-bridge");
      mkdirSync(pluginDir, { recursive: true });

      writeFileSync(
        join(pluginDir, "package.json"),
        `${JSON.stringify(
          {
            name: "qianji-plugin-im-bridge-check",
            version: "0.1.0",
            description: "Typecheck fixture for IM bridge Host plugin APIs",
            qianji: {
              id: "im-bridge-check",
              name: "IM Bridge Check",
              host: "./index.ts",
              inject: ["sessions", "agents", "llm", "credentials", "permissions", "ui"],
            },
          },
          null,
          2,
        )}\n`,
        "utf8",
      );

      writeFileSync(
        join(pluginDir, "index.ts"),
        `import type { Context } from "@deepseek-ai/cordis";

export const name = "im-bridge-check";
export const inject = ["sessions", "agents", "llm", "credentials", "permissions", "ui"];

export async function apply(ctx: Context): Promise<void> {
  const providers = ctx.llm.listProviders();
  for (const provider of providers) {
    const models = await ctx.llm.listModels(provider.id);
    void models[0]?.thinkingLevels;
  }

  const session = ctx.sessions.create({
    cwd: ".",
    model: { provider: "deepseek", model: "deepseek-chat" },
    effort: "medium",
  });
  session.setModel({ provider: "deepseek", model: "deepseek-reasoner" });
  session.setEffort("high");
  ctx.permissions.set(session, { permission: "ask", agentMode: "agent" });

  const userEvent = ctx.agents.prompt(session, [{ type: "text", text: "hello" }]);
  if (ctx.agents.status(session.id).running) {
    ctx.agents.steer(session, [{ type: "text", text: "steer" }]);
    ctx.agents.followUp(session, [{ type: "text", text: "followUp" }]);
  }
  void userEvent.seq;
  void ctx.agents.compact(session);

  ctx.on("session/delta", (_s, _seq, delta) => {
    void delta.type;
  });
  ctx.on("session/event", (_s, event) => {
    void event.type;
  });
  ctx.on("agent/settled", async (_s, outcome) => {
    void outcome;
  });
  ctx.on("tools/pre-execute", (call) => {
    if (call.name === "bash") return { allow: true };
    return undefined;
  });

  ctx.ui.attach({
    request: (pending) => {
      if (pending.request.kind === "select") {
        ctx.ui.respond(pending.requestId, pending.request.options[0]);
      }
    },
    cancel: () => {},
    notify: () => {},
  });

  await ctx.credentials.set("im/bot-token", "secret");
  await ctx.credentials.get("im/bot-token");
  await ctx.credentials.delete("im/bot-token");
}
`,
        "utf8",
      );

      writeExternalPluginTsconfig(pluginDir, pluginTypesDir, ["index.ts"]);
      const diagnostics = runProgrammaticTypecheck(pluginDir);
      assert.deepEqual(
        diagnostics,
        [],
        `IM bridge plugin failed tsc --noEmit against plugin-types:\n${diagnostics.join("\n")}`,
      );
      const verified = await verifyPluginDirectory(pluginDir);
      assert.equal(
        verified.ok,
        true,
        `IM bridge plugin failed verifyPluginDirectory: ${verified.errors.join("; ")}`,
      );
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }, 90_000);
});
