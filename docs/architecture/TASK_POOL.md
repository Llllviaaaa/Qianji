# Architecture Entropy Reduction Task Pool (Waves 1–7)

> **Governance Basis**: [ADR 0025](../adr/0025-architecture-entropy-governance.md) · [ARCHITECTURE_MAP.md](ARCHITECTURE_MAP.md)
> **Live Progress Ledger**: [ENTROPY_REDUCTION_PROGRESS.md](ENTROPY_REDUCTION_PROGRESS.md)
> **Deferred / Product Decisions**: [PENDING_DECISIONS.md](PENDING_DECISIONS.md)

All waves follow the mandatory PR lifecycle:
1. Branch `refactor/wave-<n>-<slug>` strictly from `origin/master`.
2. Migrate all callers/tests and delete superseded code in the same wave (zero half-migrated parallel systems).
3. Pass Ousterhout Deletion Test + independent verification (`@verifier`).
4. Open PR with `--base master`, verify `baseRefName === "master"`, squash merge with `--delete-branch`. **Never touch `main` or `develop`.**

---

## Wave 1 — Architecture Governance Baseline & CI Triggers (`refactor/wave-1-architecture-governance`)

- **W1-1**: Author [ADR 0025](../adr/0025-architecture-entropy-governance.md) and update [`docs/adr/README.md`](../adr/README.md) with missing ADR 0024 and new ADR 0025.
- **W1-2**: Publish governance ledgers under `docs/architecture/`: [ARCHITECTURE_MAP.md](ARCHITECTURE_MAP.md), [TASK_POOL.md](TASK_POOL.md), [ENTROPY_REDUCTION_PROGRESS.md](ENTROPY_REDUCTION_PROGRESS.md), [PENDING_DECISIONS.md](PENDING_DECISIONS.md).
- **W1-3**: Update [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) and [`.github/workflows/secret-scan.yml`](../../.github/workflows/secret-scan.yml) `push.branches` from `[main]` to `[main, master]` while keeping all 40-char commit SHA pins intact.
- **Gates**: `npm run test:doc-links`, `npm run test:github-config`, `npm run test:public-hygiene`, `node scripts/scan-secrets.mjs`.

---

## Wave 2 — Dead Pre-Microkernel Monolith Purge, Test Migration & Guardrails (`refactor/wave-2-dead-monoliths-and-gates`)

- **W2-1 (Canonical `DEFAULT_SETTINGS`)**: Re-export `DEFAULT_APP_SETTINGS` / `DEFAULT_SETTINGS` from `@qianji/protocol` via `src/types.ts`; repoint `src/dev/tauriStub.ts`, `tests/test-appsettings-alignment.test.ts`, and [`AGENTS.md`](../../AGENTS.md) §4 off dead `src/components/SettingsModal.tsx`.
- **W2-2 (Test-Only Helper Audit)**: Audit `src/lib/{diffHunks,sidebarProjectOrder,sessionTitle,navigationHistory}.ts` — wire live callers cleanly if duplicated inline (respecting `src/builtin-plugins/` boundaries), or delete alongside dead unit tests if superseded.
- **W2-3 (Legacy Test Migration)**: Migrate assertions in `tests/test-architecture-guardrails.test.ts` (live `CoreShellMenubar.tsx` & `CoreShellTopbar.tsx`, updated entry budget), `test-claude-workbench.test.tsx`, `test-plugin-extension-points.test.tsx`, `test-mcp-and-skills-pages.test.tsx`, `test-sidebar-and-frontend-hardening.test.ts`, `test-sidebar-project-order.test.ts`, and `test-appearance-catalog.test.ts` onto live microkernel components.
- **W2-4 (Dead Monolith Deletion — ~46 files, ~9,000 LOC)**:
  - `src/components/shell/*` (12 files), `src/components/Sidebar.tsx` + `src/components/sidebar/*` (11 files)
  - `src/components/SettingsModal.tsx`, `src/components/settings/settingsNavigation.tsx`, `src/components/ConversationMessages.tsx`
  - `src/components/workbench/{BottomWorkbench,RightWorkbench,TaskSummaryTab,WorkbenchPaneBody,WorkbenchPaneFrame,WorkbenchTopbarControls}.tsx`
  - `src/components/{HostStatusBanner,WorkspaceTrustBanner}.tsx`, `src/components/plugins/PluginModeScopePills.tsx`
  - `src/builtin-plugins/bot-mode/{BotGoogleMcpModal,BotGoogleOAuthConfigCard}.tsx`
  - Dead hooks/libs/store: `useClock.ts`, `usePanelResize.ts`, `store/selectors.ts`, `lib/diagnostics.ts`, `lib/claudeCrabSheets.ts` (+ confirmed dead helpers from W2-2).
  - Keep `src/components/ui/index.ts` reachable and `src/dev/tauriStub.ts` intact (E2E entrypoint).
