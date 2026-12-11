# Architecture Entropy Reduction Task Pool (Waves 0–7 Completed · Round 2 Active)

> **Governance Basis**: [ADR 0025](../adr/0025-architecture-entropy-governance.md) · [ADR 0026](../adr/0026-canonical-implementation-ledger.md) · [ARCHITECTURE_MAP.md](ARCHITECTURE_MAP.md)
> **Final Scoreboard**: [ENTROPY_REDUCTION_PROGRESS.md](ENTROPY_REDUCTION_PROGRESS.md)
> **Deferred / Product Decisions**: [PENDING_DECISIONS.md](PENDING_DECISIONS.md)

Every code/doc/CI wave was executed on a dedicated `refactor/wave-*` feature branch off `origin/master`, independently verified by `@verifier`, and squash-merged via PR targeting `--base master`. `origin/main` and `origin/develop` remained untouched at `71f6e8d4eabb7808ae22afdba838c06ec3dc95db`.

---

## Wave 0 — Bootstrap & Baseline Verification — **DONE** (`71f6e8d`)

- [x] Bootstrapped `origin/master` strictly from `origin/main` (`71f6e8d4eabb7808ae22afdba838c06ec3dc95db`).
- [x] Established clean baseline across `typecheck`, `lint`, Vitest (`187/187` files, `963/963` tests), `test:doc-links`, `test:public-hygiene`, `test:github-config`, `scan-secrets`, and `cargo check`.

---

## Wave 1 — Architecture Governance Baseline & CI Triggers — **DONE** (PR `#208` · `b63b8fb`)

- [x] **W1-1**: Authored [ADR 0025](../adr/0025-architecture-entropy-governance.md) and updated [`docs/adr/README.md`](../adr/README.md) with missing ADR 0024 and new ADR 0025.
- [x] **W1-2**: Published baseline governance ledgers under `docs/architecture/`.
- [x] **W1-3**: Updated [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) and [`.github/workflows/secret-scan.yml`](../../.github/workflows/secret-scan.yml) `on.push.branches` from `[main]` to `[main, master]` with all 40-char SHA pins preserved.

---

## Wave 2 — Dead Pre-Microkernel Monolith Purge, Test Migration & Guardrails — **DONE** (PR `#210` · `2e9dd16`)

- [x] **W2-1**: Canonicalized `DEFAULT_SETTINGS = DEFAULT_APP_SETTINGS` (`@qianji/protocol` via `src/types.ts`), repointing `src/dev/tauriStub.ts`, `settingsPrimitives.tsx`, [`tests/test-appsettings-alignment.test.ts`](../../tests/test-appsettings-alignment.test.ts), and [`AGENTS.md`](../../AGENTS.md).
- [x] **W2-2 / W2-3**: Audited all test-only helpers and migrated all 9 legacy monolith test suites onto live microkernel plugins/services (`CoreShellMenubar`, `CoreShellTopbar`, `core-sidebar`, `core-settings`, `core-workbench`, `NavigationService`).
- [x] **W2-4**: Deleted **47 verified dead files** (46 unreachable `src/` files / 8,991L + dead `tests/test-diff-hunks.test.ts` / 132L; net `-8,834 LOC`). Kept `src/dev/tauriStub.ts` and wired `src/components/ui/index.ts` and `computer-studio/index.ts` as live barrels.
- [x] **W2-5**: Extracted 426L inline DEV fixtures from `src/main.tsx` (`458L -> 39L`) into dynamically imported `src/dev/devFixtures.ts`; pruned 13 dead query keys from `src/lib/queries.ts` (`24 -> 11`); fixed `registerDefaultBuiltinPlugins.ts` docstrings (`15 = 8+7`).
- [x] **W2-6**: Promoted `@typescript-eslint/no-explicit-any` and `no-console` to `"error"`, extended raw `.render()` ban across `src/builtin-plugins/**`, and added [`tests/test-reachability.test.ts`](../../tests/test-reachability.test.ts) asserting `0` unreachable `src/` files.

