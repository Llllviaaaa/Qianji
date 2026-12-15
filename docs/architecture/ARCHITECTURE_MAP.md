# Qianji Architecture Map (Post-Governance Reference)

The figures below describe the historical baseline. See [feature plugins and verification](../research/2026-12-12-implementation.md) for subsequent work on session isolation, tool policies and optional features. The [plugin lifecycle guide](PLUGIN_LIFECYCLE.md) covers registration, activation, replacement and recovery in the current implementation.

> **Baseline Commit**: `71f6e8d4eabb7808ae22afdba838c06ec3dc95db` (Wave 0, 2026-12-03)
> **Post-Governance Commit**: `efe4a9705881165d3b3eac49c6306976b970f1a9` (PRs `#208`–`#216`, `344 files changed`, `+23,924 / -32,777`, **net `-8,853 LOC`**)
> **Governing ADRs**: [ADR 0005](../adr/0005-repository-layout.md), [ADR 0016](../adr/0016-dynamic-plugins-and-hmr.md), [ADR 0017](../adr/0017-plugin-trust-model.md), [ADR 0023](../adr/0023-frontend-microkernel-and-core-pluginization.md), [ADR 0024](../adr/0024-agent-loop-v2-architecture.md), [ADR 0025](../adr/0025-architecture-entropy-governance.md)
> **Companion Ledgers**: [TASK_POOL.md](TASK_POOL.md) · [ENTROPY_REDUCTION_PROGRESS.md](ENTROPY_REDUCTION_PROGRESS.md) · [PENDING_DECISIONS.md](PENDING_DECISIONS.md)

---

## 1. Three-Plane Architecture & Post-Governance Codebase Footprint

Qianji runs across three strictly isolated execution planes that do not share memory or module graphs (mechanically enforced by [`eslint.config.js`](../../eslint.config.js), [`tests/test-package-boundaries.test.ts`](../../tests/test-package-boundaries.test.ts), [`tests/test-reachability.test.ts`](../../tests/test-reachability.test.ts), [`tests/test-file-size-ratchet.test.ts`](../../tests/test-file-size-ratchet.test.ts), [`tests/test-plugin-file-size.test.ts`](../../tests/test-plugin-file-size.test.ts), and [`tests/test-rust-hygiene.test.ts`](../../tests/test-rust-hygiene.test.ts)):

```mermaid
flowchart LR
  subgraph Shell["Plane 1: Desktop Shell (src-tauri/)"]
    Tauri["Tauri 2 Rust Process\n41 .rs files / 11,535 LOC (all <= 578L)\n0 use crate::*; · 63 #[tauri::command]"]
    TauriStore["settings.json + DPAPI secrets.dat\nprojects.json + PTY + WebView2 Guard"]
  end

  subgraph Host["Plane 2: Harness Host (packages/*)"]
    AgentHost["Agent Cordis Host\n/rpc, /plugins"]
    BotHost["Bot Companion Cordis Host\n/bot-rpc, /bot-plugins, /bot-ui-sandbox"]
    HostPkgs["37 Workspace Packages\n256 src/*.ts / 66,362 LOC (all <= 491L)\n81 test/*.ts / 20,819 LOC"]
  end

  subgraph Renderer["Plane 3: React 19 Renderer (src/)"]
    Microkernel["Microkernel Shell (src/App.tsx 54L)\n46 Core Slots · Typed Cordis Services\n0 new CustomEvent · 0 Unreachable Files"]
    Builtins["15 Built-in Client Plugins\nsrc/builtin-plugins/* (8 Core + 7 Feature)\nUnified src/store/ (12 files)"]
    Bundled["12 Bundled Plugins\nplugins/* (51 files / 13,838 LOC, all <= 475L)"]
  end

  Renderer -- "Tauri IPC (invoke)" --> Shell
  Renderer -- "JSON-RPC / WebSocket\n(qianji.v1)" --> Host
  Shell -- "stdin desktop settings\n+ process lifecycle" --> Host
```

### Verified Footprint (Baseline `71f6e8d` -> Post-Governance `efe4a97`)

