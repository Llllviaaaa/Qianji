# Architecture Entropy Reduction Progress Ledger (Final Closure)

> **Mission Branch**: `master` (bootstrapped strictly from `origin/main` at `71f6e8d4eabb7808ae22afdba838c06ec3dc95db`)
> **Pre-Closure Code HEAD**: `efe4a9705881165d3b3eac49c6306976b970f1a9` (`344 files changed`, `+23,924 / -32,777`, **net `-8,853 LOC`** across PRs `#208`–`#216`)
> **Governance Spec**: [ADR 0025](../adr/0025-architecture-entropy-governance.md) · [ADR 0026](../adr/0026-canonical-implementation-ledger.md) · [ARCHITECTURE_MAP.md](ARCHITECTURE_MAP.md) · [TASK_POOL.md](TASK_POOL.md) · [PENDING_DECISIONS.md](PENDING_DECISIONS.md)

---

## 1. Quantitative Entropy Reduction Scoreboard (Baseline vs Post-Governance)

| Metric | Wave 0 Baseline (`71f6e8d`) | Post-Governance (`efe4a97`) | Delta / Outcome | Mechanical Guardrail |
|---|---:|---:|---|---|
| Unreachable `src/` TS/TSX files (from `main.tsx` + `tauriStub.ts`) | 46 files (~8,991 LOC) | **0 files** (439/439 reachable) | **-46 files (-100%)** | [`tests/test-reachability.test.ts`](../../tests/test-reachability.test.ts) |
| Legacy monolith-coupled test suites | 10 suites | **0 suites** | **-10 suites (-100%)** | Migrated to live microkernel plugins (PR `#210`) |
| `OVERSIZED_CEILINGS` in `src/` & `packages/*/src/` (>500L) | 13 files (max 1,180L) | **0 files (`{}`)** (max 500L / 491L) | **-13 files (-100%)** | [`tests/test-file-size-ratchet.test.ts`](../../tests/test-file-size-ratchet.test.ts) |
| Oversized `plugins/` TS/TSX files (>500L) | 9 files (max 1,434L) | **0 files** (51 files, max 475L) | **-9 files (-100%)** | [`tests/test-plugin-file-size.test.ts`](../../tests/test-plugin-file-size.test.ts) |
| Oversized `src-tauri/src/` Rust files (>600L) | 8 files (max 1,627L) | **0 files** (41 files, max 578L) | **-8 files (-100%)** | [`tests/test-rust-hygiene.test.ts`](../../tests/test-rust-hygiene.test.ts) |
| Rust `use crate::*;` glob-prelude files | 9 / 23 files | **0 / 41 files** | **-9 files (-100%)** | [`tests/test-rust-hygiene.test.ts`](../../tests/test-rust-hygiene.test.ts) |
| Legacy CSS `src/styles.css` & watermark | 8,433L (watermark 8,451) | **5,649L (watermark 5,649)** | **-2,784L (-33.0%)** | [`tests/test-architecture-guardrails.test.ts`](../../tests/test-architecture-guardrails.test.ts) |
| Duplicate `isRecord` / `isObjectRecord` / `isObject` (`src/` + `packages/`) | 17 repo-wide | **1 canonical** (`packages/protocol/src/utils.ts`) | **Single source** across `src/` + `packages/*` (3 standalone external-bundle helpers in `plugins/`) | PR `#211` + PR `#216` |
| Duplicate `bindCallerEffect` definitions | 3 copies | **1 canonical** (`packages/kernel/src/index.ts`) | **-2 duplicates** | PR `#211` |
| Duplicate `normalizeWidgetId` definitions | 3 copies | **1 canonical** (`packages/protocol/src/utils.ts`) | **-2 duplicates** | PR `#211` + PR `#216` |
| Ad-hoc sync atomic file write helpers (`packages/*`) | 13+ copies | **1 canonical** (`packages/kernel/src/atomic-fs.ts`) | **Race-safe PID+seq + `.tmp` cleanup** | PR `#211` |
| Duplicate Host RPC param / error helpers (`packages/host`) | 17+ copies (12+ files) | **1 canonical** (`packages/host/src/rpc-params.ts`) | **12/12 Host RPC modules unified** | PR `#211` |
| Duplicate Bot OAuth `base64Url` / `escapeHtml` / PKCE / loopback | 4× each | **1 canonical** (`packages/host/src/bot/connectors/oauth-shared.ts`) | **All OAuth connectors unified** | PR `#211` |
| Duplicate `errorText` helpers | 3 copies | **0** (plane-canonical `errorMessage` + `describeError`) | **-3 duplicates** | PR `#211` + PR `#215` |
| Duplicate `LegacyContributionHost` components | 5 copies (incl. `core-sidebar`/`core-composer`) | **1 canonical** (`@qianji/client-slots`) | **-4 duplicates** | PR `#215` |
| Renderer `window` `new CustomEvent("qianji:*")` calls | 16 channels / 34 sites | **0 calls** (typed Cordis services; 1 Rust tray listener retained) | **-100% intra-frontend events** | PR `#215` + `test-wave4-frontend-bridges` |
| Split store directories (`src/store/` vs `src/stores/`) | 2 directories | **1 unified `src/store/`** (`src/stores/` removed) | **Unified** | PR `#216` |
| TanStack Query keys (`src/lib/queries.ts`) | 24 (12 dead/unused) | **11 live keys** | **-13 dead keys** | PR `#210` |
| ESLint `@typescript-eslint/no-explicit-any` & `no-console` | `"warn"` | **`"error"`** (0 errors / 0 warnings) | **Hard CI gate** | [`eslint.config.js`](../../eslint.config.js) |
| ESLint raw `.render()` coverage of `src/builtin-plugins/**` | Excluded | **Enforced** | **Hard CI gate** | [`eslint.config.js`](../../eslint.config.js) |
| CI `push.branches` includes `master` | `[main]` only | **`[main, master]`** | **Active** | [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) |