---

## Wave 3 — Cross-Package Host Canonicalization — **DONE** (PR `#211` · `3af5104`)

- [x] **W3-1**: Added canonical `isRecord`, `MAX_WIDGET_ID_LEN`, strict/lenient `normalizeWidgetId`, and `errorMessage` in `packages/protocol/src/utils.ts`, and `bindCallerEffect` in `packages/kernel/src/index.ts`; deleted 10× duplicate `isRecord`/`isObject`, 3× `bindCallerEffect`, duplicate `normalizeWidgetId`, and duplicate `errorText`/`errorMessage`.
- [x] **W3-2**: Added race-safe `writeFileAtomic` / `writeJsonAtomic` (`packages/kernel/src/atomic-fs.ts` with PID + monotonic counter + `.tmp` cleanup) and replaced 14+ ad-hoc sync atomic write implementations across `host`, `memory`, `prompt-context`, `schedule`, and `swarm`.
- [x] **W3-3**: Added `packages/host/src/rpc-params.ts` (`asObject`, `reqString`, `optString`, `optBool`, `optNumber`, `rethrowRpcError`) and migrated all 12 Host RPC modules preserving exact error codes/messages.
- [x] **W3-4**: Added `packages/host/src/bot/connectors/oauth-shared.ts` (PKCE, `base64Url`, `escapeHtml`, `readLocalDotEnvVars`, loopback callback server, `fetchWithOAuthRetry`) and migrated all Bot OAuth connectors + `bot-feed-edition.ts`.
- [x] **W3-5**: Deduplicated `createMcpHostPlugin`, `fileRevision`, and `createPluginSkillsResolver` between `builtin-feature-defs.ts` and `bot-builtin-defs.ts` preserving dual-harness isolation.

---

## Wave 4 — Frontend UI Canonicalization, Typed Cordis Bridges & `SideChatPanel` — **DONE** (PR `#215` · `8f87459`)

- [x] **W4-1**: Consolidated 5 copies of `LegacyContributionHost` into 1 canonical `@qianji/client-slots` export (`src/kernel/slots/renderer.tsx` + offline `plugin-types`).
- [x] **W4-2**: Deleted duplicate `errorText` helpers (`modelPageHelpers.tsx`, `harnessRuntime.ts`) -> `describeError`; retired thin shims `src/lib/redact.ts` and `src/lib/clientPluginStyles.ts`; deduplicated AI code-review prompt construction into `buildCodeReviewPrompt` (`src/lib/codeReview.ts`); centralized `STORAGE_KEYS` in `src/lib/storageKeys.ts`.
- [x] **W4-3**: Replaced all intra-frontend `window` `CustomEvent("qianji:*")` channels with typed Cordis service bridges (`0` `new CustomEvent(...)` remaining in `src/`); single `rewindController.bindTextBridge`; routed `workspaceEditors` through TanStack Query; added `tests/test-wave4-frontend-bridges.test.tsx`.
- [x] **W4-4**: Decomposed `src/components/SideChatPanel.tsx` (`789L -> 215L` + `src/components/side-chat/*`) and removed it from `OVERSIZED_CEILINGS`; documented full `<SessionArea>` parity blockers in [PENDING_DECISIONS.md](PENDING_DECISIONS.md) PD-04.

---

## Wave 5A — Host & Protocol Deep-Module Decomposition — **DONE** (PR `#213` · `cb76da4`)

- [x] **W5A-1**: Decomposed all 6 oversized `packages/*` modules below 500L (`plugin-manager.ts` 491L, `self-guard.ts` 188L, `driver.ts` 469L, `client-bundles.ts` 286L, `mcp/src/index.ts` 434L, `plugin-dev-tools.ts` 207L) with zero circular value imports and zero Node type leakage in `plugin-types/`.
- [x] **W5A-2**: Removed all 6 `packages/*` entries from `OVERSIZED_CEILINGS` in [`tests/test-file-size-ratchet.test.ts`](../../tests/test-file-size-ratchet.test.ts).

