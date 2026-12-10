# Duplicate Implementation Review (Entropy Round 2)

Records what was decided about every near-duplicate found in round 2, so the same pairs are not re-investigated, and what was checked to show the merges kept behaviour.

## 1. Structural similarity: every pair

Reproduce with `node scripts/find-similar-functions.mjs` (functions of 60+ tokens in different files, 50% shingle overlap, identifiers blanked). At the time of this review: **50 pairs**. Numbers are the script's output order.

| Verdict | Pairs | Count |
|---|---|---|
| Host UI and built-in UI implement the same thing: blocked on [PD-04 / PD-13](PENDING_DECISIONS.md) | 1, 3, 5, 6, 7, 8, 9, 11, 12, 13, 16, 17, 18, 20, 22, 25, 29, 31, 32, 39, 43, 46 | 22 |
| Host fallback dialog and the bundled approval plugin: same blocker | 10, 14, 30, 42 | 4 |
| Two bundled plugins, which may not import each other: same blocker | 21 | 1 |
| Similar shape, different meaning: keep both | 2, 4, 15, 19, 24, 27, 28, 36, 40, 44, 45, 48, 49 | 13 |
| Boilerplate or idiom: keep | 23, 26, 33, 34, 35, 37, 38, 41, 47, 50 | 10 |

### Blocked: host UI and built-in UI (22)

Built-in plugins may import only public contracts (ADR 0023), so one copy means either publishing the helper in the client SDK (PD-13) or retiring one UI (PD-04).

| Pairs | Subject | Note |
|---|---|---|
| 1, 3, 5, 9, 13, 17, 25, 39 | Workbench tiling math | |
| 7, 12, 18, 22 | Diagram loading, rendering, SVG download | |
| 8, 29, 32 | Workspace file tree | |
| 6 | User message directive pill | Same markup, different text renderer |
| 11 | Enter key rule in the composer | Same rule; "no action" is spelled `none` in one and `ignore` in the other |
| 16, 31 | Extension dialog key handling | |
| 20 | Widget canvas download | |
| 43 | Whether a native file drag is over the composer | The bot copy also guards a zero device pixel ratio |
| 46 | Composer placeholder | Already behaves differently: only the host mentions `@` references |

### Blocked: fallback dialog and approval plugin (4), plugin and plugin (1)

| Pairs | Subject | Note |
|---|---|---|
| 10 | Permission card keys | The host copy renders when the plugin is not mounted; the plugin also ignores `contentEditable` targets |
| 14, 30, 42 | Question card keys, advancing, custom answer | The answer data itself is already built by `@qianji/protocol` |
| 21 | "Is the user typing somewhere else" | Identical in the permission and question plugins |

### Different meaning (13)

| Pair | Why they are not one thing |
|---|---|
| 2 GitHub / Google OAuth config reading | Different sources and precedence: Google also reads legacy keychain names, a `client_secret.json` file and extra environment variables. Saving and clearing are shared. |
| 4 Slash command filtering | The bot menu ranks by localized display name; the composer matches command names and their sub-tokens. |
| 15 Goal view / plugin info serialization | Two unrelated records copied field by field. |
| 19 Two `useDismissMenu` hooks | The shell one leaves an Escape that an inner layer handled; the bot one accepts a ref as anchor. Separate plugins. |
| 24 Two directory walks | Different filters and results. |
| 27 Log row clock / report timestamp | `HH:MM:SS.mmm` versus `MM-DD HH:MM:SS`. |
| 28 Thinking budget | Each provider has its own range. |
| 36 Slack / Feishu webhooks | Different payloads and success checks. |
| 40, 49 De-duplication loops | Different keys and normalization. |
| 44 Two `parseArguments` | The renderer must parse JSON that is still streaming. |
| 45 Quote stripping | YAML front matter versus shell words. |
| 48 Permission / question result parsing | Different envelopes with different validation. |

### Boilerplate (10)

| Pairs | What it is |
|---|---|
| 23, 26, 33, 34, 35, 37 | Each LLM adapter's `apply()` registering itself with the same plugin API |
| 41, 47, 50 | `useSyncExternalStore` wired to different sources |
| 38 | Two copy buttons with different reset times and repeat-click behaviour |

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

**Not covered:** UI code was checked by type checking and the existing tests (the test environment has no browser). Nobody has clicked through the desktop app on this branch.