| Plane / Surface | Baseline (`71f6e8d`) | Post-Governance (`efe4a97`) | Max File & Guardrail |
|---|---:|---:|---|
| **Desktop Shell (`src-tauri/src/`)** | 23 `.rs` / 11,133L | **41 `.rs` / 11,535L** | Max **578L** (`terminal.rs`, down from 1,627L); `<= 600L` & 0 `use crate::*;` locked in [`tests/test-rust-hygiene.test.ts`](../../tests/test-rust-hygiene.test.ts) |
| **Harness Host (`packages/*/src/`)** | 242 `.ts` / 66,252L | **256 `.ts` / 66,362L** | Max **491L** (`plugin-manager.ts`, down from 1,180L); `OVERSIZED_CEILINGS = {}` locked in [`tests/test-file-size-ratchet.test.ts`](../../tests/test-file-size-ratchet.test.ts) |
| **Renderer TS/TSX (`src/`)** | 476 (471 non-`.d.ts`) / 116,546L | **444 (439 non-`.d.ts`) / 108,258L** (`-32 files / -8,288L`) | Max **500L** (`builtinCorePlugins.ts`, down from 850L); **439/439 reachable** locked in [`tests/test-reachability.test.ts`](../../tests/test-reachability.test.ts) |
| **Bundled Plugins (`plugins/`)** | 30 `.ts`/`.tsx` / 13,318L | **51 `.ts`/`.tsx` / 13,838L** | Max **475L** (`goal-tracker/engine.ts`, down from 1,434L); `<= 500L` locked in [`tests/test-plugin-file-size.test.ts`](../../tests/test-plugin-file-size.test.ts) |
| **Legacy CSS (`src/styles.css`)** | 8,433L (watermark 8,451) | **5,649L (watermark 5,649)** (`-2,784L / -33.0%`) | Locked in [`tests/test-architecture-guardrails.test.ts`](../../tests/test-architecture-guardrails.test.ts) |
| **Modular CSS (`src/styles/*`)** | 30 files / 30,147L | **30 files / 30,147L** | Total CSS: 31 files / 35,796L (down from 38,580L) |
| **Automated Test Suites** | 111 `tests/` + 80 pkg + 14 `e2e/` | **114 `tests/` + 81 pkg + 14 `e2e/`** | +4 governance/regression suites (`test-reachability`, `test-plugin-file-size`, `test-rust-hygiene`, `test-wave4-frontend-bridges`) |

---

## 2. Package Dependency DAG (`packages/*`)

Verified cycle-free and boundary-clean by [`tests/test-package-boundaries.test.ts`](../../tests/test-package-boundaries.test.ts):

- **10 Contract Packages** (import only other contract packages):
  `agent`, `commands`, `kernel`, `llm`, `protocol`, `rpc`, `session`, `system-prompt`, `tools`, `ui`
  - `@qianji/protocol` (`packages/protocol/src/utils.ts`): single cross-plane home for `isRecord`, `MAX_WIDGET_ID_LEN`, strict/lenient `normalizeWidgetId`, `errorMessage`, plus modular `self-guard` (`self-guard.ts`, `self-guard-shell.ts`, `self-guard-matchers.ts`) with zero Node type leakage in `plugin-types/`.
  - `@qianji/kernel` (`packages/kernel/src/index.ts`, `atomic-fs.ts`): single Host-contract home for `bindCallerEffect` and race-safe `writeFileAtomic` / `writeJsonAtomic` (PID + monotonic sequence counter + `mkdirSync` + `.tmp` error cleanup).
- **1 Loop Package** (`@qianji/host`-only import boundary; mounted as overridable builtin `id: "agent-loop"` per [ADR 0023](../adr/0023-frontend-microkernel-and-core-pluginization.md) §6):
  `agent-loop` (6 files, 1,439L)
- **1 Test-Only Package**: `testkit`
- **25 Feature / Implementation Packages** (contracts only, plus the horizontal edges listed with their reason in `IMPLEMENTATION_EDGES`: `bot -> browser`/`mcp`/`schedule`/`tool-bash`, `memory -> permissions`, `session-search-fts -> session-jsonl`, `swarm -> pricing`, `swarm -> subagents`):
  `bot` (Bot Companion: its agent loop, connectors, remote computer and `bot.*` RPC), `browser` (modularized `driver.ts` + `cdp-client.ts` + `page-helpers.ts`), `checkpoints`, `computer`, `hooks`, `intelligent-ui`, `llm-anthropic`, `llm-google`, `llm-openai-compat`, `llm-openai-responses`, `mcp` (`index.ts` + `rpc-methods.ts`), `memory`, `permissions`, `plan`, `pricing`, `prompt-context`, `schedule`, `session-jsonl`, `session-search-fts`, `subagents`, `swarm`, `tool-bash`, `tool-fs`, `tool-guards`, `tool-output`.
