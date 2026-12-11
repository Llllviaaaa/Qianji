# Duplicate Implementation Review (Entropy Round 2)

Records what was decided about every near-duplicate found in round 2, so the same pairs are not re-investigated, and what was checked to show the merges kept behaviour.

## 1. Structural similarity: every pair

Reproduce with `node scripts/find-similar-functions.mjs` (functions of 60+ tokens in different files, 50% shingle overlap, identifiers blanked). After R2-65: **40 pairs** (50 before R2-64). Numbers are the script's output order.

A run after R2-76 reports 43 pairs, so the numbers have shifted. The three added pairs match `existingDirectories` (R2-71) against `dedupeWorkspaces`, `sanitizeCustomLevelList` and `uniquePluginCandidates`: de-duplication loops over different keys, kept.

| Verdict | Pairs | Count |
|---|---|---|
| Pane tiling in the kernel and in the built-in workbench: kept ([PD-13](PENDING_DECISIONS.md)) | 1, 3, 5, 8, 10, 13, 18, 29 | 8 |
| Host UI and the bot-mode plugin: left apart | 6, 33 | 2 |
| Host UI and a built-in view that behave differently: 7 gone (R3-1), 36 kept | 7, 36 | 2 |
| Host fallback dialog and the bundled approval plugin: needs PD-13 | 9, 11, 22, 32 | 4 |
| Two bundled plugins, which may not import each other: needs PD-13 | 15 | 1 |
| Similar shape, different meaning: keep both | 2, 4, 12, 14, 17, 20, 21, 26, 30, 34, 35, 38, 39 | 13 |
| Boilerplate or idiom: keep | 16, 19, 23, 24, 25, 27, 28, 31, 37, 40 | 10 |

PD-13 was decided on 2026-12-11: no helper is added to the SDK for this. PD-04 was carried out in R3-1 by deleting the built-in plugins' standalone views, which removed pair 7. The other pairs marked with either number have callers on both sides and stay.

Most pairs that used to be listed as "host UI and built-in UI" are merged (R2-64, R2-65). They had been marked as blocked on a new SDK export, but only one direction is restricted: a plugin may not import host code, while the host UI may import a side-effect-free plugin module (ADR 0026 §7).

### Pane tiling (8)

The host copy is used by `workbenchService` and the layout store, the other by the built-in workbench. Kernel code must not depend on a plugin, so the shared version would have to be published in the SDK, which PD-13 decided against.

### Left apart (4, of which 7 is gone)

| Pairs | Subject | Why |
|---|---|---|
| 6 | User message directive pill | The other side is the bot-mode feature plugin, with its own mention renderer. Sharing would make the main chat depend on an optional feature. |
| 33 | Whether a native file drag is over the composer | Same reason. The bot copy also guards a zero device pixel ratio. |
| 7 | Workspace file tree rows | Gone: the built-in rows were deleted in R3-1. |
| 36 | Composer placeholder | Already behaves differently: only the host mentions `@` references. |

### Fallback dialog and approval plugin (4), plugin and plugin (1)

| Pairs | Subject | Note |
|---|---|---|
| 9 | Permission card keys | The host copy renders when the plugin is not mounted; the plugin also ignores `contentEditable` targets |
| 11, 22, 32 | Question card keys, advancing, custom answer | The answer data itself is already built by `@qianji/protocol` |
| 15 | "Is the user typing somewhere else" | Identical in the permission and question plugins |

### Different meaning (13)

| Pair | Why they are not one thing |
|---|---|
| 2 GitHub / Google OAuth config reading | Different sources and precedence: Google also reads legacy keychain names, a `client_secret.json` file and extra environment variables. Saving and clearing are shared. |
| 4 Slash command filtering | The bot menu ranks by localized display name; the composer matches command names and their sub-tokens. |
| 12 Goal view / plugin info serialization | Two unrelated records copied field by field. |
| 14 Two `useDismissMenu` hooks | The shell one leaves an Escape that an inner layer handled; the bot one accepts a ref as anchor. Separate plugins. |
| 17 Two directory walks | Different filters and results. |
| 20 Log row clock / report timestamp | `HH:MM:SS.mmm` versus `MM-DD HH:MM:SS`. |
| 21 Thinking budget | Each provider has its own range. |
| 26 Slack / Feishu webhooks | Different payloads and success checks. |
| 30, 39 De-duplication loops | Different keys and normalization. |
| 34 Two `parseArguments` | The renderer must parse JSON that is still streaming. |
| 35 Quote stripping | YAML front matter versus shell words. |
| 38 Permission / question result parsing | Different envelopes with different validation. |

### Boilerplate (10)