---

## 2. Plane-Level LOC & File Count Delta (`71f6e8d` -> `efe4a97`)

| Plane / Surface | Baseline (`71f6e8d`) | Post-Governance (`efe4a97`) | Net Change |
|---|---:|---:|---:|
| Desktop Shell (`src-tauri/src/*.rs`) | 23 files / 11,133L | 41 files / 11,535L | +18 modular files / +402L |
| Harness Host (`packages/*/src/*.ts`) | 242 files / 66,252L | 256 files / 66,362L | +14 modular files / +110L |
| Renderer (`src/` all `.ts`/`.tsx`) | 476 files / 116,546L | 444 files / 108,258L | **-32 files / -8,288L** |
| Bundled Plugins (`plugins/**/*.ts(x)`) | 30 files / 13,318L | 51 files / 13,838L | +21 modular files / +520L |
| CSS (`src/styles.css` + `src/styles/*`) | 31 files / 38,580L | 31 files / 35,796L | **-2,784L** |
| Tests (`tests/` + `packages/*/test` + `e2e/`) | 205 files / 59,053L | 209 files / 59,701L | +4 suites / +648L |
| **Total Repo Diff (`71f6e8d..efe4a97`)** | — | — | **344 files, +23,924 / -32,777 (net -8,853 LOC)** |

---

## 3. Complete Wave & PR Delivery Ledger (`master`)

| Wave | Branch | PR -> `master` | Merge Commit | Status | Summary |
|---|---|---|---|---|---|
| **Wave 0** | `origin/master` | — (bootstrap) | `71f6e8d` | Done | Created `origin/master` from `origin/main`; verified green baseline (963/963 tests, 0 lint/typecheck/cargo errors). |
| **Wave 1** | `refactor/wave-1-architecture-governance` | `#208` | `b63b8fb` | Merged | Authored ADR 0025, indexed ADR 0024+0025, created 4 architecture ledgers, extended CI workflows to `[main, master]`. |
| **Wave 6** | `refactor/wave-6-rust-shell-decoupling` | `#209` | `221c336` | Merged | Eliminated `use crate::*;` (9 -> 0), split 8 Rust monoliths (`<= 600L`, 63/63 commands intact), added `test-rust-hygiene.test.ts`. |
| **Wave 2** | `refactor/wave-2-dead-monoliths-and-gates` | `#210` | `2e9dd16` | Merged | Purged 46 dead `src/` monoliths + 1 dead test (`-8,834 LOC`), migrated 9 legacy tests, extracted `devFixtures.ts`, promoted strict ESLint errors, added `test-reachability.test.ts`. |
| **Wave 3** | `refactor/wave-3-host-canonicalization` | `#211` | `3af5104` | Merged | Canonicalized `@qianji/protocol` utils, `@qianji/kernel` `bindCallerEffect` & race-safe `atomic-fs`, `rpc-params.ts`, `oauth-shared.ts`, and dual-harness shared defs. |
| **Wave 7A** | `refactor/wave-7a-plugins-decomposition` | `#212` | `d7dd6af` | Merged | Decomposed all 9 oversized bundled plugins (`51/51` files `<= 475L`) and added `test-plugin-file-size.test.ts`. |
| **Wave 5A** | `refactor/wave-5a-host-deep-modules` | `#213` | `cb76da4` | Merged | Decomposed all 6 oversized `packages/*` modules (`<= 491L`) and retired all 6 `packages/*` entries from `OVERSIZED_CEILINGS`. |
| **Wave 7B-CSS** | `refactor/wave-7b-css-and-toolchain` | `#214` | `7ba0778` | Merged | Pruned 2,784L orphaned CSS (`src/styles.css` `8,433 -> 5,649L`, watermark `5649`, 0 `.pid-*` touched) and cleaned `tsconfig.tools.json`. |
| **Wave 4** | `refactor/wave-4-frontend-unification` | `#215` | `8f87459` | Merged | Unified `LegacyContributionHost` (5 -> 1), replaced intra-frontend `CustomEvent` channels with typed Cordis services (0 `new CustomEvent`), deduplicated helpers/storage keys, decomposed `SideChatPanel.tsx`. |
| **Wave 5B** | `refactor/wave-5b-renderer-deep-modules` | `#216` | `efe4a97` | Merged | Adopted `@qianji/protocol` utils in `src/`, unified `src/stores/*` -> `src/store/`, decomposed final 6 `src/` monoliths (`<= 493L`), locked `OVERSIZED_CEILINGS = {}`. |
| **Wave 7C** | `refactor/wave-7c-final-governance-ledger` | Final PR (pending merge) | — | In Review | Final post-governance audit metrics, ledger closure across `docs/architecture/`, and full end-to-end verification sweep. |

