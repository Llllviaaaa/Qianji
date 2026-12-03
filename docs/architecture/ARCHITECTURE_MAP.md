# Qianji Architecture Map & Day-1 Entropy Audit

> **Baseline Commit**: `71f6e8d4eabb7808ae22afdba838c06ec3dc95db` (`origin/master`, branched from `origin/main` on 2026-12-03)
> **Governing ADRs**: [ADR 0005](../adr/0005-repository-layout.md), [ADR 0016](../adr/0016-dynamic-plugins-and-hmr.md), [ADR 0017](../adr/0017-plugin-trust-model.md), [ADR 0023](../adr/0023-frontend-microkernel-and-core-pluginization.md), [ADR 0024](../adr/0024-agent-loop-v2-architecture.md), [ADR 0025](../adr/0025-architecture-entropy-governance.md)
> **Companion Ledgers**: [TASK_POOL.md](TASK_POOL.md) · [ENTROPY_REDUCTION_PROGRESS.md](ENTROPY_REDUCTION_PROGRESS.md) · [PENDING_DECISIONS.md](PENDING_DECISIONS.md)

---

## 1. Three-Plane Architecture & Verified Codebase Footprint

Qianji runs across three strictly isolated execution planes that do not share memory or module graphs (enforced by [`eslint.config.js`](../../eslint.config.js) and [`tests/test-package-boundaries.test.ts`](../../tests/test-package-boundaries.test.ts)):

```mermaid
flowchart LR
  subgraph Shell["Plane 1: Desktop Shell (src-tauri/)"]
    Tauri["Tauri 2 Rust Process\n23 .rs files / 11,133 LOC\n63 #[tauri::command]"]
    TauriStore["settings.json + DPAPI secrets.dat\nprojects.json + PTY + WebView2 Guard"]
  end

  subgraph Host["Plane 2: Harness Host (packages/*)"]
    AgentHost["Agent Cordis Host\n/rpc, /plugins"]
    BotHost["Bot Companion Cordis Host\n/bot-rpc, /bot-plugins, /bot-ui-sandbox\n(60 files / 19,569 LOC)"]
    HostPkgs["37 Workspace Packages\n242 src/*.ts / 66,252 LOC\n80 test/*.ts / 20,606 LOC"]
  end

  subgraph Renderer["Plane 3: React 19 Renderer (src/)"]
    Microkernel["Microkernel Shell (src/App.tsx 54L)\n46 Core Slots · 11 Domain Services\n17 Public Primitives"]
    Builtins["15 Built-in Client Plugins\nsrc/builtin-plugins/* (8 Core + 7 Feature)"]
    Bundled["12 Bundled Plugins\nplugins/* (30 files / 13,318 LOC)"]
  end

  Renderer -- "Tauri IPC (invoke)" --> Shell
  Renderer -- "JSON-RPC / WebSocket\n(qianji.v1)" --> Host
  Shell -- "stdin desktop settings\n+ process lifecycle" --> Host
```

### Plane Breakdown