- **W2-5 (`src/main.tsx`, `queries.ts` & Docstring Hygiene)**: Extract ~426L inline DEV fixtures from `src/main.tsx` into dynamically imported `src/dev/devFixtures.ts`; prune 0-caller keys from `src/lib/queries.ts`; fix `registerDefaultBuiltinPlugins.ts` docstring (`15 (8+7)`).
- **W2-6 (Enforceable Guardrails)**:
  - Promote `@typescript-eslint/no-explicit-any` and `no-console` from `"warn"` to `"error"` in [`eslint.config.js`](../../eslint.config.js).
  - Extend forbidden raw slot `.render()` rule to `src/builtin-plugins/**/*.{ts,tsx}` (allowlisting non-slot `mermaid.render` / Pixi `renderer.render`).
  - Add `tests/test-reachability.test.ts` (TS AST graph from `src/main.tsx` + `src/dev/tauriStub.ts` asserting 0 unreachable `.ts`/`.tsx` files in `src/`).
- **Gates**: `npm run typecheck`, `npm run lint`, `npm test` (with bounded workers on Windows if needed), `npm run test:doc-links`, `npm run test:public-hygiene`, `npm run build`.

---

## Wave 3 — Cross-Package Host Canonicalization (`refactor/wave-3-host-canonicalization`)

- **W3-1 (Contract Kernel & Protocol Utilities)**:
  - Export canonical `bindCallerEffect` from `@qianji/kernel` (`packages/kernel/src/index.ts`) and deduplicate `packages/commands`, `packages/system-prompt`, `packages/tools` (declaring `@qianji/kernel` in each `package.json`).
  - Export canonical `isRecord` and `normalizeWidgetId` (preserving strict throw vs lenient fallback semantics) from `@qianji/protocol` and replace duplicate copies across `packages/*`.
- **W3-2 (Canonical Atomic File Writer)**:
  - Add race-safe `writeFileAtomic` / `writeJsonAtomic` (PID + monotonic counter + `mkdirSync` + temp-file unlink on error) in `@qianji/kernel` (`packages/kernel/src/atomic-fs.ts`) with unit tests.
  - Migrate all 13+ ad-hoc implementations across `packages/host`, `packages/memory`, `packages/prompt-context`, `packages/schedule`, and `packages/swarm`.
- **W3-3 (Host RPC Param & Error Module)**:
  - Create `packages/host/src/rpc-params.ts` (`asObject`, `reqString`, `optString`, `optBool`, `optNumber`, `rethrowRpcError`).
  - Migrate all 12+ `*-rpc.ts` files (`plugins-rpc`, `commands-rpc`, `sessions-rpc`, `swarm-rpc`, `bot/*-rpc`, `bot/computer/bot-computer-rpc`), preserving exact JSON-RPC error codes/messages.
- **W3-4 (Bot OAuth Shared Module)**:
  - Extract `base64Url`, PKCE verifier/challenge, `escapeHtml`, `readLocalDotEnvVars`, and loopback callback HTML helpers into `packages/host/src/bot/connectors/oauth-shared.ts`.
  - Deduplicate `github-oauth.ts`, `github-device-flow.ts`, `google-oauth.ts`, `mcp-oauth.ts`, and `bot/harness/bot-feed-edition.ts`.
- **W3-5 (Host Builtin Feature & Error Deduplication)**:
  - Deduplicate `mcpHostPlugin`/`botMcpHostPlugin` and `fileRevision` across `builtin-feature-defs.ts` and `bot-builtin-defs.ts` while keeping dual-harness isolation tests green.
  - Deduplicate Host/MCP error stringifiers (`plugin-util.ts`, `packages/mcp/src/client.ts`) and regenerate offline `plugin-types/`.
- **Gates**: `node scripts/generate-plugin-types.mjs`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:harness-host`, `npm run test:public-hygiene`.

---

## Wave 4 — Oversized Host & Protocol Decomposition (`refactor/wave-4-host-decomposition`)

- **W4-1**: Split `packages/host/src/plugin-manager.ts` (1,180L -> <=500L) into cohesive discovery/resolution, lifecycle/activation, config/scope persistence, and facade modules.
- **W4-2**: Split `packages/protocol/src/self-guard.ts` (849L -> <=500L) into shell tokenizer/parser and guard rule evaluator submodules.
- **W4-3**: Split `packages/browser/src/driver.ts` (809L -> <=500L), `packages/host/src/client-bundles.ts` (647L -> <=500L), `packages/mcp/src/index.ts` (572L -> <=500L), and `packages/host/src/plugin-dev-tools.ts` (559L -> <=500L).
- **W4-4**: Drop all 6 retired Host/Protocol entries from `OVERSIZED_CEILINGS` in [`tests/test-file-size-ratchet.test.ts`](../../tests/test-file-size-ratchet.test.ts).
- **Gates**: `node scripts/generate-plugin-types.mjs`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:harness-host`.

---

## Wave 5 — Renderer State, Event Mesh, Utilities & Oversized Files (`refactor/wave-5-renderer-architecture`)

- **W5-1 (Renderer Utility Consolidation)**:
  - Consolidate 3× `LegacyContributionHost` (`core-settings`, `core-shell`, `core-workbench`) into one shared `@qianji/client-slots` export (regenerating `plugin-types/`).
  - Adopt `@qianji/protocol`'s `isRecord` / `normalizeWidgetId` in `src/`; eliminate pass-through `errorText` wrappers (`modelPageHelpers.tsx`, `harnessRuntime.ts`) in favor of `describeError`; review/retire thin pass-throughs (`src/lib/redact.ts`, `src/lib/clientPluginStyles.ts`).