| Pairs | What it is |
|---|---|
| 16, 19, 23, 24, 25, 27 | Each LLM adapter's `apply()` registering itself with the same plugin API |
| 31, 37, 40 | `useSyncExternalStore` wired to different sources |
| 28 | Two copy buttons with different reset times and repeat-click behaviour. "Copy, then show a check mark" is a few lines repeated across plugins and host with different timings and notices. |

## 2. Same meaning, written differently

The structural scan cannot see two functions that mean the same thing but share little code. A second pass grouped functions by concept (formatting, escaping, paths, platform detection, JSON reading, truncation, slugs, MIME types) and compared the bodies.

**Merged:** wall clock `HH:MM`, byte sizes, feed item age, step and run durations, memory sizes (R2-49, R2-52); permission path folding, desktop shell detection, JSON object file reading (R2-50); HTML and regex escaping (R2-51); one-line clipping in the host UI (R2-54).

**Kept apart:**

| Group | Why |
|---|---|
| Other duration formatters | Different outputs: scheduled run, goal elapsed time, English text in a tool error. `formatRunDuration` host / built-in is PD-13. |
| Token count formatters | Four formats (case, decimals, `~` prefix, window-size snapping) in four features. |
| Truncation helpers | Differ in unit (code points or UTF-16), whitespace folding, whether the ellipsis counts, and suffix text. |
| Slug functions | Four target grammars: document file name, plugin folder, provider id, skill name. |
| MIME inference (two in bot-mode) | Attachment types versus the files inside a Live2D model archive. |
| `escapeXml` in the Windows sandbox config | XML, not HTML. |
| `normalizeComparePath` | Resolves against the file system and folds case only on Windows. |
| macOS detection, file extension labels | Host code and a built-in plugin: PD-13. |
| `clamp` | One line of arithmetic. |

A concept search of this kind is bounded by the concepts it looks for. It does not prove that no other semantic duplicate exists.

## 3. Behaviour preservation

The readers that were unified were checked by running the pre-refactor modules (`68aa613`) beside the current ones on generated inputs.

| Reader | Cases | Result |
|---|---|---|
| Question envelopes written by this app (host dialog and plugin card) | 2916 | Identical |
| `render_ui` / `update_ui` widgets, host views | 324 | Identical |
| `render_ui` / `update_ui` widgets, built-in view | 324 | No widget lost |
| Task plan, host views | 4860 | Differences only show a plan where nothing was shown before (more tool names and field spellings) |
| Task plan, built-in views | 4860 | Intended differences below |

Two regressions were found this way and fixed in R2-53: plan steps with a missing or unfamiliar status disappeared, and hand-written question envelopes lost numeric fields.

A later pass covered the other merges.

| Compared on generated inputs | Result |
|---|---|
| Inline thinking extraction and folding, turn merging, confirm-dialog diff fence, permission envelope and headline | Identical |
| User message bubbles, prompt payload, review comments and directives, draft review prompt | Identical, apart from added fields (`rawCommand`, `messageId`) |
| Sidebar title and turn excerpt | Identical for every shape the composers write; differ only for malformed input |
| Host diff parser, review diff files, diff totals, review path match, slash command parser, context usage | Identical, except blank context lines without a leading space (regression, fixed in R2-55) |
| Leading reasoning block splitter (R2-61), 200,000 inputs | Identical |

Checked by reading the old and new code side by side: preview URL filter (one intended fix for `localhost` without a scheme), widget CSP (byte-identical), rewind rule, tool file path keys (a superset), CSS sanitizer, ZIP writer, effort list, cost format, `git` process wrappers, disposer binding, feed payload parsing, OAuth credential saving, drag hooks, browser download, question form helpers, contribution matching.

**Intended differences that remain:**

- Built-in task plan views no longer show a plan that was cleared (`/plan clear` or an empty list, including one only the tool receipt confirms) or one from a failed call, and show the items the tool confirmed rather than the ones requested.
- Hand-written (not app-written) question envelopes in the host dialog now follow the plugin card: a choice question without options becomes a text field, options without a type become choices, a `（推荐）` prefix marks the option instead of staying in its label, and at most 12 questions are read.
- Feed items older than a week are labelled with a date on the Host too, which is what the feed already displayed.
- The `/usage` report no longer prints 60 seconds as part of a minute count.
- The observability export writes `0 MB` and `0s` for missing values.
- HTML escaping now also escapes quotes everywhere; rendered text is the same.
- A bot library note over 1 MiB is shown in MB.

**UI code** was checked by type checking, the existing tests, the browser suite and one desktop smoke run (see the verification record in [ENTROPY_REDUCTION_PROGRESS.md](ENTROPY_REDUCTION_PROGRESS.md), which also lists what that run did not cover).