---

## 4. Verification Record

- **Wave 0 Baseline (`71f6e8d`)**: `typecheck` PASS, `lint` PASS (0/0), Vitest PASS (`187/187` files, `963/963` tests), `test:doc-links` PASS (90 MD), `test:public-hygiene` PASS, `test:github-config` PASS (8 YAML), `scan-secrets` PASS, `cargo check` PASS (0 warnings).
- **Per-Wave Verification (`#208`–`#216`)**: Every PR passed independent `@verifier` review (Ousterhout Deletion Test, boundary/import cycle audit, zero Node type leakage in `plugin-types/`, `typecheck`, `lint`, Vitest, `build`, `test:harness-host` for Host/plugin waves, and `cargo fmt`/`clippy`/`test` for Rust) before squash-merging to `master`.
- **Untouched Protected Branches**: `origin/main` and `origin/develop` remained completely untouched at `71f6e8d4eabb7808ae22afdba838c06ec3dc95db` throughout the entire mission.

---

## 5. Round 2 — Canonical Implementation Ledger ([ADR 0026](../adr/0026-canonical-implementation-ledger.md))

Baseline `68aa613` (10 feature commits after Wave 7). Branch `refactor/entropy-round-2`.

| Metric | Baseline (`68aa613`) | Current | Guard |
|---|---|---|---|
| Identical ≥ 5-line function bodies across files (`src/`, `plugins/`, `packages/*/src`) | 55 groups (68 surplus copies) | R2-1: 40 groups · R2-2: 32 · **R2-3: 31 groups** (29 burn-down + 2 justified cross-plane twins) · R2-6: 25 groups (23 + 2) · R2-61: 18 groups · **R2-65: 8 groups** (5 waiting on PD-04/PD-13 + 3 justified) | `KNOWN_CLONES` / `ALLOWED_CLONES` ratchet in `test-canonical-implementations` |
| RPC param validation implementations | 1 Host-only module + 5 package-local copies | **1** (`@qianji/rpc` `params.ts`) | `CANONICAL_HOMES` |
| `sessionId` → `Session` resolvers | 7 | **1** (`reqSession`) | `CANONICAL_HOMES` |
| Child-session workspace write guards | 2 (subagents, swarm) | **1** (`@qianji/subagents` `workspace-guard.ts`) | `CANONICAL_HOMES` |
| MCP method layers (initialize, pagination, calls) | 2 (stdio, HTTP) | **1** (`McpClientBase`) | clone ratchet |
| Gmail message / calendar digest normalizers (REST + MCP) | 2 + 2 | **1 + 1** (ICS uses the same digest since R2-77) | `CANONICAL_HOMES` |
| Legacy `PID_*` env read sites | 3 files | **1** (`host-env.ts`) | `CANONICAL_HOMES` |
| Renderer Cordis effect trackers / listener sets / snapshot publishers | 6 / 5 / 9 hand-rolled | **1 / 1 / 1** (`trackContextEffect`, `ServiceEmitter`, `publishSnapshot`; 3 closure-based handles keep local state) | `CANONICAL_HOMES` |
| Structural casts of typed Cordis services (`ctx.get("x") as {...}`) | 41 | **1** (`tool-fs` sessions, allowlisted with reason) | `test-typed-service-access` |
| Permission/agent mode unions | 3 (protocol, `@qianji/permissions`, `plugins/permission`) | **1** (`@qianji/protocol`) | `tsc` |
| Renderer tool-call name/argument readers | 2 name normalizers + 3 arg readers + 2 record guards | **1 + 1** (`src/lib/toolArgs.ts`) + `isRecord` | `CANONICAL_HOMES` |
| Code delta in `packages/`, `plugins/`, `src/` (incl. package tests), at R2-65 | — | **+6,129 / −10,420** (net −4,291) | — |
| CSS delta, at R2-69 | — | **+56 / −3,755** (`src/styles.css` 5,649 → 4,387 lines) | `test-css-classes-used`, line watermark |