- **W5-2 (Store Unification & Oversized Renderer Decomposition)**:
  - Unify `src/store/` and `src/stores/` under a single coherent state directory; split `runtime.ts` (625L -> <=500L) and `workbenchStore.ts` (561L -> <=500L).
  - Split `src/lib/harnessRuntime.ts` (850L), `src/lib/clientPluginRuntime.ts` (612L), `src/lib/intelligentUi.ts` (524L), `src/components/SideChatPanel.tsx` (789L), and `src/components/ModelPicker.tsx` (522L) all to <=500L.
  - Clear `OVERSIZED_CEILINGS` in [`tests/test-file-size-ratchet.test.ts`](../../tests/test-file-size-ratchet.test.ts) down to **0 entries**.
- **W5-3 (Typed Service Mesh over `window` Events & Storage Keys)**:
  - Replace the 16 `window` `CustomEvent("qianji:*")` bridges with typed methods/subscriptions on `navigationService`, `workspaceService`, and `workbenchService`.
  - Centralize duplicated `localStorage` keys (`qianji:last-workspace`, `qianji:active-runtime`, `qianji:last-task`, `qianji:workspace-panel-width`) in one canonical module.
  - Route `workspaceEditors` fetch in `useMicrokernelBootstrap.ts` through `queryKeys.workspaceEditors()` / `workspaceService`.
- **Gates**: `node scripts/generate-plugin-types.mjs`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.

---

## Wave 6 — Desktop Shell (`src-tauri/`) Explicit Imports & Modularization (`refactor/wave-6-rust-shell-decoupling`)

- **W6-1 (Zero `use crate::*;` Glob Prelude)**: Remove the glob-prelude pattern in `src-tauri/src/lib.rs` and eliminate `use crate::*;` across all 9 Rust files (`lib.rs`, `config.rs`, `platform.rs`, `commands/{commit,desktop,packages,pull_request,settings,workspace}.rs`) in favor of explicit imports and `pub(crate)` visibility.
- **W6-2 (Cohesive Deep Submodules <= 600–650L)**:
  - Decompose `computer.rs` (1,627L), `commands/desktop.rs` (1,180L), `commands/git.rs` (1,141L), `commands/pull_request.rs` (866L), `desktop_log.rs` (833L), `config.rs` (734L — preserving `pub(crate) struct AppSettings` in `src-tauri/src/config.rs` for `test-appsettings-alignment.test.ts`), plus `webview_guard.rs` (674L) / `commands/commit.rs` (617L) where clean without shallow wrappers.
  - Preserve all 63 `#[tauri::command]` wire names and `generate_handler![...]` registrations identically (11 uninvoked commands remain in [PENDING_DECISIONS.md](PENDING_DECISIONS.md) #5).
- **W6-3 (Enforceable Rust Guardrail)**: Add `tests/test-rust-hygiene.test.ts` enforcing zero `use crate::*;` and a Rust file physical-line ceiling ratchet across `src-tauri/src/**/*.rs`.
- **Gates**: `cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check`, `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings`, `cargo test --manifest-path src-tauri/Cargo.toml --locked`, `npx vitest run tests/test-rust-hygiene.test.ts tests/test-appsettings-alignment.test.ts`, `npm run typecheck`, `npm run lint`.

---

## Wave 7 — Bundled Plugins Decomposition, Test Concurrency & Closure Audit (`refactor/wave-7-plugins-and-closure`)

- **W7-1 (Bundled Plugin Decomposition)**: Split the 9 oversized files under `plugins/` (`smart-rewind/client.tsx` 1,434L, `goal-tracker/host.ts` 1,405L, `session-usage/{client.tsx 1,076L, host.ts 814L}`, `observability/{host.ts 987L, log-parser.ts 944L}`, `permission/host.ts` 694L, `goal-tracker/client.tsx` 632L, `question/client.tsx` 573L) into cohesive helper modules <= 500L, keeping offline `plugin-types` and `ClientBundleRegistry` multi-file bundling green.
- **W7-2 (Ratchet Expansion & Test Optimization)**: Extend [`tests/test-file-size-ratchet.test.ts`](../../tests/test-file-size-ratchet.test.ts) to cover `plugins/**/*.ts(x)`; optimize shared `plugin-types` test generation (e.g., globalSetup/cached fixture) so default `npm test` completes cleanly without Windows 60s concurrent `tsc` timeouts.
- **W7-3 (Full Regression Sweep & Ledger Closure)**: Run full verification (`generate-plugin-types`, `typecheck`, `lint`, `test:unit`, `build`, `scan:secrets`, Rust `fmt`/`clippy`/`test`) and record final post-governance metrics in [ARCHITECTURE_MAP.md](ARCHITECTURE_MAP.md) and [ENTROPY_REDUCTION_PROGRESS.md](ENTROPY_REDUCTION_PROGRESS.md).