- **1 Composition Root (`packages/host`)**: 119 `src/*.ts` files (33,728L), hosting isolated Agent (`/rpc`, `/plugins`) and Bot Companion (`/bot-rpc`, `/bot-plugins`, `/bot-ui-sandbox`) Cordis runtimes with `host-env.ts`, shared `createMcpHostPlugin`/`fileRevision`/`createPluginSkillsResolver`, and modularized `plugin-manager.ts` (`plugin-runtime-state.ts`, `plugin-reconciler.ts`, `plugin-scopes.ts`), `client-bundles.ts` (`client-bundle-css.ts`, `client-bundle-compiler.ts`), and `plugin-dev-tools.ts` (`plugin-dev-actions.ts`).
- **Renderer Import Rule** ([ADR 0005](../adr/0005-repository-layout.md)): `src/` imports only `@qianji/protocol` from `packages/*` plus local client contract aliases (`@qianji/client`, `@qianji/client-slots`, `@qianji/client-store`, `@qianji/client-primitives`).

---

## 3. Canonical State Ownership & Communication Architecture

| Layer | Authoritative Store / Medium | Canonical Owners | Post-Governance Invariants |
|---|---|---|---|
| **Desktop Shell** | `settings.json` (`AppSettings`), DPAPI `secrets.dat`, `projects.json` | `src-tauri/src/config.rs` (`+ config/storage.rs`), `secret_store.rs`, `commands/project.rs` | Tri-end `AppSettings` parity verified against `DEFAULT_APP_SETTINGS` (`@qianji/protocol` -> `src/types.ts`); all 63 `#[tauri::command]` wire names preserved 1:1; explicit Rust imports (0 `use crate::*;`). |
| **JSON-RPC shapes** | Params and result of every Host method, payload of every notification | `packages/protocol/src` (`rpc-method-map.ts` composes the per-domain `*RpcMethodMap`s; `rpc-notification-map.ts`) | `ctx.rpc.method` / `broadcast` and the renderer's `call` / `onNotification` are type-checked against them; `tests/test-rpc-method-map.test.ts` ([ADR 0027](../adr/0027-retire-compatibility-layers.md)). |
| **Harness Host (Agent)** | JSONL sessions, SQLite FTS, `harness.json`, `providers.json`, `plugin-store` | `packages/session-jsonl`, `packages/session-search-fts`, `packages/host/src/*` | All sync atomic persistence routed through `@qianji/kernel` (`writeFileAtomic` / `writeJsonAtomic`); every Host RPC module, feature package, and bundled plugin validates params & maps errors through `@qianji/rpc` (`packages/rpc/src/params.ts`, [ADR 0026](../adr/0026-canonical-implementation-ledger.md)). |
| **Harness Host (Bot)** | `<dataDir>/bot/state.json`, `bot/harness.json` | `packages/bot/src/store*.ts`, `packages/host/src/bot-host.ts`, `packages/bot/src/connectors/oauth-shared.ts` | Isolated Bot Cordis runtime in `@qianji/bot`; OAuth connectors share canonical PKCE/loopback/HTML/retry primitives in `oauth-shared.ts`. |
| **Renderer Core Store** | Unified `src/store/` (12 files, all `<= 449L`; `src/stores/` removed) | `src/store/index.ts` (`useAppStore`), `runtime.ts` + `runtimeConfigActions.ts`, `workbenchStore.ts` + `workbenchFileBuffers.ts`, `workbenchLayoutStore.ts`, `intelligentUiStore.ts`, `context.ts`, `sessions.ts`, `transcript.ts`, `ui.ts`, `types.ts` | Zero split store directories; `src/store/selectors.ts` dead file removed; all files within 500L budget. |
| **Renderer Plugin Stores** | 5 plugin-local stores | `botStore.ts`, `botScheduleStore.ts`, `computerStudioStore.ts`, `live2dDirectorStore.ts`, `swarmStore.ts` | Scoped inside `src/builtin-plugins/{bot-mode,swarm}` (views load on demand, `test-lazy-builtin-plugins`). |
| **Renderer Service Mesh** | 11 Cordis frontend services + `@qianji/client-slots` | `src/kernel/services/*` (`navigationService` + `navigationTypes`, `workspaceService` + `workspaceHelpers`, `workbenchService`, `composerService`, `sessionService`, etc.), `src/lib/storageKeys.ts` | **Zero `new CustomEvent(...)` in `src/`** (16 intra-frontend channels replaced with typed Cordis service bridges; only the 1 native Rust tray listener `qianji:set-shell-mode` remains in `navigationTypes.ts:160`); single `rewindController.bindTextBridge`; centralized `STORAGE_KEYS`. |
| **Renderer Query Cache** | TanStack Query (`src/lib/queries.ts`) | **11** strictly live query keys (pruned from 24) | `workspaceEditors` routed through `queryKeys.workspaceEditors()` -> `workspaceService`. |