---

## Wave 5B — Renderer Deep-Module Decomposition, Store Unification & Zero Ceilings — **DONE** (PR `#216` · `efe4a97`)

- [x] **W5B-1**: Adopted canonical `@qianji/protocol` `isRecord` and `normalizeWidgetId` across all of `src/` (0 duplicate definitions remaining).
- [x] **W5B-2**: Consolidated `src/stores/*` into `src/store/` and removed `src/stores/` (updating all 33 internal imports, tests, `AGENTS.md`, and `docs/SYSTEM_DESIGN.md`).
- [x] **W5B-3**: Decomposed all 6 remaining oversized `src/` files (`harnessRuntime.ts` 493L, `store/runtime.ts` 368L, `clientPluginRuntime.ts` 382L, `store/workbenchStore.ts` 199L, `intelligentUi.ts` 291L, `ModelPicker.tsx` 164L) with 0 circular value imports.
- [x] **W5B-4**: Locked `OVERSIZED_CEILINGS = {}` permanently empty in [`tests/test-file-size-ratchet.test.ts`](../../tests/test-file-size-ratchet.test.ts).

---

## Wave 6 — Desktop Shell (`src-tauri/`) Explicit Imports & Modularization — **DONE** (PR `#209` · `221c336`)

- [x] **W6-1**: Eliminated crate-root prelude globs in `src-tauri/src/lib.rs` and `use crate::*;` across all 9 Rust files while preserving all 63/63 `#[tauri::command]` wire names and registration order 1:1.
- [x] **W6-2**: Decomposed all 8 oversized Rust monoliths (`computer.rs`, `commands/desktop.rs`, `commands/git.rs`, `commands/pull_request.rs`, `desktop_log.rs`, `config.rs`, `webview_guard.rs`, `commands/commit.rs`) into cohesive Rust 2021 submodules (`<= 488L`, overall crate max `578L`).
- [x] **W6-3**: Added [`tests/test-rust-hygiene.test.ts`](../../tests/test-rust-hygiene.test.ts) enforcing 0 `use crate::*;`, 0 non-test crate-root globs, and `<= 600L` per `.rs` file.

---

## Wave 7 — Bundled Plugins Decomposition, Legacy CSS Pruning & Final Closure — **DONE**

- [x] **W7A (PR `#212` · `d7dd6af`)**: Decomposed all 9 oversized bundled plugin files into cohesive cycle-free submodules (all 51 `plugins/**/*.ts(x)` files `<= 475L`) and added [`tests/test-plugin-file-size.test.ts`](../../tests/test-plugin-file-size.test.ts) (`<= 500L`, zero exceptions).
- [x] **W7B-CSS (PR `#214` · `7ba0778`)**: Conservatively pruned 1,191 orphaned legacy CSS rules + 7 empty at-rules + 10 unreferenced `@keyframes` from `src/styles.css` (`8,433L -> 5,649L`, `-2,784L / -33.0%`, 0 `.pid-*` rules removed per PD-07), tightened `LEGACY_STYLES_WATERMARK` (`8451 -> 5649`), and removed the dead `src-tauri/resources/*.ts` glob from `tsconfig.tools.json`.
- [x] **W7C (Final PR · `refactor/wave-7c-final-governance-ledger`)**: Completed read-only post-governance audit against `efe4a97`, updated all 4 governance ledgers under `docs/architecture/`, and ran full end-to-end verification across all three planes.

---

## Post-Mission Follow-Up Hygiene Notes (Non-Blocking)

