# Pending Product & Breaking Architecture Decisions

> **Policy ([ADR 0025](../adr/0025-architecture-entropy-governance.md))**: Public compatibility guarantees promised by [ADR 0023](../adr/0023-frontend-microkernel-and-core-pluginization.md) and [`docs/adr/README.md`](../adr/README.md), user-facing features with unconfirmed retirement status, and major structural splits are **never** broken opportunistically during entropy reduction. Every item below is explicitly deferred pending product sign-off and (where breaking) a superseding ADR + deprecation window.

---

## Open Decisions

### PD-01: External Plugin `@pid/*` Aliases & `pid` Manifest Key
- **Location**: `packages/host/src/plugin-bridge.ts`, `src/lib/clientPluginBootstrap.ts`, `packages/host/src/plugin-methods.ts`, `scripts/generate-plugin-types.mjs`
- **Why Deferred**: [`docs/adr/README.md`](../adr/README.md) explicitly promises backward compatibility for external plugins migrated from `~/.pid/plugins` importing `@pid/*` or declaring `"pid"` in `package.json`.
- **Decision Needed**: Confirm target major/minor version for deprecation warnings and final sunset date before removing the `@pid/*` mapping and `pid` manifest fallback.

### PD-02: Legacy `ctx.contributions` (22 Methods) & `dsh-better-sidebar` / `ctx.betterSidebar` Shim
- **Location**: `src/sdk/contributions.ts`, `src/kernel/slots/contributionMirror.ts`, `packages/host/src/client-bundles.ts`, `plugins/*`
- **Why Deferred**: [ADR 0023](../adr/0023-frontend-microkernel-and-core-pluginization.md) §2.6 guarantees 100% backward compatibility for plugins using `ctx.contributions` and `dsh-better-sidebar`.
- **Decision Needed**: Confirm whether to keep the mirror indefinitely as a stable compatibility layer or schedule migration of all bundled plugins (`plugins/*`) to `ctx.slots` followed by a formal deprecation timeline.

### PD-03: Legacy Environment Variable & Workspace Path Fallbacks (`PID_*`, `<workspace>/.pid/`)
- **Location**: `PID_HARNESS_TOKEN`, `PID_COMPUTER_HELPER` (read only in [`packages/host/src/host-env.ts`](../../packages/host/src/host-env.ts) since round 2, [ADR 0026](../adr/0026-canonical-implementation-ledger.md)), `PID_SECRET_` (`packages/tool-bash/src/sandbox.ts`), `PIDESKTOP_*` constants, `<workspace>/.pid/` directory reading.
- **Why Deferred**: Documented as active fallbacks in [`docs/adr/README.md`](../adr/README.md); silent removal could break existing user scripts, workspaces, and CI setups.
- **Decision Needed**: Approve sunset release version and one-time startup deprecation logging before removal.

### PD-04: Dual-UI `host.*` Factories vs `src/builtin-plugins/*` Standalone Fallbacks (~4,500 LOC)
- **Location**: 13 views under `src/builtin-plugins/*` calling `renderFactory("host.*", ..., { fallback: <FullStandaloneReimpl /> })` (e.g., `code-review/ReviewDiffTabFallback` vs `components/workbench/ReviewDiffTab.tsx`; `web-preview/BrowserPreviewTabFallback` vs `BrowserPreviewTab.tsx`; `diagram-viewer/DiagramBlock.tsx` vs `components/DiagramBlock.tsx`; `intelligent-ui/artifactParser.ts` vs `lib/intelligentUi.ts`; `CoreTerminalPane`, `CoreCodeWorkspacePane`, `CoreMessageItem`, `CoreComposerInput`, `SideChatTab`) alongside `src/kernel/primitives/host*Factories.tsx`.
- **Wave 4 Concrete Parity Audit (`SideChatPanel` vs `src/builtin-plugins/side-chat/SideChatTab.tsx`)**:
  - In Wave 4 (PR `#215`), `SideChatPanel.tsx` was decomposed below 500L (`789L -> 215L` + `src/components/side-chat/*`) rather than prematurely retired into `<SessionArea>` because `SideChatPanel` carries production capabilities not yet implemented in `side-chat/SideChatTab.tsx` / `sessionHandle.ts`:
    1. **`ExtensionDialog` (`ui-request` approvals + `notify` toasts)**: currently dropped by `sessionHandle.ts`.
    2. **`expired` runtime phase handling**: explicit expired-session recovery state.
    3. **Automatic parent-turn re-fork & `"主对话已有新进展"` sync banner**: tracks parent session advancement and offers one-click sync.
    4. **Same-path fork guard + `agent.bindSession` lifecycle** and **`/clear` / `/compact` command handling**.
    5. **`Composer.tsx` coupling**: `Composer.tsx` is still referenced by [`AGENTS.md`](../../AGENTS.md) §3.3, [`tests/test-architecture-guardrails.test.ts`](../../tests/test-architecture-guardrails.test.ts), [`eslint.config.js`](../../eslint.config.js), and 3 test suites.