---

## 4. Deep-Module Decomposition Map (Across All Three Planes)

- **Desktop Shell (`src-tauri/src/` — 8 monoliths split into cohesive Rust 2021 submodules, all `<= 600L`)**:
  - `computer.rs` -> `computer/{capture, window, uia, input}.rs` (`#[cfg(windows)]`)
  - `commands/desktop.rs` -> `commands/desktop/{editor_catalog, editors, launchers}.rs`
  - `commands/git.rs` -> `commands/git/{snapshot, mutations, checkpoints}.rs`
  - `commands/pull_request.rs` -> `commands/worktrees.rs` (the uncalled pull request commands were deleted, R2-75)
  - `desktop_log.rs` -> `desktop_log/{crash, lifecycle, redact}.rs`
  - `config.rs` -> `config.rs` (retains `pub(crate) struct AppSettings`) + `config/storage.rs`
  - `webview_guard.rs` -> `webview_guard/policy.rs`
  - `commands/commit.rs` -> `commands/commit/prompt.rs`
- **Harness Host & Protocol (`packages/*` — 6 monoliths split, all `<= 491L`, 0 ceilings)**:
  - `packages/host/src/plugin-manager.ts` -> `plugin-runtime-state.ts`, `plugin-reconciler.ts`, `plugin-scopes.ts`
  - `packages/protocol/src/self-guard.ts` -> `self-guard-shell.ts`, `self-guard-matchers.ts`
  - `packages/browser/src/driver.ts` -> `cdp-client.ts`, `page-helpers.ts`
  - `packages/host/src/client-bundles.ts` -> `client-bundle-css.ts`, `client-bundle-compiler.ts`
  - `packages/mcp/src/index.ts` -> `rpc-methods.ts`
  - `packages/host/src/plugin-dev-tools.ts` -> `plugin-dev-actions.ts`
- **Renderer (`src/` — 7 monoliths split, all `<= 500L`, 0 ceilings, 0 unreachable files)**:
  - `src/lib/harnessRuntime.ts` -> `harnessTransport.ts`, `harnessSessionStream.ts`, `harnessRewind.ts`
  - `src/components/SideChatPanel.tsx` -> `src/components/side-chat/{useSideChatSession, sideChatRuntime, sideChatHelpers}.ts`
  - `src/store/runtime.ts` -> `runtimeConfigActions.ts`
  - `src/lib/clientPluginRuntime.ts` -> `clientPluginLoader.ts`
  - `src/store/workbenchStore.ts` -> `workbenchFileBuffers.ts`
  - `src/lib/intelligentUi.ts` -> `intelligentUiSpec.ts`
  - `src/components/ModelPicker.tsx` -> `src/components/models/{ModelPickerMenu, ThinkingLevelMenu}.tsx`
  - `src/main.tsx` (`458L -> 39L`) -> dynamically imports `src/dev/devFixtures.ts` under `import.meta.env.DEV`
- **Bundled Plugins (`plugins/` — 9 monoliths split across 6 plugins, all 51 files `<= 475L`)**:
  - `smart-rewind/client.tsx` -> `store.ts`, `styles.ts`, `banner.tsx`, `dialog.tsx`
  - `goal-tracker/{host.ts, client.tsx}` -> `model.ts`, `engine.ts`, `tools.ts`, `styles.ts`
  - `session-usage/{client.tsx, host.ts}` -> `formatters.ts`, `store.ts`, `styles.ts`, `popover.tsx`, `metrics.ts`, `inspector.ts`
  - `observability/{host.ts, log-parser.ts}` -> `exporter.ts`, `commands.ts`, `log-files.ts`, `line-parsers.ts`
  - `permission/host.ts` -> `grants-store.ts`, `request-tool.ts`
  - `question/client.tsx` -> `approval-card.tsx`

---

## 5. Environment Variables

Settings the user changes live in `settings.json` / `harness.json` and the OS keychain. These variables are for the build, the process boundary and development; `tests/test-env-vars-documented.test.ts` fails on one that is listed neither here nor in [`.env.example`](../../.env.example).