1. **Pre-existing Midnight-Boundary Test Flake (`tests/test-bot-proactive-harness.test.ts:212-216`)**: Discovered during Wave 5B verification at `23:30–23:59` local time — `cStart = now + 30min` rolls past midnight onto the next calendar day, causing `todayEvents` / `conflictCount` assertions to read `0` during that 30-minute window. Pinning a fixed midday clock or anchor timestamp in that test will make it 100% deterministic at all hours.
2. **Windows Concurrent `plugin-types` Test Fixture Sharing**: 7 Vitest suites independently call `generatePluginTypes` + `tsc --noEmit` in parallel, which can hit the 60s timeout under default full-core workers on Windows (`--maxWorkers=2..4` passes cleanly). Caching a shared temp `plugin-types` build via Vitest `globalSetup` would cut wall-clock test time and eliminate Windows worker sensitivity.
3. **Deferred Product Decisions**: Review [PENDING_DECISIONS.md](PENDING_DECISIONS.md) (PD-01 through PD-12) as product priorities evolve.

---

## Round 2 — Canonical Implementation Ledger ([ADR 0026](../adr/0026-canonical-implementation-ledger.md))

Branch `refactor/entropy-round-2` off `68aa613`. One commit per batch; every batch migrates all callers, deletes the replaced code, and extends [`tests/test-canonical-implementations.test.ts`](../../tests/test-canonical-implementations.test.ts) (`CANONICAL_HOMES` + the `KNOWN_CLONES` burn-down list).

- [x] **R2-1 — Host-side contract sinking & clone ratchet**:
  - `@qianji/rpc` owns parameter validation (`packages/host/src/rpc-params.ts` → `packages/rpc/src/params.ts`), plus `optCwd` / `reqExistingCwd` / `optScope` / `reqSession`. Local copies in `memory`, `prompt-context`, `mcp`, `tool-bash`, `llm-rpc`, `checkpoints`, `permissions`, `plan`, `intelligent-ui`, `host/sessions-rpc`, `plugins/question`, and `plugins/smart-rewind` were removed.
  - `@qianji/session` `finalAssistantText` replaces 3 copies (subagents ×2, schedule).
  - `@qianji/subagents` `confineSessionWritesToWorkspace` replaces the swarm/subagent write-guard twins.
  - `McpClientBase` is shared by the stdio and HTTP MCP clients.
  - `WebServer.boundPort()` replaces 4 `server.address()` readers.
  - `host-env.ts` centralizes the PD-03 `PID_*` env fallbacks.
  - Bot Gmail/Calendar normalizers were unified (`gmail-message.ts`, `summarizeCalendarDay`).
  - Browser `delay` copies were replaced by `node:timers/promises`.
  - Bundled plugins use `@qianji/protocol` `isRecord`.
  - Added the canonical-implementation guardrail (40 pre-existing clone groups recorded in `KNOWN_CLONES`).
- [x] **R2-2 — Renderer helper & service-plumbing canonicalization** (also closes the former R2-4):
  - `src/lib/toolArgs.ts` (`normalizedToolName`, `firstStringArg`) replaces copies in `activeGoal` / `toolPresentation` / `envSources`. `webAccess`'s different slug normalizer is renamed `webToolSlug` instead of sharing the name.
  - `recordValue` copies are replaced by `@qianji/protocol` `isRecord`.
  - `src/kernel/services/shared.ts` is now the single home of renderer service plumbing:
    - `trackContextEffect` replaces 5 hand-rolled `ctx.effect(() => once)` trackers (`slots/service`, `clientContributions` ×2, `betterSidebarCompat` ×2).
    - `ServiceEmitter` replaces 4 hand-rolled listener sets (`safeMode`, `slotOverrides`, `builtinCorePlugins`, `clientContributions`).
    - `publishSnapshot` replaces the shallow-compare/assign/emit idiom in 6 services.
    - `combineDisposers` replaces 2 copies in the primitives.
  - `useTextareaAutoGrow` is shared by `Composer` and the `host.composer` factory.
  - Clone groups 40 → 32 (30 burn-down + 2 justified cross-plane twins moved to `ALLOWED_CLONES`).
- [x] **R2-3 — Typed service contracts**:
  - `@qianji/agent` now owns `PermissionsService` / `SessionModes` / the confirm-handler types and the `ctx.permissions` augmentation; `Permissions` implements it, and `registerConfirmHandler` uses `bindCallerEffect`.
  - `sessionEffectiveMode` replaces 3 copies (browser, computer, mcp). The plugin-local mode unions are replaced by `@qianji/protocol` names.
  - Typed-service casts went from 41 to 1 (`tool-fs` sessions, allowlisted with a reason). Guarded by `tests/test-typed-service-access.test.ts`.