### Round 2 Verification Record

- **R2-1**:
  - `npm run typecheck` PASS, `npm run lint` PASS, `node scripts/generate-plugin-types.mjs` PASS (no Node types in `@qianji/rpc` declarations), `npm run test:doc-links` PASS (97 MD), `npm run test:public-hygiene` PASS.
  - Vitest: 995/1001 passed on the full parallel run. The 6 failures:
    - The `tar` archive install test is environmental and pre-existing (MSYS `tar` on Windows).
    - The two plugin-types `tsc` suites timed out at 60 s under full-core parallelism (the known Windows sensitivity), and the two `tool-bash` background-process timing tests failed under the same load. All four pass in isolation.
    - The MCP auto-reconnect test exposed a pre-existing race: it polled `connected === true` before the crash was observed. It now waits for the disconnect and reconnect `mcp/changed` emissions.

- **After R2-61** (Windows):
  - `typecheck`, `lint`, `build`, `test:doc-links` (99 MD), `test:public-hygiene`, `test:github-config`, `test:harness-host`, `test:stress` PASS.
  - Vitest: 216/216 files, 1067 passed, 1 skipped (the symlink test needs a privilege this machine lacks).
  - Playwright: 29 passed, 1 skipped.
  - `src-tauri/` has no changes since the baseline; `cargo fmt --check`, `clippy -D warnings` and `cargo test` (69) passed on this branch.
  - Not done at that point: running the desktop app.

- **After R2-65** (Windows):
  - `typecheck`, `lint`, `test:doc-links`, `test:public-hygiene`, `test:github-config`, `test:harness-host`, `test:stress` PASS.
  - Vitest: 217/217 files, 1071 passed, 1 skipped. Playwright: 29 passed, 1 skipped. A temporary browser test confirmed Mermaid and PlantUML render and download.
  - Desktop smoke run: a debug build with its data redirected to a temporary directory (a two-line patch, not committed) and a scripted model server, driven through Windows UI Automation. Worked: start-up and sidecar with all plugins loaded, project list, a chat turn with both diagram types rendered under the desktop CSP, file tree and editor, code changes diff, terminal, plugins page, scheduled tasks, settings, bot mode and a bot chat turn. No errors or warnings in the app or Host logs.
  - Not covered by the smoke run: widgets (`render_ui`), approval and question dialogs, drag and drop, real model providers, OAuth connectors, the installer.

- **After R2-67** (Windows):
  - `typecheck`, `lint` PASS. Vitest: 219/219 files, 1080 passed, 1 skipped. Playwright: 31 passed, 1 skipped.
  - Widgets and permission approval are covered by the browser suite, and the question card now is too.
  - Drag and drop was not run on the desktop. The only change to it on this branch replaces an inline desktop check with a function of the same expression.
  - Not verified: real model providers and OAuth connectors (they need real credentials), the installer.

- **After R2-71** (Windows):
  - `typecheck`, `lint`, `build`, `test:public-hygiene`, `test:github-config`, `test:harness-host`, `test:stress` PASS.
  - Vitest: 221/221 files, 1083 passed, 1 skipped. Playwright: 31 passed, 1 skipped.
  - Before deleting styles, the browser suite ran with every class name on every page recorded (1,379 names): none was on the removal list.
  - Computed styles compared before and after R2-69 on 54 screen states, light and dark (39,044 element styles): the only differences came from the random temporary workspace name and a script-driven animation.
  - Desktop: a debug build with its NSIS installer succeeded; the installer script lists the Host, bundled plugins, bundled skills and plugin types. The app (data redirected as before) rendered the Agent and Bot screens, including the Live2D character, with no errors in its logs. The installer itself was not run.

- **After R2-72** (Windows):
  - Playwright: 31 passed, 1 skipped. Vitest: 1082 passed, 1 skipped, and one MCP OAuth test failed because its local server was handed port 10080, which `fetch` refuses; the file passes on its own. Tests that listen on port 0 can hit this on machines whose dynamic port range reaches that low.
  - Desktop: the permission approval card (approved once, the file was written and the model got the result) and the question card (an option picked and submitted, the model got that answer) both work. No errors in the logs.
  - Still not verified: native file drag and drop (it needs the real mouse), real model providers and OAuth connectors (they need real credentials), running the installer.