| Plane | Directory | Files | Physical LOC | Primary Ownership |
|---|---|---:|---:|---|
| **Desktop Shell** | `src-tauri/src/` | 23 `.rs` | 11,133 | Native windows/tray, WebView2 crash guard (`webview_guard.rs` 674L), DPAPI `secrets.dat` (`secret_store.rs` 112L), `settings.json` (`config.rs` 734L), PTY terminal (`terminal.rs` 578L), Git/FS/desktop launchers (`commands/*`), desktop logs (`desktop_log.rs` 833L), Windows computer-use (`computer.rs` 1,627L) |
| **Harness Host** | `packages/*/src/` | 242 `.ts` (37 pkgs) | 66,252 | Dual isolated Cordis hosts (`packages/host`: 112 files / 33,736L = 50.9% of Host), Agent Loop V2, sessions/FTS, LLM adapters/failover, MCP, tools, subagents, swarm, Bot companion runtime (`packages/host/src/bot/`: 60 files / 19,569L) |
| **Host Tests** | `packages/*/test/` | 80 `.ts` | 20,606 | Package-level unit & integration suites |
| **Renderer TS/TSX** | `src/` | 476 (471 non-`.d.ts`) | 116,546 | Microkernel (`src/App.tsx` 54L, `src/kernel/`, `src/sdk/`), 15 built-in client plugins (`src/builtin-plugins/`), host-internal UI & adapters (`src/components/`, `src/lib/`, `src/store/`, `src/stores/`) |
| **Renderer CSS** | `src/styles*` | 31 `.css` | 38,580 | `@layer theme, base (300L), plugin-ui, legacy (src/styles.css 8,433L / watermark 8,451), skin (10,395L), components (19,363L), plugin-skin, utilities` (`index.css` 89L) |
| **Bundled Plugins** | `plugins/` | 30 `.ts`/`.tsx` (12 dirs) | 13,318 | External-format official plugins (`goal-tracker`, `observability`, `permission`, `question`, `session-usage`, `smart-rewind`, `memory`, `code-review`, `diagram-viewer`, `side-chat`, `web-preview`, etc.) |

---

## 2. Package Dependency DAG (`packages/*`)

Verified against [`tests/test-package-boundaries.test.ts`](../../tests/test-package-boundaries.test.ts):

- **10 Contract Packages** (may import only other contract packages):
  `agent`, `commands`, `kernel`, `llm`, `protocol`, `rpc`, `session`, `system-prompt`, `tools`, `ui`
- **1 Loop Package** (`@qianji/host`-only import boundary; mounted as overridable builtin `id: "agent-loop"` per [ADR 0023](../adr/0023-frontend-microkernel-and-core-pluginization.md) §6):
  `agent-loop` (6 files, 1,439L)
- **1 Test-Only Package** (`test/` only):
  `testkit`
- **24 Feature / Implementation Packages** (contracts only, plus 4 explicit `IMPLEMENTATION_EDGES`):
  `browser`, `checkpoints`, `computer`, `hooks`, `intelligent-ui`, `llm-anthropic`, `llm-google`, `llm-openai-compat`, `llm-openai-responses`, `mcp`, `memory`, `permissions`, `plan`, `pricing`, `prompt-context`, `schedule`, `session-jsonl`, `session-search-fts`, `subagents`, `swarm`, `tool-bash`, `tool-fs`, `tool-guards`, `tool-output`
  - Allowed horizontal edges (`IMPLEMENTATION_EDGES`):
    1. `memory -> permissions`
    2. `session-search-fts -> session-jsonl`
    3. `swarm -> pricing`
    4. `swarm -> subagents`
- **1 Composition Root**:
  `packages/host` (112 `src/*.ts` files, 33,736L — hosts both the Agent Cordis runtime and the Bot Companion Cordis runtime in one sidecar process).
- **Renderer Import Rule** ([ADR 0005](../adr/0005-repository-layout.md)):
  `src/` may only import `@qianji/protocol` from `packages/*` plus frontend-local client contract aliases (`@qianji/client`, `@qianji/client-slots`, `@qianji/client-store`, `@qianji/client-primitives`). `src/builtin-plugins/*` are mechanically held to external-plugin parity by [`eslint.config.js`](../../eslint.config.js).

---

## 3. State Ownership & Communication Map

