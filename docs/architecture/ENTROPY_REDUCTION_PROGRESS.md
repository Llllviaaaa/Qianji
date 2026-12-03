# Architecture Entropy Reduction Progress Ledger

> **Mission Branch**: `master` (created strictly from `origin/main` at `71f6e8d4eabb7808ae22afdba838c06ec3dc95db`)
> **Governance Spec**: [ADR 0025](../adr/0025-architecture-entropy-governance.md) · [ARCHITECTURE_MAP.md](ARCHITECTURE_MAP.md) · [TASK_POOL.md](TASK_POOL.md)

---

## 1. Key Entropy Metrics (Baseline vs Target)

| Metric | Wave 0 Baseline (`71f6e8d`) | Current (`Wave 1`) | Target (`Wave 7`) | Guardrail |
|---|---:|---:|---:|---|
| Unreachable `src/` TS/TSX files (from `main.tsx` + `tauriStub.ts`) | 46 files (~8,991 LOC) | 46 files (~8,991 LOC) | 0 files | `tests/test-reachability.test.ts` (Wave 2) |
| Legacy monolith-coupled test suites | 10 suites | 10 suites | 0 suites | Migrated in Wave 2 |
| `OVERSIZED_CEILINGS` in `src/` & `packages/*/src/` (>500L) | 13 files (max 1,180L) | 13 files (max 1,180L) | 0 files | [`tests/test-file-size-ratchet.test.ts`](../../tests/test-file-size-ratchet.test.ts) |
| Oversized `plugins/` TS/TSX files (>500L) | 9 files (max 1,434L) | 9 files (max 1,434L) | 0 files | Ratchet extended in Wave 7 |
| Oversized `src-tauri/src/` Rust files (>600L) | 8 files (max 1,627L) | 8 files (max 1,627L) | 0 files (>650L) | `tests/test-rust-hygiene.test.ts` (Wave 6) |
| Rust `use crate::*;` glob-prelude files | 9 / 23 files | 9 / 23 files | 0 files | `tests/test-rust-hygiene.test.ts` (Wave 6) |
| Duplicate `isRecord` / `isObjectRecord` / `isObject` definitions | 17 copies | 17 copies | 1 canonical (`@qianji/protocol`) | Wave 3 + Wave 5 |
| Duplicate `bindCallerEffect` definitions | 3 copies | 3 copies | 1 canonical (`@qianji/kernel`) | Wave 3 |
| Ad-hoc atomic file write helpers (`packages/*`) | 13+ copies | 13+ copies | 1 canonical (`@qianji/kernel`) | Wave 3 |
| Duplicate Host RPC param / error helpers | 17+ copies across 12+ files | 17+ copies | 1 canonical (`packages/host/src/rpc-params.ts`) | Wave 3 |
| Duplicate `LegacyContributionHost` components | 3 copies | 3 copies | 1 canonical (`@qianji/client-slots`) | Wave 5 |
| Untyped `window` `CustomEvent("qianji:*")` channels | 16 channels | 16 channels | 0 channels (typed Cordis services) | Wave 5 |
| Unused / dead-only TanStack Query keys (`src/lib/queries.ts`) | 12 / 24 keys | 12 / 24 keys | 0 unused keys | Wave 2 |
| ESLint `@typescript-eslint/no-explicit-any` & `no-console` | `"warn"` (0 active hits) | `"warn"` (0 active hits) | `"error"` | [`eslint.config.js`](../../eslint.config.js) (Wave 2) |
| ESLint raw `.render()` coverage of `src/builtin-plugins/**` | Excluded | Excluded | Enforced | [`eslint.config.js`](../../eslint.config.js) (Wave 2) |
| CI `push.branches` includes `master` | No (`[main]` only) | **Yes (`[main, master]`)** | Yes | [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) |

---

## 2. Wave 0 Baseline Verification Record (`71f6e8d4eabb7808ae22afdba838c06ec3dc95db`)

- **Branch Bootstrap**: `origin/master` created strictly from `origin/main` (`71f6e8d4eabb7808ae22afdba838c06ec3dc95db`) and pushed once. Confirmed `origin/main` and `origin/develop` untouched.
- **`npm ci --prefer-offline`**: PASS (677 added / 716 audited). Pre-existing notices: `npm audit` reports 2 vulnerabilities (1 high, 1 critical); npm 11 `allowScripts` notice for `bun@1.4.4` and `esbuild@0.28.2`.
- **`npm run typecheck`**: PASS (0 errors across all 4 tsconfigs).
- **`npm run lint`**: PASS (0 errors, 0 warnings across 974 files).
- **`npm test` (Vitest 5)**: **187/187 test files, 963/963 tests PASS** on unmodified `origin/master`.
  - *Windows Concurrency Finding*: Running raw `npm test` under default full-core workers on Windows caused 7 suites that simultaneously execute `generatePluginTypes` + `tsc --noEmit` to hit the 60s `testTimeout`/`hookTimeout` (`180 passed / 7 timed out`). Re-running those 7 suites with `--maxWorkers=2` passed 7/7 files (37/37 tests). Optimization is scheduled in Wave 7 (`W7-2`).
- **`npm run test:doc-links`**: PASS (90 Markdown files checked).
- **`npm run test:public-hygiene`**: PASS.
- **`npm run test:github-config`**: PASS (8 YAML files parsed).
- **`node scripts/scan-secrets.mjs`**: PASS (1,335 files, 5,138 Git blobs checked).
- **`cargo check --manifest-path src-tauri/Cargo.toml`**: PASS (0 errors, 0 warnings).

---

## 3. Wave Delivery Log

| Wave | Branch | PR -> `master` | Status | Summary |
|---|---|---|---|---|
| **Wave 0** | `origin/master` (`71f6e8d`) | — (bootstrap from `origin/main`) | Done | Baseline verified green (963/963 tests, 0 lint/typecheck/cargo errors). |
| **Wave 1** | `refactor/wave-1-architecture-governance` | PR #1 (pending) | In Progress | ADR 0025, ADR index fix (0024+0025), 4 architecture ledgers, CI `master` triggers. |
| **Wave 2** | `refactor/wave-2-dead-monoliths-and-gates` | Pending | In Progress | Dead monolith purge (~46 files / ~9k LOC), legacy test migration, AST reachability & ESLint gates. |
| **Wave 3** | `refactor/wave-3-host-canonicalization` | Pending | In Progress | Canonical `@qianji/protocol` / `@qianji/kernel` helpers, atomic FS, RPC params, Bot OAuth shared module. |
| **Wave 4** | `refactor/wave-4-host-decomposition` | Pending | Planned | Split 6 oversized Host & Protocol files to <=500L and retire their ratchet ceilings. |
| **Wave 5** | `refactor/wave-5-renderer-architecture` | Pending | Planned | `LegacyContributionHost` unification, store unification, 0 remaining `OVERSIZED_CEILINGS`, typed service mesh replacing 16 `CustomEvent` channels. |
| **Wave 6** | `refactor/wave-6-rust-shell-decoupling` | Pending | In Progress | Eliminate `use crate::*;` across all 9 Rust files, decompose oversized Rust modules, add `test-rust-hygiene.test.ts`. |
| **Wave 7** | `refactor/wave-7-plugins-and-closure` | Pending | Planned | Split 9 oversized bundled plugin files, extend file-size ratchet to `plugins/`, optimize shared `plugin-types` test setup, final regression sweep. |