- [x] **R2-10 — Cloud API base URLs**: `cloudApiBase` (`packages/host/src/bot/connectors/api-base.ts`) replaces 11 inline resolutions and 2 normalizers; it is now the only reader of `QIANJI_*_API_BASE`. Behavior change: blank Gmail/Calendar/Drive overrides now fall back to the public endpoint instead of producing an empty base URL.
- [x] **R2-5 — Host entry-point clones**: `requireFlagValue` (`argv.ts`) and `loggedPluginSync` (`plugin-sync.ts`). Clone burn-down list 23 → 21.
- [x] **R2-6 — In-plugin clones**: `bot-mode` file display (`botFileDisplay.tsx`) and shared UI actions (`botUiActions.ts`: voice toggle, connector back-navigation, Escape-to-close), and `core-settings` `resolveSlotRegistry` (3 copies). Clone burn-down list 29 → 23.
- [x] **R2-11 — Error message extraction**: 87 inline `x instanceof Error ? x.message : String(x)` in 43 files now call `errorMessage` from `@qianji/protocol`. Guarded by `tests/test-error-message.test.ts`.
- [x] **R2-12 — Lockfile drift**: `package-lock.json` workspace entries were stale for dependencies declared earlier in this branch. Resynced, and guarded by `tests/test-lockfile-sync.test.ts`.
- [x] **R2-23 — Task plan**: one reader replaces three parsers.
- [x] **R2-24 — Permission envelope**: one reader and answer writer.
- [x] **R2-25 — File-edit rules**: one definition of edit tools and path arguments.
- [x] **R2-26 — Git diff parser**: one file-level parser in `@qianji/protocol`. The swarm member view (`parseUnifiedDiffRows`) and tool cards (`parseDiffLines`) stay separate: they render raw lines, including fragments without a `diff --git` header and `apply_patch` markers.
- [x] **R2-27 — Connector shapes**: GitHub OAuth status and Google connector ids declared once.
- [x] **R2-28 — Shared pure rules**: slash command parsing, local path identity, review path matching and the preview URL filter each have one implementation.
- [x] **R2-29 — Assistant turn merging**: one implementation shared by the host transcript and the built-in view.
- [x] **R2-30 — Question envelope**: one set of types, one reader and one reply writer.
- [x] **R2-31 — Remaining shared rules**: user directive classification, widget sandbox CSP, context usage metrics, review comment ids, diff totals, dev server port.
- [x] **R2-32 — Host twins**: ZIP writer, bot feed payload parsers, disposer binding.
- [x] **R2-33 — Path containment**: one helper in `@qianji/kernel`, guarded.
- [x] **R2-34 — Structural twins**: CSS sanitizer, draft comment prompt, question answers, effort list, formatters, process renderer.
- [x] **R2-35 — Twins inside one plugin**: GitHub credential actions, resize drag.
- [x] **R2-36 — Explain parallel names**: guard in `tests/test-canonical-implementations.test.ts`; PD-13 corrected.
- [x] **R2-37 — Last same-boundary twins**: git process wrapper, ancestor walk, uptime text, blob download, pointer drag.
- [x] **R2-38 — Rewind rule**: one `currentBranch`; dead next-run calculator and plan formatter removed.
- [x] **R2-39 — Unreferenced code**: deleted, including the superseded gws CLI bridge.
- [x] **R2-40 — Exports only tests reached**: superseded helpers deleted; their assertions moved to the live implementations.
- [x] **R2-41 — Computer studio column**: deleted the mode nothing could open.
- [x] **R2-42 — Dead export guard**: added; half-wired features moved to PD-14.
- [x] **R2-43 — Dead values**: removed `ReloadablePlugins` and unused constants; guard extended to them.
- [x] **R2-44 — Review findings of a transcript**: one derivation for both review views.
- [x] **R2-45 — Contribution matching**: one tool-name matcher and one file viewer lookup.
- [x] **R2-46 — Question answers**: built in the protocol.
- [x] **R2-47 — OAuth credential storage**: one helper for both providers.
- [x] **R2-48 — Slot registry subscription**: one hook in the shell plugin.
- [x] **R2-49 / R2-52 — Labels**: one formatter per label.
- [x] **R2-50 — Path folding, shell detection, JSON object files**: one rule each.
- [x] **R2-51 — Escaping**: one HTML and one regex escaper.
- [x] **R2-53 — Behaviour check**: differential run against `68aa613`; two regressions fixed.
- [x] **R2-54 — Similarity review**: every remaining pair has a verdict ([SIMILARITY_REVIEW.md](SIMILARITY_REVIEW.md)).
- [x] **R2-55 — Blank diff lines**: the unified diff parser reads context lines git writes without a leading space.
- [x] **R2-56 — Child process input**: stream errors handled everywhere input is written; guarded.
- [x] **R2-57 — Atomic state files**: memory and observability state; direct writes need a listed reason.
- [x] **R2-58 — Lists that must agree**: primitives exports, file-writing tools, capability kinds, model ID normalization.
- [x] **R2-59 / R2-60 — Cross-process names**: RPC methods and Tauri commands checked against their registrations.
- [x] **R2-61 — Reasoning blocks**: one stripper and one leading-block splitter.
- [x] **R2-62 — Events**: every event a client listens for is one that gets sent.
- [x] **R2-63 — Composer menus**: one dismissal hook for two menus.
- [x] **R2-64 — Host UI uses plugin helpers**: diagram engine, Enter key rules, plan ring, approval helpers, file tree entries, canvas chrome; the import direction is guarded.
- [x] **R2-65 — Widget sandbox**: one sandbox document, widget export and approval dialog shortcut handler.
- [x] **R2-66 — Dialog baselines**: browser tests for the question card, unit tests for the approval dialog keys.
- [x] **R2-67 — Tauri command contract**: argument names and result fields checked against the Rust declarations.
- [x] **R2-68 — Unused dependencies**: `diff`, `highlight.js`, `typebox` removed; every runtime dependency must be imported.
- [x] **R2-69 — Dead styles**: rules for classes nothing renders deleted; a test keeps them from coming back.
- [x] **R2-70 — Dead assets**: unreachable character sprites and a template leftover deleted.
- [x] **R2-71 — Bundled directory lookups**: one filter for existing, unrepeated directories.
- [x] **R2-72 — Repeated declarations**: 41 CSS declarations that a later identical rule always overrode.
- [x] **R2-13 to R2-22**: shared domain types, permission and frequency lists, import cycles, token comparison, design tokens, message formats, menu dismissal, wire vocabularies and the Intelligent UI parser (plus the `render_ui` field-name fix). See the second audit table in [`ENTROPY_REDUCTION_PROGRESS.md`](ENTROPY_REDUCTION_PROGRESS.md).
- [x] **R2-73 — Refused ports**: random loopback ports that browsers refuse are picked again; one listen function for the Host, VNC and OAuth servers.
- [x] **R2-74 / R2-75 — Uncalled desktop commands**: twelve deleted with their helpers (PD-05).
- [x] **R2-76 — Conversation width**: 360 px kept beside the workbench; narrow workbenches stack their panes (PD-16).
- [x] **R2-7, R2-8, R2-9 — Remaining renderer duplicates, the approval focus check, menu dismissal**: closed without merging. PD-13 decided against new SDK exports; what is left is listed in `tests/test-canonical-implementations.test.ts` and waits for PD-04 to remove one side.
- [x] **R2-77 — Calendar digest**: every source uses one day summary (PD-11).
- [x] **R2-78 — Per-project editor memory**: deleted (PD-14, editor half).
- [x] **R2-79 — Drag a pane by its title** (PD-15).
- [x] **R2-80 — ESLint guardrail timeout**: 90 s, like the other heavy tests in that file.
- [x] **R2-81 — Vulnerable dependencies**: `cross-spawn`, `dompurify`, `ws`, `minimatch` and `serde_json` moved to patched releases; `npm audit` and `cargo audit` pass.