| Layer | Authoritative Store / Medium | Owners & Paths | Known Entropy / Drift |
|---|---|---|---|
| **Desktop Shell** | `settings.json` (`AppSettings`), DPAPI `secrets.dat`, `projects.json` | `src-tauri/src/config.rs`, `secret_store.rs`, `commands/project.rs` | Synced to Host via stdin `{"desktop":...}`; React `DEFAULTS` still anchored on dead `src/components/SettingsModal.tsx` instead of `@qianji/protocol`. |
| **Harness Host (Agent)** | JSONL sessions, SQLite FTS, `harness.json`, `providers.json`, `plugin-store` | `packages/session-jsonl`, `packages/session-search-fts`, `packages/host/src/*` | 13+ ad-hoc atomic write helpers across Host and feature packages (some lacking unique tmp suffix or error cleanup). |
| **Harness Host (Bot)** | `<dataDir>/bot/state.json`, `bot/harness.json` | `packages/host/src/bot/store*.ts` (9 files / 3,432L), `bot-host.ts` | Isolated Cordis runtime, but `BotCompanionHarness` (`bot-harness.ts` 425L) maintains a parallel turn loop beside `packages/agent-loop` (tracked in [PENDING_DECISIONS.md](PENDING_DECISIONS.md)). |
| **Renderer Core Stores** | 4 Zustand stores | `src/store/index.ts` (`useAppStore`, 6 slices), `src/stores/workbenchStore.ts`, `src/stores/workbenchLayoutStore.ts`, `src/stores/intelligentUiStore.ts` | Split `src/store/` vs `src/stores/` directories; dead `src/store/selectors.ts` (36L); oversized `runtime.ts` (625L) and `workbenchStore.ts` (561L). |
| **Renderer Plugin Stores** | 5 plugin-local stores | `botStore.ts`, `botScheduleStore.ts`, `computerStudioStore.ts`, `live2dDirectorStore.ts`, `swarmStore.ts` | Scoped to `bot-mode` (91 files / 26,746L) and `swarm` (17 files / 5,328L). |
| **Renderer Service Mesh** | 11 Cordis frontend services + `slots` / `styles` | `src/kernel/services/*`, `src/kernel/slots/*`, `src/sdk/*` | Bypassed by 16 untyped `window` `CustomEvent("qianji:*")` channels and ~18 duplicated `localStorage`/`sessionStorage` keys. |
| **Renderer Query Cache** | TanStack Query (`src/lib/queries.ts`) | 24 query keys defined | Only 12/24 live (8 completely unused + 4 used solely by dead monoliths); `useMicrokernelBootstrap.ts` fetches `workspaceEditors` via raw `useState`/`useEffect` instead of `queryKeys.workspaceEditors`. |

---

## 4. Tech Stack & Extension Surface Inventory

- **Frontend**: React 19, Vite 7, Tailwind CSS v4 (`@tailwindcss/vite`), Zustand 5, TanStack Query 5, CodeMirror 6, xterm.js 6, Mermaid 12, PlantUML, PixiJS 7 / Live2D, noVNC, Lucide icons, Motion.
- **Host / Kernel**: TypeScript 5.9, Node >= 22, Bun 1.4.4 (sidecar build), `@deepseek-ai/cordis` 4, `@deepseek-ai/schemastery` 3, TypeBox, `ws`.
- **Desktop Shell**: Tauri 2 (`Cargo.toml`, Rust 1.96.1), `portable-pty`, Windows DPAPI, WebView2 (`webview2-com`), Windows capture/UIAutomation (`#[cfg(windows)]`), GLib-free Windows dependency tree.
- **Testing & Quality**: Vitest 5 (187 test files, 963 tests), Playwright E2E, ESLint 10 (`typescript-eslint` + `react-hooks`), Cargo `fmt`/`clippy`/`test`/`audit`, custom hygiene/link/secret-scan/boundary/file-size-ratchet scripts.
- **Built-in Client Plugins (`src/builtin-plugins/`)**: 15 directories = **8 non-disableable core plugins** + **7 disableable feature plugins** (`code-review`, `web-preview`, `side-chat`, `diagram-viewer`, `intelligent-ui`, `bot-mode`, `swarm`). Four IDs (`code-review`, `diagram-viewer`, `side-chat`, `web-preview`) split host/legacy contributions in `plugins/<id>` and slot panes in `src/builtin-plugins/<id>`.

---

## 5. Twelve-Domain Duplicate Implementation & Spec Deviation Inventory