- **Why Deferred**: Removing either side changes the production UI execution model or test fallback contract, and requires closing the concrete feature parity gaps above first.
- **Options**:
  - **Option A**: Port the 4 missing session/UI features into `sessionHandle.ts` & `src/builtin-plugins/*` standalone UIs to reach 100% parity, then retire `host*Factories`, `SideChatPanel`, `Composer.tsx`, and legacy `src/components/*` views.
  - **Option B**: Strip dormant standalone fallback re-implementations down to minimal lightweight fallbacks until full plugin parity migration is funded.

### PD-05: 12 Uninvoked Rust `#[tauri::command]` Handlers
- **Guard**: [`tests/test-rpc-contract.test.ts`](../../tests/test-rpc-contract.test.ts) lists exactly these, so the set cannot grow unnoticed.
- **Location**:
  - `src-tauri/src/lib.rs` (1 command): `is_safe_mode` (the renderer reads the injected `window.__QIANJI_SAFE_MODE__` instead)
  - `src-tauri/src/commands/pull_request.rs` (5 commands): `list_pull_requests`, `checkout_pull_request`, `pull_request_draft_prompt`, `create_pull_request`, `get_pull_request_detail`
  - `src-tauri/src/commands/memory.rs` (4 commands): `get_local_memory` (stub-only), `set_local_memory`, `export_local_memory`, `delete_local_memory`
  - `src-tauri/src/commands/packages.rs` (2 commands): `open_appearance_directory`, `install_appearance_extension`
- **Why Deferred**: Unknown whether desktop PR management, local-memory Tauri commands, or appearance extension installation are upcoming roadmap features, external plugin IPC targets, or retired capabilities. Wave 6 (PR `#209`) preserved all 63/63 command wire names and registration order identically.
- **Decision Needed**: Confirm keep (roadmap/API contract) vs retire for each command group.

### PD-06: `packages/host/src/bot/` (60+ Files, ~19.6k LOC) & `BotCompanionHarness` Extraction
- **Location**: `packages/host/src/bot/` (~58% of `packages/host` LOC) and `packages/host/src/bot/harness/bot-harness.ts` (425L).
- **Why Deferred**: Extracting Bot into a dedicated `@qianji/bot` workspace package and unifying turn-execution primitives with `packages/agent-loop` is a significant package-topology change affecting build packaging (`prepare-harness-host.mjs`) and dual-harness isolation tests.
- **Decision Needed**: Confirm whether Bot remains co-located inside `@qianji/host` or should be extracted into `@qianji/bot` in a follow-up initiative.

### PD-07: Legacy CSS Retirement & `.pid-*` Class Prefix Compatibility
- **Location**: `src/styles.css` (pruned `8,433L -> 5,649L` in Wave 7B-CSS / PR `#214`, `@layer legacy`) and `src/styles/skin-*.css` (10,395L, `@layer skin`).
- **Why Deferred**: Third-party `global-skin` plugins ([ADR 0023](../adr/0023-frontend-microkernel-and-core-pluginization.md)) may target existing `.pid-*` selectors; Wave 7B-CSS preserved 100% of `.pid-*` rules and all live-subject rules while deleting only provably orphaned pre-ADR-0023 monolith selectors.
- **Decision Needed**: Define selector stability policy for `global-skin` plugins (CSS custom property tokens `--qj-*` only vs class-name stability guarantees) before retiring `.pid-*` or remaining `@layer legacy` rules.

### PD-08: `window.__qianjiDiagramComponent` Global Bridge
- **Location**: `src/lib/clientPluginBootstrap.ts` -> `plugins/diagram-viewer/client.tsx`.
- **Why Deferred**: Bundled `diagram-viewer` currently consumes this window global; external diagram plugins could also rely on it if treated as public.
- **Decision Needed**: Confirm migrating `plugins/diagram-viewer` to a typed `@qianji/client-slots` factory/component export and whether `window.__qianjiDiagramComponent` can be deprecated afterward.

### PD-09: Heavy Built-in Feature Plugins Bundle Splitting (`bot-mode` & `swarm`)
- **Location**: `src/builtin-plugins/bot-mode/` (bundling PixiJS, Live2D, noVNC) and `src/builtin-plugins/swarm/`.
- **Why Deferred**: Converting built-in feature plugins to `React.lazy` async chunks changes startup/chunk loading semantics and test mocking behavior, though it could significantly shrink initial renderer bundle parse time.
- **Decision Needed**: Confirm whether to lazy-load heavy disableable built-in plugins (`bot-mode`, `swarm`) via dynamic `import()` chunks in Vite.