## Round 3 — approved decisions ([ADR 0027](../adr/0027-retire-compatibility-layers.md))

Branch `refactor/entropy-round-3`, stacked on round 2. Delete first, then restructure.

- [x] **R3-1 — Standalone fallbacks** (PD-04): deleted; each built-in component now only calls its `host.*` view, and the slot kernel's error card covers a crash. About 5,000 lines out of `src/`. `test-canonical-implementations` fails if a built-in plugin gives a host view a `fallback` again.
- [x] **R3-2 — `@pid/*` and the `pid` manifest key** (PD-01): removed; `test-retired-names` keeps them out.
- [x] **R3-3 — `PID_*` env fallbacks and `<workspace>/.pid/`** (PD-03): removed. Kept the `~/.pid` data migration, `PID_SECRET_` and the `PIDESKTOP_*` hook variables.
- [x] **R3-4 — `ctx.contributions`** (PD-02): slot entries can name themselves (`meta`), `plugins/*`, templates and docs use `ctx.slots` and the frontend services, and the old API, its slot mirror and its host rendering paths are deleted. `test-retired-names` keeps it out; the SDK reference's examples are now type-checked against the offline declarations, which caught a wrong `StoreDecl`.
- [x] **R3-5 — Execution node gateway command** (PD-14): `qianji-harness gateway`, documented in [EXECUTION_NODE.md](../EXECUTION_NODE.md); smoke-tested from the bundled `host.mjs` on Windows, not on Linux.
- [x] **R3-6 — Lazy-load `bot-mode` and `swarm`** (PD-09): the startup script went from 2,356 kB to 1,193 kB (gzip 708 → 365 kB). `test-lazy-builtin-plugins` fails if either entry imports a view statically again.
- [x] **R3-7 — Extract `@qianji/bot`** (PD-06): 66 files moved out of `@qianji/host`, with `ctx.connectors` and the MCP OAuth store. Loopback listening, constant-time token comparison and the mounting-plugin context moved down to `@qianji/kernel`. `test-package-boundaries` lists the four new edges.
- [x] **R3-8 — Typed RPC method map** (PD-12): all 168 Host methods are declared in `RpcMethodMap`; `ctx.rpc.method` checks each handler's result and the renderer's `call` checks params and types the result. `test-rpc-method-map` fails on an undeclared method, an untyped handler table, or a call that overrides the types. It caught the Bot Heartbeat switch sending a field the Host ignored, so the switch flipped back (fixed). Params are still validated at runtime on the Host.
- [x] **R3-9 — MCP file writes were missing from a session's changes**: the renderer had its own edit rule; it now uses the protocol's.
- [x] **R3-10 — Stale paths in comments**: 50 files moved in R3-7 still named their old path, and three other comments pointed at deleted files. Fixed; `test-source-path-references` fails on a repository path that does not exist.
- [x] **R3-11 — Notification payloads were typed by each listener**: R3-8 covered method calls only. `RpcNotificationMap` declares all 20 Host notifications; the casts and one re-declared payload shape in the renderer are gone, and the guard fails on an undeclared notification.
- [x] **R3-12 — Runtime overrides were undocumented**: the API base and bundled-directory variables and the OAuth aliases appeared only in code. Listed in the architecture map; `test-env-vars-documented` fails on a new one.
- [x] **R3-13 — Two MCP failures bypassed the Host log**: `console.error` skipped redaction and the log file. They go to `ctx.logger`; ESLint forbids `console` in `packages/*/src`.
- [x] **R3-14 — A caught value's message was read by casting**: 19 places wrote `(error as Error).message`, which shows `undefined` for a thrown non-`Error`. All use `errorMessage`; `test-canonical-implementations` fails on the cast.