- **After R2-76** (Windows):
  - `typecheck`, `lint`, `build`, `test:public-hygiene`, `test:github-config`, `test:harness-host`, `test:stress` PASS. `cargo clippy -D warnings` and `cargo test` PASS (66 tests; the three that went with the deleted commands are gone).
  - Vitest: 221/221 files, 1084 passed, 1 skipped. Playwright: 32 passed, 1 skipped.
  - Desktop: a rebuilt debug app (data redirected) connected to its Host and, with the file, code changes and terminal panes open at 1200 px, kept the conversation about 360 px wide. The file tree listed, the terminal started a shell, and a message reached the scripted model, whose question card rendered. No errors in the log.
  - Still not verified: native file drag and drop, real model providers and OAuth connectors, running the installer.

- **After R2-79** (Windows):
  - `typecheck`, `lint`, `build`, `test:public-hygiene`, `test:github-config`, `test:harness-host`, `test:stress` PASS. Rust is unchanged since R2-76.
  - Vitest: 222/222 files, 1087 passed, 1 skipped. Playwright: 32 passed, 1 skipped.

## Round 2 Area Audit (convergence)

| Area | Finding | Outcome |
|---|---|---|
| Error handling | 87 inline copies of `errorMessage` | Migrated, guarded (R2-11). The two abortable `sleep` helpers differ (resolve vs. reject on abort) and stay separate. |
| Data access / caching | Scheduler run history was compacted in place; memory files and the observability export marker were overwritten directly (found later, R2-57) | All atomic; session logs only create or append. `tests/test-persistence-writes.test.ts` requires a reason for every direct write. |
| Retry / backoff | One policy per transport: LLM calls, OAuth refresh, MCP reconnect, renderer WebSocket reconnect | Different rules; no change. |
| Logging / observability | MCP notification dispatch duplicated | Moved to `McpClientBase`. No other ad-hoc `console` use in `packages/*/src` besides MCP stream errors. |
| State management / data flow | Host `localStorage` keys are registered in `src/lib/storageKeys.ts`; plugins own their keys | No change. |
| Config / env | `QIANJI_*_API_BASE` centralized (R2-10). Resource-directory variables are read as fallbacks at two layers | No further change. |
| Rust shell | Same-named functions are `#[cfg]` platform variants; no `unwrap()` outside tests | No change. |
| Build / toolchain | `package-lock.json` workspace entries had drifted | Resynced, guarded (R2-12). CI runs `test:unit`, which includes every new guard. |
| UI / design system, shared renderer helpers | Remaining clones are between two plugins, or between a plugin and kernel code | Kept: PD-13 decided against new SDK exports. They go when PD-04 removes one side. Those shared only with the host UI are merged (R2-64, R2-65). |
| API contracts | RPC method names and Tauri command names are plain strings | Names checked against their registrations (R2-59, R2-60). Typed parameters and results are blocked on PD-12; the 12 uncalled commands are deleted (R2-74, R2-75). |

No task is open. What remains needs the decisions in [PENDING_DECISIONS.md](PENDING_DECISIONS.md).

## Round 2 Second Audit Pass

The first audit table did not cover these areas.