### Domain 1 — UI Components & Design System
- **Dead Legacy Monoliths (46 genuinely dead files, 8,991 LOC)**: TS-AST reachability from `src/main.tsx` (422/471) + `src/dev/tauriStub.ts` (425/471) shows 46 unreachable `.ts`/`.tsx` files (8,538L), plus 2 files (`src/components/SettingsModal.tsx` 310L, `src/components/settings/settingsNavigation.tsx` 165L) kept artificially reachable solely because `tauriStub.ts` imports `DEFAULTS` from `SettingsModal.tsx` instead of `@qianji/protocol`. (Two unreachable files are barrels: `src/components/ui/index.ts` [17L, keep/wire into primitives] and `src/builtin-plugins/bot-mode/computer-studio/index.ts` [5L, test barrel].)
  - Unreachable clusters: `src/components/shell/*` (12 files), `src/components/Sidebar.tsx` + `src/components/sidebar/*` (11 files), dead workbench views (`BottomWorkbench`, `RightWorkbench`, `TaskSummaryTab`, `WorkbenchPaneBody`, `WorkbenchPaneFrame`, `WorkbenchTopbarControls` — 6 files), `ConversationMessages.tsx`, `HostStatusBanner.tsx`, `WorkspaceTrustBanner.tsx`, `plugins/PluginModeScopePills.tsx`, dead bot-mode OAuth views (`BotGoogleMcpModal.tsx` 248L, `BotGoogleOAuthConfigCard.tsx` 349L), and dead hooks/libs (`useClock`, `usePanelResize`, `claudeCrabSheets`, `diagnostics`, `diffHunks`, `navigationHistory`, `sessionTitle`, `sidebarProjectOrder`, `store/selectors`).
- **Dual-UI `host.*` Factories vs Standalone Fallbacks (~4,500 LOC duplication)**: 13 `src/builtin-plugins/*` views invoke `renderFactory("host.*", ..., { fallback: <FullStandaloneReimpl /> })`. Because `host*Factories` always register on boot, production renders `src/components/*` while parallel fallback views drift. Tracked in [PENDING_DECISIONS.md](PENDING_DECISIONS.md) #4.
- **Duplicated `LegacyContributionHost` (3 copies)**: `core-settings/CoreSettingsShell.tsx:126`, `core-shell/shellHelpers.tsx:150`, `core-workbench/tilingHelpers.ts:332`.
- **CSS Surface**: 38,580L across 31 files (`src/styles.css` 8,433L, `skin-*` 10,395L, `bot-*` 12,235L); `.pid-*` retirement tracked in [PENDING_DECISIONS.md](PENDING_DECISIONS.md) #7.

