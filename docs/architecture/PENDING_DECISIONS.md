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
- **Location**: `PID_HARNESS_TOKEN`, `PID_COMPUTER_HELPER` (3 files), `PID_SECRET_` (`packages/tool-bash/src/sandbox.ts`), `ROKBOT_BOX_IMAGE` (`docker-box-manager.ts`), `PIDESKTOP_*` constants, `<workspace>/.pid/` directory reading.
- **Why Deferred**: Documented as active fallbacks in [`docs/adr/README.md`](../adr/README.md); silent removal could break existing user scripts, workspaces, and CI setups.
- **Decision Needed**: Approve sunset release version and one-time startup deprecation logging before removal.

### PD-04: Dual-UI `host.*` Factories vs `src/builtin-plugins/*` Standalone Fallbacks (~4,500 LOC)
- **Location**: 13 views under `src/builtin-plugins/*` calling `renderFactory("host.*", ..., { fallback: <FullStandaloneReimpl /> })` (e.g., `code-review/ReviewDiffTabFallback` vs `components/workbench/ReviewDiffTab.tsx`; `web-preview/BrowserPreviewTabFallback` vs `BrowserPreviewTab.tsx`; `diagram-viewer/DiagramBlock.tsx` vs `components/DiagramBlock.tsx`; `intelligent-ui/artifactParser.ts` vs `lib/intelligentUi.ts`; `CoreTerminalPane`, `CoreCodeWorkspacePane`, `CoreMessageItem`, `CoreComposerInput`, `SideChatTab`) alongside `src/kernel/primitives/host*Factories.tsx`.
- **Why Deferred**: Removing either side changes the production UI execution model or test fallback contract.
- **Options**:
  - **Option A**: Graduate `src/builtin-plugins/*` standalone UIs to full feature parity and retire `host*Factories` + legacy `src/components/*` views.
  - **Option B**: Strip dormant standalone fallback re-implementations down to minimal lightweight fallbacks until full plugin parity migration is funded.

### PD-05: 11 Uninvoked Rust `#[tauri::command]` Handlers
- **Location**:
  - `src-tauri/src/commands/pull_request.rs` (5 commands): `list_pull_requests`, `checkout_pull_request`, `pull_request_draft_prompt`, `create_pull_request`, `get_pull_request_detail`
  - `src-tauri/src/commands/memory.rs` (4 commands): `get_local_memory` (stub-only), `set_local_memory`, `export_local_memory`, `delete_local_memory`
  - `src-tauri/src/commands/packages.rs` (2 commands): `open_appearance_directory`, `install_appearance_extension`
- **Why Deferred**: Unknown whether desktop PR management, local-memory Tauri commands, or appearance extension installation are upcoming roadmap features, external plugin IPC targets, or retired capabilities. Wave 6 preserves all 63 command wire names identically.
- **Decision Needed**: Confirm keep (roadmap/API contract) vs retire for each of the three command groups.

### PD-06: `packages/host/src/bot/` (60 Files, 19.6k LOC) & `BotCompanionHarness` Extraction
- **Location**: `packages/host/src/bot/` (58% of `packages/host` LOC) and `packages/host/src/bot/harness/bot-harness.ts` (425L).
- **Why Deferred**: Extracting Bot into a dedicated `@qianji/bot` workspace package and unifying turn-execution primitives with `packages/agent-loop` is a significant package-topology change affecting build packaging (`prepare-harness-host.mjs`) and dual-harness isolation tests.
- **Decision Needed**: Confirm whether Bot remains co-located inside `@qianji/host` or should be extracted into `@qianji/bot` in a post-Wave-7 initiative.

### PD-07: Legacy CSS Retirement & `.pid-*` Class Prefix Compatibility
- **Location**: `src/styles.css` (8,433L, `@layer legacy`) and `src/styles/skin-*.css` (10,395L, `@layer skin`).
- **Why Deferred**: Third-party `global-skin` plugins ([ADR 0023](../adr/0023-frontend-microkernel-and-core-pluginization.md)) may target existing `.pid-*` selectors; bulk renaming or removing selectors requires a documented skin migration guide.
- **Decision Needed**: Define selector stability policy for `global-skin` plugins (CSS custom property tokens `--qj-*` only vs class-name stability guarantees).

### PD-08: `window.__qianjiDiagramComponent` Global Bridge
- **Location**: `src/lib/clientPluginBootstrap.ts` -> `plugins/diagram-viewer/client.tsx`.
- **Why Deferred**: Bundled `diagram-viewer` currently consumes this window global; external diagram plugins could also rely on it if treated as public.
- **Decision Needed**: Confirm migrating `plugins/diagram-viewer` to a typed `@qianji/client-slots` factory/component export and whether `window.__qianjiDiagramComponent` can be deprecated afterward.

### PD-09: Heavy Built-in Feature Plugins Bundle Splitting (`bot-mode` & `swarm`)
- **Location**: `src/builtin-plugins/bot-mode/` (91 files / 26,746 LOC, bundling PixiJS, Live2D, noVNC) and `src/builtin-plugins/swarm/` (17 files / 5,328 LOC).
- **Why Deferred**: Converting built-in feature plugins to `React.lazy` async chunks changes startup/chunk loading semantics and test mocking behavior, though it could significantly shrink initial renderer bundle parse time.
- **Decision Needed**: Confirm whether to lazy-load heavy disableable built-in plugins (`bot-mode`, `swarm`) via dynamic `import()` chunks in Vite.

---

## Resolved Decisions

| ID | Topic | Resolution | Wave / Reference |
|---|---|---|---|
| **PD-10** | CI Workflow Branch Triggers (`.github/workflows/ci.yml`, `secret-scan.yml`) | Added `master` alongside `main` in `on.push.branches: [main, master]` while preserving all 40-char SHA action pins. | Wave 1 (`refactor/wave-1-architecture-governance`) |