| Area | Finding | Outcome |
|---|---|---|
| Domain models | About 30 types redeclared a protocol type; the Host and renderer Bot file classifiers had drifted (`.env`, `dockerfile`) | One definition in `@qianji/protocol`, guarded (R2-13). |
| Permissions / auth | Permission, agent-mode and frequency lists hand-written in several places; two constant-time token comparisons | Lists in protocol, guarded (R2-14); one `timingSafeTokenEqual` (R2-16). |
| Module boundaries | 7 file-level import cycles | All removed, guarded (R2-15). All 37 packages export only their root and nothing deep-imports. |
| UI design system | 4 `--qj-*` tokens used but never defined; each defined token has exactly one defining file | Fixed, guarded (R2-17). |
| Naming / docs | `@qianji/swarm` had no README | Added. |
| Message formats | Confirm-dialog diff fences, inline `<think>` reasoning, `::code-comment` directives and the user message envelope were each parsed in several places | One reader/writer in `@qianji/protocol` (R2-18, R2-19). |
| UI behavior | Seven identical menu-dismiss effects in `core-shell` and `bot-mode` | One hook per plugin (R2-20). |
| Data contracts | Wire string unions (log level, permission decision and risk, subagent role and status, provider API, connector category, unattended permission, bot action kind) were re-spelled across the Host, renderer and plugins | Named once in `@qianji/protocol`; the protocol types guard now also reads protocol's constant lists, so `Exclude<>`-derived types are covered (R2-21). |
| Data contracts | The `render_ui` tool description named `chart.chartType`/`chart.items`, `tabs.tabs` and stat `unit`; the renderer read other names, so those charts and tabs rendered as nothing | Description corrected, old names still parsed, and `tests/test-intelligent-ui-contract.test.ts` checks every described field against the types. |
| Domain models | The built-in `intelligent-ui` plugin kept its own, reduced widget parser (no state defaults inside tabs, no `running`) | One parser in `@qianji/protocol` (`intelligent-ui-spec.ts`, `intelligent-ui.ts`), with `normalizedToolName` moved beside it (R2-22). |
| Domain models | Three parsers of the agent's task plan disagreed: the workbench inspector showed plans from failed calls, and both built-in views kept showing a cleared plan | One reader in `@qianji/protocol` (`task-plan.ts`) accepting every tool name and field spelling any of the three did, covered by `tests/test-task-plan.test.ts` (R2-23). |
| Permissions / auth | The permission request envelope had three readers and its marker keys were hard-coded in three files | `@qianji/protocol` owns the keys, the reader and the answer format (R2-24). |
| Domain models | Four views decided separately which tool calls edit files and where the path is; the code review panel missed files changed through `apply_patch` | `fileEditKind` and `toolFilePath` in `@qianji/protocol` (R2-25). |
| Data contracts | The code review panel and the host review tab each parsed `git diff` output; the panel showed non-ASCII file names as octal escapes | One parser in `@qianji/protocol`; the panel only adapts its fields. An uncalled third parser is deleted (R2-26). |
| API contracts | The GitHub OAuth status reply was declared in both the host and the bot plugin, and the Google connector ids were re-spelled | `GitHubOAuthConfigStatus` lives in `@qianji/protocol`; the host reuses `GoogleConnectorId` (R2-27). |
| Utilities and security rules | The slash command pattern was written four times, local path comparison five times, and the preview iframe URL filter and review path matching twice each | One implementation of each in `@qianji/protocol`; `parseSlashCommand` stays exported from `@qianji/commands` for plugins and delegates (R2-28). |
| Domain logic | The host transcript and the built-in conversation view each merged a turn's assistant messages into the final answer and its work steps | `mergeAssistantTurn` in `@qianji/protocol`; the host keeps only its memoisation (R2-29). |
| Data contracts | The question request envelope had its own types, parser and reply writer in both the question plugin and the host dialog, and the parsers had drifted | `@qianji/protocol` owns the envelope and the reply (R2-30). |
| Domain rules and security policy | How a user message is classified (goal, skill, command) was written three times, the widget sandbox CSP three times, and context usage, review comment ids, diff totals and dev server port detection twice each | One of each in `@qianji/protocol` (R2-31). |
| Utilities (host) | A structural comparison that ignores names found a second ZIP writer in the observability plugin, a second set of bot feed payload parsers and a copy of the kernel's disposer binding | ZIP writer in `@qianji/kernel`, one `bot/feed-payload.ts`, `bindCallerEffect` reused (R2-32). |
| Security rules | About fifteen places tested by hand whether a relative path leaves its base directory, in several different spellings | `leavesDirectory` in `@qianji/kernel`; `tests/test-path-containment.test.ts` rejects new prefix tests (R2-33). |
| Rules under different names | The plugin CSS sanitizer, the draft review comment prompt, question answer seeding and multi-select, the model effort list parser, two formatters and the assistant process renderer each existed twice under different names or inside two components | One of each: protocol, `@qianji/llm`, a module inside the plugin, or one component (R2-34). |
| Inside one plugin | The GitHub OAuth settings card and connect modal each saved and cleared credentials with their own RPC calls and messages; the two workbench panels each ran their own resize drag | `githubOAuthCredentials.ts` and `usePointerDrag.ts` (R2-35). |
| Unexplained duplicates | A function could be implemented differently by a plugin and the host under one name without any record | Every such name needs a reason in `PARALLEL_NAMES`; 22 are listed, 16 waiting on PD-04/PD-13 and 6 unrelated functions that share a name (R2-36). |
| Processes and small helpers | Three packages wrapped the `git` process separately; the ancestor directory walk, the uptime text, the browser download and the pointer drag were each written twice or more inside one package or plugin | `spawnGit` in `@qianji/kernel` with thin per-package adapters; one of each of the others. The bot side drawer now also ends its drag on `pointercancel` (R2-37). |
| Session log semantics | The renderer and the Host each implemented which events survive a rewind; the renderer also kept its own copy of the scheduler's next-run calculation that nothing called | `currentBranch` in `@qianji/protocol`; the unused calculator, its backend alias and an unused plan formatter are deleted (R2-38). |
| Dead code | About forty functions, types and components nothing referenced, including the Google Workspace CLI bridge left behind when native Google OAuth replaced it | Deleted, about 940 lines; two unused public API functions are kept (R2-39). |
| Test-only code | Helpers that production had stopped calling stayed green through their own tests, while the code that actually runs was a second, untested copy (narrow-viewport rule, panel width cap, menu placement, grep fallback) | Old copies deleted; the tests now exercise the code that runs. The stale panel bounds in `panelLayout.ts`, which disagreed with the ones the shell uses, are gone (R2-40). |
| Unreachable UI mode | The computer studio could be a right-hand column or a modal; #203 removed every control that opened the column but kept its state, resize handling and styles | Column mode deleted; the live-view modal is the one surface (R2-41). |
| Unreferenced exports had no guard | Nothing stopped dead or test-only functions from accumulating again | `tests/test-dead-exports.test.ts` fails on a new one; every exception carries a reason (R2-42). Two half-wired features are recorded as PD-14. |
| Second plugin reconciler | `ReloadablePlugins` kept loading and disposing plugins by config in tests after `PluginManager` took over in production; unused constants and a file of avatar images nothing rendered sat beside it | Deleted; the leak test drives the plugins directly, and the guard now covers classes and constants (R2-43). |
| Review findings | Host and built-in code review each wrapped the shared parser with their own "which messages count" rule | One `reviewCommentsOfMessages` in `@qianji/protocol` (R2-44). |
| Plugin contribution matching | Which tool names and file types a plugin claims was decided by separate matchers in the host and in two built-in views | `matchesNamePattern` and `findFileViewer` in `@qianji/protocol` (R2-45). |
| Question answers | The fallback dialog and the question card built the answer payload by hand | `answerForOption` and `answerForCustomText` in `@qianji/protocol` (R2-46). |
| OAuth credentials | GitHub and Google saved and cleared keychain overrides with the same code | One helper, with the first test of that behaviour (R2-47). |
| Slot subscription | Four shell components wired up the same registry subscription | `useSlotRegistryVersion` inside the plugin (R2-48). |
| Labels | Clock, size, feed age, duration and memory labels each had a second implementation under another name; the `/usage` copy could print 60 seconds past the minute | One function per label (R2-49, R2-52). |
| Security rules | Three copies folded paths before permission matching; about twenty places detected the desktop shell by hand | `foldPathForMatch` in `@qianji/protocol`; one shell check per boundary, guarded (R2-50). |
| Escaping | HTML was escaped with three different character sets; regex escaping was copied inline | `escapeHtml` and `escapeRegExp` in `@qianji/protocol` (R2-51). |
| Behaviour check | Unifying readers was verified only by updated tests | Pre-refactor readers run beside current ones; two regressions found and fixed (R2-53). |
| Similar pairs | Pairs found by the structural scan had no recorded verdict | All 50 recorded in [SIMILARITY_REVIEW.md](SIMILARITY_REVIEW.md), with the scan committed as `scripts/find-similar-functions.mjs` (R2-54). |
| Behaviour check, remaining merges | The unified diff parser dropped blank context lines that git writes without a leading space (`diff.suppressBlankEmpty`) | Fixed with a test (R2-55). |
| Child processes | A child that exits without reading its input raised an uncaught exception in three call sites | Each handles the stream error; a test requires it of every file that writes to a child's input (R2-56). |
| Plugin installation | Unpacking a plugin archive failed on Windows when GNU `tar` came first on `PATH` | Uses the system `tar` (`system-tar.ts`). |
| Persistence | Memory files could be left half-written | Atomic writes that keep symlinks in place (R2-57). |
| Constants that must agree | The primitives export list, the file-writing tool list behind the permission prompt and the subagent sandbox, bot idea capability kinds and model ID normalization were each written more than once | One of each in `@qianji/protocol` (R2-58). |
| Cross-process names | Nothing checked that a called RPC method or Tauri command exists | `tests/test-rpc-contract.test.ts` (R2-59, R2-60). |
| Reasoning blocks | Three implementations of removing `<think>` text | Two shared functions in `@qianji/protocol` (R2-61). |
| Event names | Nothing checked that a listened event is ever sent | Added to `tests/test-rpc-contract.test.ts` (R2-62). |
| Host UI and built-in plugins | Helpers were copied because plugins may not import host code, and recorded as waiting on an SDK export | The host UI imports them from the plugin: diagram engine, Enter key rules, plan ring, approval helpers, file tree entries, canvas chrome, widget sandbox (R2-64, R2-65). Kernel code may not, guarded by `tests/test-builtin-plugin-imports.test.ts`. |
| Untested dialogs | The question card had no test at all | Browser tests for answering and skipping it; unit tests for the shared dialog keys (R2-66). |
| Command payloads | Tauri parameter names and result structs are declared in both Rust and TypeScript with nothing comparing them | `tests/test-tauri-command-contract.test.ts`; confirmed to fail on an injected mismatch. No existing drift (R2-67). |
| Dependencies | Three runtime dependencies nothing imported, one of them duplicating a transitive copy | Removed; `tests/test-unused-dependencies.test.ts` (R2-68). |
| Dead styles | Thousands of CSS lines for interfaces already deleted | Removed; `tests/test-css-classes-used.test.ts` fails on a class nothing can render (R2-69). |
| Dead assets | 21 character sprites shipped in every build with no code able to load them | Deleted with a template leftover (R2-70). |
| Local servers | The Host could be handed a port browsers refuse, leaving the app unable to connect; three places wrote the same listen code | One `listenOnLoopback` that picks again (R2-73). |
| Uncalled desktop commands | Twelve commands, five of them for a pull request screen removed in #137 that the README still advertised | Deleted, docs corrected (R2-74, R2-75). |
| Layout | Three open panes squeezed the conversation to about 175 px | Fixed with a browser test (R2-76). |
| Calendar rules | ICS subscriptions computed free time and conflicts differently from account calendars | One digest (R2-77). |
| Half-wired editor choice | A remembered per-project editor nothing could set | Deleted (R2-78). |
| Pane dragging | The title, the largest part of a pane header, could not start a drag | Fixed with a browser test (R2-79). |