### Domain 2 — Business Logic & Domain Models
- `packages/host/src/builtin-feature-defs.ts` vs `packages/host/src/bot-builtin-defs.ts` duplicate `mcpHostPlugin`/`botMcpHostPlugin`, `fileRevision()`, and shared registrations.
- `src/main.tsx` (458L) embeds 426 lines of inline DEV fixtures/timers instead of isolating them in `src/dev/devFixtures.ts`.
- `packages/host/src/bot/harness/bot-harness.ts` (425L) maintains a separate agent turn/streaming loop beside `packages/agent-loop` (tracked in [PENDING_DECISIONS.md](PENDING_DECISIONS.md) #6).
- **13 Oversized Files in [`tests/test-file-size-ratchet.test.ts`](../../tests/test-file-size-ratchet.test.ts)** (`OVERSIZED_CEILINGS`):
  `packages/host/src/plugin-manager.ts` (1180/1188), `src/lib/harnessRuntime.ts` (850/858), `packages/protocol/src/self-guard.ts` (849/849), `packages/browser/src/driver.ts` (809/809), `src/components/SideChatPanel.tsx` (789/789), `packages/host/src/client-bundles.ts` (647/657), `src/store/runtime.ts` (625/625), `src/lib/clientPluginRuntime.ts` (612/636), `packages/mcp/src/index.ts` (572/622), `src/stores/workbenchStore.ts` (561/581), `packages/host/src/plugin-dev-tools.ts` (559/561), `src/lib/intelligentUi.ts` (524/533), `src/components/ModelPicker.tsx` (522/522).

### Domain 3 — API Interfaces & Data Contracts
- **81+ RPC methods across 16 `*-rpc.ts` files** lack a canonical parameter validation module: `asObject` duplicated 8× (+ `asParams`, `params`), `reqString` duplicated 6× (+ `requiredString`, `requiredStr`), `rethrowRpcError` duplicated 3× (+ `rethrowBotFileError`, `rethrowComputerError`).
- **11 Uninvoked Rust `#[tauri::command]` handlers** (out of 63): 5 in `pull_request.rs`, 4 in `memory.rs`, 2 in `packages.rs` (tracked in [PENDING_DECISIONS.md](PENDING_DECISIONS.md) #5; preserved until product sign-off).
- Dead `src/lib/diagnostics.ts` (20L) unused by any live renderer path.

### Domain 4 — State Management & Data Flow
- Split store directories (`src/store/` vs `src/stores/`) and dead `src/store/selectors.ts`.
- **16 untyped `window` `CustomEvent("qianji:*")` channels** (`app-quit-request`, `export-markdown-request`, `open-workspace-preferred`, `toggle-terminal-shortcut`, `bot-open-settings`, `set-shell-mode`, `projects-changed`, plus 9 `sidebar-*` events).
- `useMicrokernelBootstrap.ts` (461L) directly orchestrates Zustand stores, Tauri IPC, raw `useState`/`useEffect` for `workspaceEditors`, and 4 `window` listeners.
- Duplicated `localStorage` key strings (`qianji:last-workspace`, `qianji:active-runtime`, `qianji:last-task`, `qianji:workspace-panel-width`) across core plugins and runtime bootstrap.

### Domain 5 — Data Access & Caching
- **13+ ad-hoc atomic file writers** (`writeJsonAtomic` ×3, `writeJsonAtomically` ×1, `writeFileAtomically` ×2, `writeFileAtomic` ×1, `writeAtomic` ×1, `writeAtomicUtf8` ×1, plus inline `renameSync` in 5 files). Several use `${file}.${process.pid}.tmp` without unique counter/nonce (concurrent write race) or fail to unlink temp files on error.
- **TanStack Query drift (`src/lib/queries.ts`)**: 12 of 24 query keys are unused or referenced solely by dead monoliths.

### Domain 6 — Config & Environment Variables
- `AppSettings` tri-end parity passes [`tests/test-appsettings-alignment.test.ts`](../../tests/test-appsettings-alignment.test.ts), but React `DEFAULTS` is anchored in dead `SettingsModal.tsx`.
- Legacy env fallbacks (`PID_HARNESS_TOKEN`, `PID_COMPUTER_HELPER`, `PID_SECRET_`, `ROKBOT_BOX_IMAGE`) are scattered across files; `.env` parsing (`readLocalDotEnvVars`) is duplicated in `github-oauth.ts` and `google-oauth.ts` (deprecation of `PID_*` tracked in [PENDING_DECISIONS.md](PENDING_DECISIONS.md) #3).

### Domain 7 — Error Handling & Retry Mechanisms
- Error stringification fragmented across 5 helpers (`describeError`, 3× `errorText` including a 3-line pass-through in `modelPageHelpers.tsx`, `errorMessage`) plus 5 RPC error rethrow helpers.
- LLM failover (`packages/llm/src/{service,failover}.ts`) and slot abdication / Safe Mode (`src/kernel/slots/abdication.ts`, `src/kernel/runtime/safeMode.ts`) are well-encapsulated with zero duplicate retry engines.

### Domain 8 — Logging & Observability
- Three-plane logging (`desktop_log.rs` 833L, `packages/host/src/log-file.ts` 106L, `src/lib/crashLogger.ts` 245L, `plugins/observability/` 9 files / 3,527L) is cohesive, but `plugins/observability/{host.ts (987L), log-parser.ts (944L)}` exceed 500L outside the ratchet and `desktop_log.rs` mixes panic hooks, crash forensics, rotation, and redaction.

### Domain 9 — Permissions & Auth
- `packages/protocol/src/self-guard.ts` (849L) embeds a full shell AST/command guard monolith inside `@qianji/protocol`.
- Bot OAuth connectors (`github-oauth.ts`, `github-device-flow.ts`, `google-oauth.ts`, `mcp-oauth.ts`, 1,520L total) duplicate `base64Url` (4×), `escapeHtml` (3× + 1× in `bot-feed-edition.ts`), `readLocalDotEnvVars` (2×), PKCE generation, and loopback HTTP callback handling.
- `packages/permissions`, `webview_guard.rs`, and [ADR 0017](../adr/0017-plugin-trust-model.md) trust model are clean and consistent.

### Domain 10 — Naming, Directory Structure & Module Boundaries
- `src-tauri/src/lib.rs` glob-prelude (`use crate::*;` across **9 of 23 `.rs` files**: `lib.rs`, `config.rs`, `platform.rs`, `commands/{commit,desktop,packages,pull_request,settings,workspace}.rs`) obscures real cross-module dependencies.
- Docstring/index drift: `docs/adr/README.md` omitted ADR 0024 (fixed in Wave 1); `src/kernel/runtime/registerDefaultBuiltinPlugins.ts` docstring says `"13 (8+5)"` instead of `15 (8+7)`.
- [`eslint.config.js`](../../eslint.config.js) raw `.render()` ban omits `src/builtin-plugins/**`.

### Domain 11 — Shared Utilities & Public Infrastructure
- `isRecord` / `isObjectRecord` / `isObject`: **17 copies** across repo.
- `bindCallerEffect`: **3 byte-for-byte copies** across contract packages (`packages/commands`, `packages/system-prompt`, `packages/tools`).
- `normalizeWidgetId`: **3 copies** (`src/builtin-plugins/intelligent-ui/artifactParser.ts`, `src/lib/intelligentUi.ts`, `packages/intelligent-ui/src/core.ts` — note throw vs fallback semantics).
- `LegacyContributionHost`: **3 copies** across built-in core plugins.
- Pass-through/dead shims: `src/lib/redact.ts` (2L), `src/lib/clientPluginStyles.ts` (22L), `modelPageHelpers.tsx` `errorText` (3L), `src/lib/claudeCrabSheets.ts` (5L dead).

### Domain 12 — Tests, Build & Developer Toolchain
- ESLint across 974 files reports **0 errors, 0 warnings** (0 active warnings for `@typescript-eslint/no-explicit-any` and `no-console`, only 14 `eslint-disable` comments repo-wide) — ready to promote both rules to `"error"`.
- **10 test suites** still import or assert against dead monolith components (`test-architecture-guardrails`, `test-claude-workbench`, `test-plugin-extension-points`, `test-mcp-and-skills-pages`, `test-sidebar-and-frontend-hardening`, `test-sidebar-project-order`, `test-diff-hunks`, `test-navigation-history`, `test-session-title`, `test-appsettings-alignment`).
- [`tests/test-file-size-ratchet.test.ts`](../../tests/test-file-size-ratchet.test.ts) does not yet cover `plugins/` (9 files > 500L, max 1,434L) or `src-tauri/src/` (9 files > 500L, max 1,627L).
- **Windows Vitest concurrency note (discovered in Wave 0)**: 7 suites independently invoke `generatePluginTypes` + `tsc --noEmit` in parallel; under default full-core workers on Windows they can hit the 60s timeout (`--maxWorkers=2` passes 100%). Sharing or caching generated `plugin-types` in tests is tracked for Wave 7.
- `.github/workflows/ci.yml` and `.github/workflows/secret-scan.yml` triggered `push.branches: [main]` only — extended to `[main, master]` in Wave 1.