| Variable | Read by | Purpose |
|---|---|---|
| `QIANJI_HARNESS_TOKEN` | Host | JSON-RPC bearer token the desktop shell hands the Host |
| `QIANJI_CONNECTOR_ENTRY` | Bot connector child | Internal file URL set by the Host for one [connector process](../research/2026-12-12-wave4.md). The Host ignores any value in the user's environment. |
| `QIANJI_COMPUTER_HELPER` | Host | Path of the native computer-use helper, when `harness.json` does not give one |
| `QIANJI_EXECUTION_NODE_KEY` | `qianji-harness gateway` | API key a remote execution node requires ([`EXECUTION_NODE.md`](../EXECUTION_NODE.md)) |
| `QIANJI_BUNDLED_PLUGINS_DIR`, `QIANJI_BUNDLED_SKILLS_DIR`, `QIANJI_PLUGIN_TYPES_DIR` | Host | Override where the shipped plugins, skills and plugin type declarations are found |
| `QIANJI_GITHUB_API_BASE`, `QIANJI_GMAIL_API_BASE`, `QIANJI_CALENDAR_API_BASE`, `QIANJI_DRIVE_API_BASE` | Bot connectors | Point a connector at a proxy or a test server |
| `QIANJI_{GITHUB,GOOGLE}_OAUTH_{CLIENT_ID,CLIENT_SECRET,BROKER_URL}` | Bot connectors, host build | OAuth app, from the environment or `.env.local`, or baked in at build time (see `.env.example`) |
| `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_WORKSPACE_CLI_CLIENT_ID`, `GOOGLE_WORKSPACE_CLI_CLIENT_SECRET` | Bot connectors | Accepted aliases, used when the `QIANJI_` name is unset |

---

## 6. Mechanical Guardrails & Preserved Compatibility Boundaries

### Active Automated Guardrails
1. **Renderer AST Reachability** ([`tests/test-reachability.test.ts`](../../tests/test-reachability.test.ts)): 0 unreachable non-ambient `.ts`/`.tsx` files under `src/` from `src/main.tsx` + `src/dev/tauriStub.ts`.
2. **Source File Size Ratchet** ([`tests/test-file-size-ratchet.test.ts`](../../tests/test-file-size-ratchet.test.ts)): `OVERSIZED_CEILINGS = {}` locked permanently empty; every file under `src/` and `packages/*/src/` `<= 500L`.
3. **Bundled Plugin Size Guardrail** ([`tests/test-plugin-file-size.test.ts`](../../tests/test-plugin-file-size.test.ts)): every file under `plugins/` `<= 500L` (zero exceptions).
4. **Rust Shell Hygiene** ([`tests/test-rust-hygiene.test.ts`](../../tests/test-rust-hygiene.test.ts)): 0 `use crate::*;`, 0 non-test crate-root globs in `lib.rs`, every `src-tauri/src/**/*.rs` file `<= 600L`.
5. **Strict ESLint & Boundary Gates** ([`eslint.config.js`](../../eslint.config.js), [`tests/test-package-boundaries.test.ts`](../../tests/test-package-boundaries.test.ts), [`tests/test-architecture-guardrails.test.ts`](../../tests/test-architecture-guardrails.test.ts)): `@typescript-eslint/no-explicit-any: "error"`, `no-console: "error"`, raw slot `.render()` banned across `src/App.tsx`, `src/components/**`, and `src/builtin-plugins/**`, `LEGACY_STYLES_WATERMARK = 5649`, ADR 0005/0023 import boundaries, and tri-end `AppSettings` parity ([`tests/test-appsettings-alignment.test.ts`](../../tests/test-appsettings-alignment.test.ts)).
6. **CI Coverage** ([`.github/workflows/ci.yml`](../../.github/workflows/ci.yml), [`.github/workflows/secret-scan.yml`](../../.github/workflows/secret-scan.yml)): runs on `push` to `[master, develop]` and `pull_request` with 40-char commit SHA pins.

### Preserved External Plugin & Desktop Contracts (Verified Intact)
All public compatibility guarantees remain 100% preserved and tracked in [PENDING_DECISIONS.md](PENDING_DECISIONS.md):
- `dsh-better-sidebar` shim, mapped onto the `workbench.*` slots (`ctx.contributions` was removed, ADR 0027)
- Safe Mode (`Ctrl+Shift+Alt+R` / `--safe-mode`), slot Abdication, and overridable backend `agent-loop`
- All `.pid-*` legacy CSS selectors (PD-07)