### PD-11: Divergent Bot Calendar Day-Digest Rules (ICS vs REST/MCP)
- **Location**: `summarizeCalendarDay` (canonical for Google Calendar REST and MCP accounts, [`calendar-connector.ts`](../../packages/host/src/bot/connectors/calendar-connector.ts)) vs `parseIcsText` (ICS subscriptions, same file).
- **Divergence**: REST/MCP count free blocks of `>= 30 min` between `09:00–18:00` and record conflicts symmetrically on both events; ICS counts free blocks of `>= 60 min` between `09:00–19:00` and records `conflictWith` only on the later event.
- **Why Deferred**: The proactive Bot briefing quotes these numbers to users; picking one rule set changes user-visible output for one account type ([ADR 0026](../adr/0026-canonical-implementation-ledger.md) §4).
- **Decision Needed**: Choose one working-hours window, free-block threshold, and conflict symmetry for every calendar source, then route ICS through `summarizeCalendarDay`.

### PD-12: Typed JSON-RPC Method Map (`@qianji/protocol`)
- **Location**: ~117 `ctx.rpc.method("<name>", (params: unknown) => ...)` registrations across `packages/*` and `plugins/*`, consumed by string name from `src/lib/*` clients.
- **Why Deferred**: A `RpcMethodMap { [method]: { params; result } }` with typed `ctx.rpc.method` / client `call` would make request/response drift a compile error, but it touches every Host plugin and the public plugin SDK (`plugin-types/`), so it needs its own ADR and a staged migration (declaration merging per package).
- **Decision Needed**: Approve the typed method map as a contract change and its staged rollout order.

### PD-13: Publish Shared UI Helpers in the Client SDK
- **Location**: two lists in `tests/test-canonical-implementations.test.ts`, both enforced: the renderer entries of `KNOWN_CLONES` (identical copies: pane tiling, two components shared by sibling plugins, the approval-card focus check) and the `PD-13` entries of `PARALLEL_NAMES` (same name, bodies that differ). Also the dismiss effects of `TASK_POOL.md` R2-9. Every affected pair is listed in [SIMILARITY_REVIEW.md](SIMILARITY_REVIEW.md).
- **Copies that already behave differently** (sharing one means picking a behaviour): `buildComposerPlaceholder` (only the host mentions `@` file references), `formatRunDuration` (the host shows hours; a two-hour run reads as `120 分` in the built-in), `formatMessageClock` (the host adds the date for earlier days), `describeSafeModeReason` (wording).
- **Why Deferred**: what is left is shared between two plugins, which may not import each other, or between a plugin and kernel code, which must not depend on a plugin. Sharing one copy means adding it to `@qianji/client` / `@qianji/client-primitives`, a surface third-party plugins then depend on. Copies shared only with the host UI did not need this and are merged (ADR 0026 §7).
- **Decision Needed**: which of these helpers become public SDK exports, and which stay duplicated until PD-04 removes one side.

### PD-14: Two Half-Wired Features
Both are listed as `UNWIRED` in `tests/test-dead-exports.test.ts`.
- **Per-project editor choice**: `preferredEditorFor` still reads a remembered choice first, but nothing writes one. The picker that called `rememberProjectEditor` was in the legacy shell removed by #210, and the built-in shell has no equivalent. **Decide**: add an "open in…" picker, or delete the per-project memory and keep only the Settings default.
- **Execution node gateway**: `createExecutionGateway` (`packages/host/src/bot/computer/execution-gateway.ts`) is the server side of `rokbot-execution/v1`. The Host only uses the client side (`testExecutionNodeHealth`, `validateExecutionNode`); no command or script starts the gateway, only tests do. **Decide**: ship it as something a user can run on the remote machine, or delete it. It handles authentication and proxying, so it should not stay as unexercised code indefinitely.

### PD-15: A Workbench Pane Cannot Be Dragged by Its Title
- **Location**: `beginPaneHeaderDrag` (`core-workbench/CoreWorkbenchTilingGrid.tsx`) ignores a pointer press on a button; since `a1ff42c` the pane title in `WorkbenchPaneHeader.tsx` is the pane switcher button.
- **Effect**: dragging works from the bare part of the header only. In a narrow side-by-side pane that is a small target. The e2e drag test grabbed the title and had been failing since; it now grabs the bare header.
- **Decide**: keep it, or let a press on the title start a drag once the pointer moves more than the 6px threshold, with a plain click still opening the switcher.

---

## Resolved Decisions

| ID | Topic | Resolution | Wave / Reference |
|---|---|---|---|
| **PD-10** | CI Workflow Branch Triggers (`.github/workflows/ci.yml`, `secret-scan.yml`) | Added `master` alongside `main` in `on.push.branches: [main, master]` while preserving all 40-char SHA action pins. | Wave 1 (PR `#208`, `b63b8fb`) |

### PD-16: Several Workbench Panes Squeeze the Conversation
- **Found**: desktop smoke run, 1200 px window. With the file, code changes and terminal panes open, the conversation column is about 175 px wide: headings wrap one letter per line and the plugins page is cut off.
- **Cause**: the right workbench width (`clampRightWidth` in `core-workbench/CoreWorkbenchRight.tsx`) does not reserve room for the conversation. A helper that did (360 px minimum) existed in `src/lib/panelLayout.ts` but nothing called it at the baseline either, so this is not new.
- **Decision Needed**: the minimum conversation width, and whether panes should stack, shrink or close when it cannot be kept.