## 6. Round 3 — Approved Decisions ([ADR 0027](../adr/0027-retire-compatibility-layers.md))

Per-task detail is in [TASK_POOL.md](TASK_POOL.md).

| Area | Before | After |
| :--- | :--- | :--- |
| Fallback UI | Every host view had a second implementation in a built-in plugin | One implementation; about 5,000 lines out of `src/` (R3-1). |
| Compatibility layers | `@pid/*`, `ctx.contributions`, `PID_*` variables and `.pid/` still read | Removed, with guards (R3-2, R3-3, R3-4). |
| Execution node gateway | No way to start it | `qianji-harness gateway` (R3-5). |
| Startup bundle | 2,356 kB | 1,193 kB (R3-6). |
| Bot | 58% of `@qianji/host` | Its own package, `@qianji/bot` (R3-7). |
| RPC contract | Method names were strings; each side wrote its own types | 168 methods declared once and checked on both sides (R3-8). |

### Round 3 Area Audit (after the approved items)

Each area of the governance goal, what was checked on the round-3 code, and the outcome.

| Area | Checked | Outcome |
| :--- | :--- | :--- |
| UI components & design system | Similarity scan; unused-class guard | The same 40 pairs as [SIMILARITY_REVIEW.md](SIMILARITY_REVIEW.md), none new. Legacy CSS waits on [PD-07](PENDING_DECISIONS.md). |
| Business logic & domain model | Similarity scan; guard against redeclaring protocol types | No new finding. |
| API & data contracts | Both directions of the RPC connection | Notifications were still typed by each listener. Fixed (R3-11). |
| State management & data flow | Persisted browser keys | No key is defined in two files. |
| Data access & caching | Every file write in the Host packages | State files go through `atomic-fs`; session logs are created once and then only appended to. No change. |
| Configuration & environment | Every variable the Host and shell read | Runtime overrides were undocumented. Fixed (R3-12). |
| Error handling & retry | Error-message extraction; delay and retry helpers | 19 casts replaced (R3-14). The two abortable delays differ on abort (one rejects, one resolves) and stay apart. |
| Logging & observability | Every output path in the Host packages | Two MCP failures skipped the redacted log file. Fixed (R3-13). |
| Permissions & authentication | The new `gateway` command and the proxy behind it | The bearer key is required on HTTP and WebSocket upgrade and compared in constant time; encoded path traversal is refused; plain HTTP binds only to loopback or private addresses. No change. |
| Naming, layout & module boundaries | Paths named in comments; forwarding-only modules; package boundary test | 53 stale paths after the package split. Fixed (R3-10). No forwarding-only module. |
| Utilities & shared infrastructure | Similarity scan; canonical-implementation guard | Covered by R3-14. |
| Tests, build & toolchain | Declared dependencies; unreferenced scripts | All dependencies are used; every script is called or documented as manual. |


