# Frontend Microkernel (`ctx.slots`), Services, Primitives & `@qianji/client` SDK

> **Before choosing a slot**, read [ui-placement-guide.md](ui-placement-guide.md) to pick **one** appropriate surface and avoid cluttering global chrome (`workbench.topbarControls`, `shell.statusbar`, `sidebar.sections`, `composer.toolbar`, `shell.overlays`).

Qianji's React 19 renderer runs on a typed frontend microkernel (**ADR 0023**): every core UI region is implemented by Vite-bundled built-in plugins (`src/builtin-plugins/*`) bound to the same public contracts available to dynamic user/workspace plugins:

- **`@qianji/client-slots`** — Typed slot tree (`SlotMap`, `ChildrenDecl`, `SlotScope`, `SlotKind`, `wrap`, `SlotFactoryMap`, `<SessionArea>`, `useResource`).
- **`@qianji/client-store`** — Managed per-slot / per-factory-occurrence Store seats (`StoreDecl`, `createReactiveStore`, `useStoreValue`).
- **`@qianji/client-primitives`** — 17 frozen, `--qj-*` token-driven UI primitives + 5 replaceable `SlotFactoryMap` primitive factories.
- **`@qianji/client`** — Reactive hooks for the Frontend Cordis Service Mesh, Safe Mode / Slot Override hooks, SDK hooks & controlled host actions.

---

## 1. Typed `ctx.slots` Microkernel API (`@qianji/client-slots` & `@qianji/client-store`)

Client plugins inject `["slots", "styles"]` (plus any frontend Cordis services they need) and run inside isolated child Fibers guarded by `<SlotKernelErrorBoundary>`. Uncaught synchronous throws or Hook violations isolate cleanly to that slot entry, report `clientError` (`phase: "load" | "render"`) to Host (`qianji_inspect(topic: "plugins")`), and trigger automatic **abdication fallback** on replaceable core slots.

### 1.1 `SlotMap` Declaration Merging & the 46 Canonical Core Slots

The optional `webPreview.review` slot belongs to `web-preview` and sits above the live page. It accepts a single root component. The [screenshot review plugin](../../../plugins/preview-notes/client.tsx) reads `SlotPropsOf<"webPreview.review">`. Its `snapshot` holds the latest Agent browser result or `null`. A screenshot can be absent or come from a different page. Match its URL, timestamp, viewport and decoded dimensions before comparing selected pixels. Treat `sessionKey` as opaque and keep all picks local to it. Only invoke `onLoadUrl` in response to a user gesture. With no contribution the preview displays the original screenshot.

List contributed slot names in `qianji.contributes.slots`. When the only declared surface of a client-only plugin with no skills is a known feature slot, the switch preview can include its built-in owner in the proposed activation. If the plugin has other surfaces, a Host entry or skills, the preview treats that owner as optional. The switch plan only describes known relationships. Keep the UI usable when an optional provider is unavailable.

Any built-in or external plugin can declare new typed slots via module augmentation on `@qianji/client-slots`:

```tsx
import type { SlotSpec } from "@qianji/client-slots";

declare module "@qianji/client-slots" {
  interface SlotMap {
    "myPlugin.composerFooter": SlotSpec<
      { readonly cwd?: string; readonly sessionId: string | null },
      "list",
      "session-maybe"
    >;
  }
}
```

Qianji ships **48 canonical core slots** (`CoreSlotMap` & `CORE_SLOT_SPECS` in `src/kernel/slots/coreSlotMap.ts`). Query the live hierarchical tree anytime via `qianji_inspect(topic: "slot_tree")`:

| Area (Count) | Slot Keys (`kind` / `scope`) |
| :--- | :--- |
| **Shell / Root (10)** | `root` (`single`/`root`), `shell.menubar` (`single`/`root`), `shell.sidebar` (`single`/`root`), `shell.topbar` (`single`/`root`), `shell.stage` (`chain`/`session-maybe`), `shell.workbench.right` (`single`/`session-maybe`), `shell.workbench.bottom` (`single`/`session-maybe`), `shell.statusbar` (`list`/`session-maybe`), `shell.overlays` (`list`/`root`), `shell.modals` (`list`/`root`) |
| **Sidebar (6)** | `sidebar.header` (`single`/`root`), `sidebar.nav` (`list`/`root`), `sidebar.threads` (`single`/`root`), `sidebar.sessionRow` (`chain`/`root`), `sidebar.sections` (`list`/`root`), `sidebar.footer` (`single`/`root`) |
| **Home (3)** | `home.hero` (`single`/`root`), `home.quickActions` (`list`/`root`), `home.sections` (`list`/`root`) |
| **Conversation (11)** | `conversation.header` (`list`/`session`), `conversation.transcript` (`single`/`session`), `conversation.turn` (`chain`/`session`), `conversation.message` (`chain`/`session`), `conversation.message.actions` (`list`/`session`), `conversation.thinking` (`chain`/`session`), `conversation.toolCall` (`keyed`/`session`), `conversation.markdown.codeBlock` (`keyed`/`session`), `conversation.turnFooter` (`list`/`session`), `conversation.composerDock` (`single`/`session-maybe`), `conversation.approvalDialog` (`chain`/`session`) |
| **Composer (7)** | `composer.main` (`chain`/`session-maybe`), `composer.banners` (`list`/`session-maybe`), `composer.attachments` (`single`/`session-maybe`), `composer.input` (`single`/`session-maybe`), `composer.projectActions` (`list`/`session-maybe`), `composer.toolbar` (`list`/`session-maybe`), `composer.status` (`list`/`session-maybe`) |
| **Workbench (7)** | `workbench.moreActions` (`list`/`session-maybe`), `workbench.topbarControls` (`list`/`session-maybe`), `workbench.tilingGrid` (`single`/`session-maybe`), `workbench.panes` (`keyed`/`session-maybe`), `workbench.fileViewer` (`keyed`/`session-maybe`), `workbench.inspector.sections` (`list`/`session-maybe`), `workbench.bottom.tabs` (`keyed`/`session-maybe`) |
| **Settings & Hub (4)** | `settings.shell` (`single`/`root`), `settings.pages` (`keyed`/`root`), `settings.sections` (`list`/`root`), `hub.pages` (`keyed`/`root`) |

The 48 canonical core slots are always defined. The Bot entry plugin also declares two optional keyed slots at root scope. Query `qianji_inspect(topic: "client_slots")` and read `clientSlots.featureSlots` for the route keys and owning plugins.

- **`bot.connector.sections`** renders matching cards on a connector's settings page. Register third-party cards by connector ID. Props are `{ connectorId, pluginId?, connected }`. The first-party adapters use separate keys `local-ics` and `builtin:<key>` for the other eight entries in `BOT_CONNECTOR_PLUGIN_IDS`. These built-in views follow `bot.getSnapshot().connectorPlugins`. The process sensor also needs the patrol feature. A native adapter and an external connector with a similar name can be enabled independently.
- **`bot.feature.views`** renders a single matching view while its Bot Host feature is available. Register by `view` and read `{ view, cwd? }`. The keys are `feed`, `ideas`, `goals`, `spaces`, `space-list`, `files`, `file-preview`, `patrol`, `schedule`, `soul`, `memory`, `inbox`, `live-card`, `live-view` and `desktop-viewer`. A failed override falls back to the built-in view. The Bot Host advertises availability in `bot.getSnapshot().features`. Disabling a feature removes its built-in contribution and closes its active view.

### 1.2 Four `SlotKind` Dispatch Semantics & Onion `wrap`

- **`single`**: Exclusive slot. Elects one winner by `slotOverrides > workspace > user > builtin > priority > registrationOrder`.
- **`list`**: Renders all matching entries sorted by ascending `order` (default `100`).
- **`keyed`**: Routes by `key` (exact string, `readonly string[]`, prefix wildcard such as `"sqlite_*"`, or custom `matchKey(routeKey)` predicate). Supports `renderSlot(key, props, { key: routeKey, mode: "single" | "all" })`.
- **`chain`**: Evaluates `select(ownerProps)` in priority order; the first entry returning a non-`null`, non-`undefined`, non-`false` value wins and receives that result via its `selected` prop.
  - **`overlay: true`**: Keeps the shadowed underlying entry mounted with `display: none` instead of unmounting it. Use this on `composer.main` so temporary takeovers preserve user drafts and DOM state cleanly when dismissed.
- **`ctx.slots.wrap(slotKey, wrapper)`**: Wraps rendered output of any slot in an onion decorator component receiving `{ slotKey, props, children }`. Each wrapper runs inside its own `<WrapperErrorBoundary>` so a crashing decorator never tears down the wrapped core UI.

### 1.3 `ChildrenDecl` Ownership & `SlotScope` / `<SessionArea>`

- **`children` (`ChildrenDecl`)**: A slot registration declares any child slots it owns (`{ kind, scope, inject?, description? }`). Its injected `renderSlot` and `renderSlotChain` handles are strictly bound to those declared children:
  - Calling `renderSlot` for an undeclared child throws **`SlotOwnershipError`**.
  - Invoking a captured handle after the owning Fiber disposes throws **`StaleAuthorizationError`**.
- **Three `SlotScope` Levels**:
  - `"root"` (`GlobalStandardProps`): injects `{ ctx?, scope, renderSlot, renderSlotChain, renderFactory, t?, store }`.
  - `"session-maybe"` (`SessionMaybeStandardProps`): adds `sessionId: string | null`.
  - `"session"` (`SessionStandardProps`): guarantees a concrete `sessionId: string` (renders `fallback` / `null` if no session is bound).
- **`<SessionArea sessionId={id} disposeStoresOnUnmount?>`** (also exported as **`<SessionProvider>`**): Binds a specific `sessionId` to all descendant `"session"` and `"session-maybe"` slots (allowing main conversation, `side-chat`, and split panes to share identical conversation & composer slot trees). Read the ambient scope with `useSlotScope()`.

### 1.4 `SlotFactoryMap`, `@qianji/client-store`, `LocaleNamespaceMap` & `ResourceProtocolMap`

- **Reusable Component Factories (`SlotFactoryMap`)**: Declare reusable replaceable widgets in `SlotFactoryMap`, register via `ctx.slots.registerFactory(factoryKey, { component, priority?, scope?, store? })`, and render per occurrence via `renderFactory(factoryKey, props, { occurrenceKey?, sessionId?, compact?, fallback? })` or `<SlotFactoryHost>`. Each occurrence has isolated ErrorBoundary & store seat lifecycle.
  - Inspect `clientSlots.featureFactories` in the `client_slots` response for public feature factories. Use `renderFactory("host.diagram.block", { kind: "mermaid", source }, { fallback: <pre>{source}</pre> })` for diagrams. The other supported kind is `"plantuml"`. Use the injected factory so the viewer follows plugin replacement and fallback.
- **Managed Store Seats (`@qianji/client-store`)**: Attach `store: StoreDecl<S, TProps>` (`(ctx) => store` or `{ create(ctx), dispose?(store, ctx) }`, with `ctx.onDispose(cleanup)`) to any `ctx.slots.register(...)` or `ctx.slots.registerFactory(...)` call.
  - Seats are lazily created per `(entryId, scopeKey)` for slots or `(factoryKey, occurrenceKey, scopeKey)` for factory occurrences, passed via the `store` prop, and disposed automatically when the entry, scope (`disposeScopeStores`), or retained occurrence unmounts.
  - Lightweight reactivity without importing Zustand: `createReactiveStore<T>(initialValue)` (`get()`, `set()`, `subscribe()`) and `useStoreValue(store)` (plus low-level accessors `storeOf`, `peekStoreOf`, `factoryStoreOf`, `retainFactoryOccurrence`).
- **Optional i18n & Resource Protocol Hooks**: Augment `LocaleNamespaceMap` (pass `locale: "<ns>"` in `register()` to receive a typed `t(key, params?)` prop backed by `localeService`) and `ResourceProtocolMap` (subscribe reactively with `useResource<P>(address)` backed by `resourcesService`).

### 1.5 Typed Slot Override, Child Slot, Managed Store & Wrapper Example

> **Note**: The snippet below demonstrates each individual chrome API in isolation — pick **only** the single surface your plugin actually needs (see [ui-placement-guide.md](ui-placement-guide.md)); do not register all of them in one plugin.

```tsx
import type { Context } from "@deepseek-ai/cordis";
import { sendChatPrompt, useComposerState } from "@qianji/client";
import { Badge, Button } from "@qianji/client-primitives";
import type { SlotComponentProps, SlotPropsOf, SlotSpec } from "@qianji/client-slots";
import { createReactiveStore, useStoreValue, type ReactiveStore } from "@qianji/client-store";

declare module "@qianji/client-slots" {
  interface SlotMap {
    "demo.composerFooter": SlotSpec<{ readonly sessionId: string | null }, "list", "session-maybe">;
  }
}

type DraftStore = ReactiveStore<string>;
type Props = SlotComponentProps<SlotPropsOf<"composer.main">, "session-maybe", DraftStore, { variant: string }>;

function CustomComposer({ sessionId, sessionKey, store, selected, renderSlot }: Props) {
  const value = useStoreValue(store);
  const underlying = useComposerState(sessionKey);
  return (
    <div className="custom-composer" data-variant={selected?.variant}>
      <Badge variant="brand">overlay: true</Badge>
      <textarea value={value} onChange={(e) => store.set(e.target.value)} />
      <div>
        <span>保留底层草稿：{typeof underlying?.draft === "string" ? underlying.draft.length : 0} 字</span>
        {renderSlot("demo.composerFooter", { sessionId })}
        <Button size="sm" variant="primary" onClick={() => void sendChatPrompt(value)}>发送</Button>
      </div>
    </div>
  );
}

export const name = "demo-core-override";
export const inject = ["slots"];

export function apply(ctx: Context): void {
  // 1. Non-destructive overlay takeover on composer.main with a managed store & child slot
  ctx.slots.register<"composer.main", DraftStore, { variant: string }>("composer.main", {
    id: "demo-composer-overlay",
    priority: 20,
    overlay: true,
    select: (props) => (props.pendingApproval ? false : { variant: props.variant ?? "follow-up" }),
    store: () => createReactiveStore(""),
    children: { "demo.composerFooter": { kind: "list", scope: "session-maybe" } },
    component: CustomComposer,
  });

  // 2. Non-invasive onion wrapper around conversation.message
  ctx.slots.wrap("conversation.message", {
    id: "demo-message-frame",
    component: ({ children }) => <div className="demo-msg-wrap">{children}</div>,
  });
}
```

---

## 2. Public UI Primitives (`@qianji/client-primitives`)

`@qianji/client-primitives` exposes **17 frozen, `--qj-*` token-driven primitives** shared by both built-in core plugins and external plugins (query live metadata with `qianji_inspect(topic: "primitives")`):

| Category | Exports |
| :--- | :--- |
| **Actions** | `Button` (`primary` \| `secondary` \| `ghost` \| `danger`; `sm` \| `md` \| `lg` \| `icon`), `IconButton` (requires `aria-label`) |
| **Inputs** | `Input`, `Select` (`options[]`, `onValueChange`), `Switch` (`role="switch"`, `checked`, `onCheckedChange`) |
| **Layout & Display** | `Card` (`default` \| `subtle` \| `elevated` \| `interactive`), `ScrollArea`, `Badge` (`neutral` \| `brand` \| `success` \| `warning` \| `danger`), `Markdown` (streaming + workspace file link handler) |
| **Navigation** | `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent` |
| **Overlays** | `Dialog`, `DialogSection`, `Popover`, `Tooltip` |

Five core primitives are also registered in `SlotFactoryMap` (`tier: "builtin"`, `priority: 0`) so plugins can replace or render them via `renderFactory(...)`:
- `"primitive.markdown"`, `"primitive.dialog"`, `"primitive.popover"`, `"primitive.card"`, `"primitive.scrollArea"`.

> Heavy third-party engines (`CodeMirror 6`, `xterm.js`, `Mermaid`) are intentionally excluded from `CLIENT_SHARED_EXTERNALS` so Host upgrades remain decoupled.

---

## 3. Frontend Cordis Service Mesh & Reactive Hooks (`@qianji/client`)

Qianji mounts **11 frontend domain Cordis services** (`src/kernel/services/index.ts`, comprising the 10 ADR 0023 services plus `menuService`) alongside kernel services **`slots`** and **`styles`** (13 total; inspect live with `qianji_inspect(topic: "frontend_services")`).

Consume services in `apply(ctx)` via `export const inject = [...]`, or inside React components via `@qianji/client` hooks (never import internal Zustand stores):

| Service Name | Responsibility & Key Methods | `@qianji/client` Reactive Hook(s) |
| :--- | :--- | :--- |
| `sessionService` | Multi-session catalog, ref-counted `retain(sessionId, opts?)` -> `SessionHandle`, full `messages[]`, streaming/compacting, branch/rewind, model/effort/permission/agent mode (`newSession`, `switchSession`, `renameSession`, `archiveSession`, `deleteSession`, `refreshSessions`) | `useSessionState()`, `useSessionHandle(sessionId, opts?)`, `useActiveSession()` |
| `workspaceService` | Active workspace `cwd`, directory listing, Git status/diff/restore, trust status, file read & external open (`selectWorkspace`, `pickFolder`, `refreshGit`, `restoreGitFiles`, `listDir`, `readFile`, `openExternal`, `openInFileManager`) | `useWorkspaceState()`, `useActiveWorkspace()` |
| `composerService` | Per-session draft bucket, prefill, attachments, queued messages (`setDraft`, `prefill`, `consumePrefill`, `addAttachments`, `removeAttachment`, `clearAttachments`, `moveQueuedMessage`, `removeQueuedMessage`, `steerQueuedMessage`) | `useComposerState(sessionKey?)` |
| `workbenchService` | Right/bottom workbench visibility, split tiling tree, file editor, review, preview, summary, terminal (`openPane`, `closePane`, `togglePane`, `activateExtensionPane`, `swapOrDockPanes`, `setSplitNodeRatio`, `setTwoPaneDirection`, `toggleMaximizePane`, `toggleInspector`, `toggleBottom`, `openFile`, `openReview`, `openPreview`, `openSummary`, `bumpTerminalCreateNonce`, `toggleFileDrawer`) | `useWorkbenchState()` |
| `navigationService` | Main stage routes, back/forward history, Settings modal/page, sidebar width/collapse, toasts, notification center, extension approval queue (`navigate`, `goBack`, `goForward`, `openSettings`, `closeSettings`, `openPluginPage`, `setHubView`, `setDraftMode`, `showToast`, `notifyDesktop`, `dismissToast`, `markNotificationRead`, `markAllNotificationsRead`, `dismissNotification`, `answerExtension`) | `useNavigationState()` |
| `themeService` | Appearance theme catalog, light/dark scheme, accent color, UI scale, transcript density (`registerTheme`, `setTheme`, `setTranscriptDensity`, `cycleTranscriptDensity`, `setUiScale`) | `useThemeState()`, `useAppearanceTheme()` |
| `shortcutService` | Global keyboard shortcut registration & dispatch; reserves Safe Mode chord (`register`, `attach`, `match`, `dispatch`, `getSnapshot`, `subscribe`) | `useShortcutsState()` |
| `menuService` | Unified registry for window menubar, thread, sidebar, and file context menus (`register`, `hasItems`, `getItems`, `executeItem`, `getSnapshot`, `subscribe`) | `useMenusState()` |
| `rpcService` | Harness Host JSON-RPC calls, server notifications, connection status & reconnect (`call`, `onNotification`, `getHostStatus`, `subscribe`, `onReconnect`, `reconnect`, `restartHost`, `getSnapshot`) | `useRpcState()`, `useHostRpcQuery()` |
| `localeService` | Optional i18n locale dictionaries & typed `t()` binding (`registerNamespace`, `getLocale`, `setLocale`, `translate`, `bind`, `getSnapshot`, `subscribe`) | `useLocaleState()` |
| `resourcesService` | Custom URI scheme handlers & reactive resource subscriptions (`registerProtocol`, `hasProtocol`, `read`, `subscribe`, `subscribeProtocols`, `subscribeResource`, `getSnapshot`) | `useResourcesState()`, `useResource(address)` |
| `slots` *(kernel)* | Typed slot registry (`defineSlot`, `register`, `registerFactory`, `wrap`, `onAbdicate`, `inspectSlot`, `inspectAllSlots`, `overrides`, `abdication`, `stores`) | `useSlotOverrides()`, `useSlotScope()` |
| `styles` *(kernel)* | Scoped & global plugin stylesheet injection (`inject`, `injectGlobal`) | *(called via `ctx.styles`)* |

**Shared Context & Governance Hooks on `@qianji/client`**:
- `useClientContext(explicitCtx?)` — Resolve the ambient frontend Cordis `Context`.
- `useFrontendService(name, explicitCtx?)` — Referentially stable lookup of any of the 11 domain services to invoke mutating actions from React handlers.
- `useSafeMode()` — `{ active, enabled, reason, toggledCount }`.
- `useSlotOverrides()` — Live map of user-pinned slot overrides (`Record<string, string>`).

---

## 4. Global Skin Channel (`*.global.css` / `ctx.styles.injectGlobal()`)

Qianji's CSS cascade order in `src/styles/index.css` is:

```css
@layer theme, base, plugin-ui, legacy, skin, components, plugin-skin, utilities;
```

- **Default Scoped Channel (`@layer plugin-ui`)**: `import "./styles.css"` or `ctx.styles.inject(css, key?)` wraps rules in `@layer plugin-ui { @scope ([data-qj-plugin="<id>"]) { ... } }` (`:root` rewritten to `:scope`). Sits below host styles so ordinary widgets never affect host chrome.
- **Opt-In Global Skin Channel (`@layer plugin-skin`)**: `import "./skin.global.css"` (any `*.global.css` file, compiled by `ClientBundleRegistry` to `globalThis.__qianjiInjectPluginGlobalStyle`) or `ctx.styles.injectGlobal(css, key?)` wraps rules in unscoped `@layer plugin-skin { ... }`, preserving `:root` tokens while sanitizing comments, strings, and unmatched braces.
  - Sits **above** host `legacy`, `skin`, and `components`, and **below** Tailwind `utilities`.
  - Shares per-plugin HMR snapshot, stale-sheet pruning, failure rollback, and unload disposal with scoped styles.

---

## 5. Core Scaffold Templates (`plugin_manager` `scaffold`)

`plugin_manager(action: "scaffold")` supports **6 templates** that pass `verify` and `tsc --noEmit` against offline `plugin-types/` out of the box:

- `tool-only` — Pure Host tool plugin (`index.ts`, zero UI chrome).
- `ui-slot-widget` — Quiet Client-only widget mounted in `workbench.inspector.sections` (zero global chrome clutter).
- `fullstack-panel` — Host RPC/tool + Right Workbench panel (`workbench.panes`) paired with a `menubar.tools` command (auto-discovered in Right Workbench switcher & Inspector; no topbar clutter).
- `connector` (`packages/host/src/plugin-templates-connector.ts`) — Bot Mode Connector plugin with `qianji.{targets,connectors}` and `ctx.connectors.register(...)`.
- **`core-override`** (`packages/host/src/plugin-templates-core.ts`) — Generates `package.json`, `tsconfig.json`, and `client.tsx` implementing a typed `composer.main` `overlay: true` override with `SlotMap` declaration merging, a nested child `list` slot, `useComposerState` draft preservation, and `@qianji/client-primitives`.
- **`global-skin`** (`packages/host/src/plugin-templates-core.ts`) — Generates `package.json`, `tsconfig.json`, `env.d.ts`, `skin.global.css`, and `client.tsx` combining static `*.global.css` import, `configSchema`-driven `ctx.styles.injectGlobal()`, and `ctx.themeService.registerTheme()`.

---

## 6. Slot Ownership Governance, Abdication Fallback & Safe Mode

Query live rules and active overrides anytime via `qianji_inspect(topic: "slot_owners")`:

1. **Same-ID Core Plugin Replacement (`BuiltinCorePluginCoordinator`)**:
   - The 8 `canDisable: false` built-in core plugins (`core-shell`, `core-sidebar`, `core-home`, `core-conversation`, `core-composer`, `core-workbench`, `core-settings`, `core-hubs`) and 5 `canDisable: true` built-in feature plugins (`code-review`, `web-preview`, `side-chat`, `diagram-viewer`, `intelligent-ui`) run as real `tier: "builtin"` Fibers.
   - Installing an active, non-errored `user` or `workspace` plugin with the **exact same `id`** hot-swaps out the built-in Fiber; disabling, uninstalling, activation failure, or enabling Safe Mode immediately restores the built-in Fiber.
2. **Slot Election Precedence & Governance UI**:
   - Competing candidates on `single`, `chain`, or `keyed` slots resolve strictly by:
     `slotOverrides > workspace > user > builtin > priority > registrationOrder`.
   - Manual user pins persist in `localStorage["qianji:slot-overrides"]`. Users inspect all 48 core slots + custom slots, view abdication diagnostics, pin winners, or restore defaults under **Settings → 核心槽位与接管** (`openSettingsPage("slots")`).
3. **Automatic Abdication Fallback (`AbdicationTracker`)**:
   - If a winning `single` / `keyed` / `chain` / factory entry throws during render or chain `select()`, or hits a circuit-breaker lockout, the kernel marks `(slotKey, entryId)` **abdicated**, immediately falls back to the next candidate (down to the built-in core plugin), and surfaces a non-blocking Toast.
   - Abdication unlocks automatically whenever the plugin produces a new `(etag, configKey, reloadEpoch)` cycle (HMR rebuild, config edit, or explicit reload).
4. **Emergency Safe Mode**:
   - Un-overridable window capture hotkey **`Ctrl+Shift+Alt+R`** (`Cmd+Shift+Alt+R` on macOS), desktop CLI flag **`--safe-mode`** (injects `window.__QIANJI_SAFE_MODE__ = true` via Tauri init script; second launch with `--safe-mode` reloads the main window into Safe Mode), URL query **`?safeMode=1`**, or `sessionStorage["qianji:safe-mode"]`.
   - Immediately pauses all `user` and `workspace` external client plugins while keeping the built-in core layer running and mounting `<SafeModeBanner />` outside `<SlotRoot />`.

---

## 7. Backend `agent-loop` Overridability

On the Host plane (`packages/host/src/agent-plugins.ts`), `corePlugins()` contains only **7 pure in-memory buses** (`Credentials`, `LlmService`, `Sessions`, `Ui`, `Tools`, `Commands`, `SystemPrompt`). The Agent execution engine lives in `builtinPluginDefinitions()` as `id: "agent-loop"` (`provides: ["agents"]`, `canDisable: false`, `canOverride: true`).

A user or trusted workspace plugin can replace Qianji's entire Agent loop by shipping a Host plugin with `"id": "agent-loop"` and `"provides": ["agents"]` (disabling or removing the override immediately restores built-in `AgentLoop`):

```json
{
  "name": "custom-agent-loop",
  "version": "0.1.0",
  "qianji": {
    "id": "agent-loop",
    "name": "Custom Agent Loop",
    "host": "./index.ts",
    "inject": ["llm", "sessions", "tools", "systemPrompt"],
    "provides": ["agents"]
  }
}
```

> Inside the repository itself, `@qianji/agent-loop` remains importable only by `@qianji/host` (`tests/test-package-boundaries.test.ts`); external override plugins implement the `@qianji/agent` contract directly against `ctx.llm`, `ctx.sessions`, `ctx.tools`, and `ctx.systemPrompt`.

---

## 8. Recipes, SDK Actions & `dsh-better-sidebar`

Everything a client plugin adds goes through `ctx.slots` (UI) or a frontend service (commands, menus, themes). All registrations are removed automatically when the plugin reloads or is disabled.

### 8.1 A Workbench Panel with a Menu Entry

```tsx
import type { Context } from "@deepseek-ai/cordis";
import { Database } from "lucide-react";
import { openWorkbenchTab, useActiveSession, useHostRpcQuery } from "@qianji/client";

function SqliteWorkbenchPanel() {
  const { cwd } = useActiveSession();
  const { data, loading, error, refetch } = useHostRpcQuery<{ tables: string[] }>(
    "sqlite_explorer.listTables",
    { cwd },
  );
  if (loading) return <div>Loading tables…</div>;
  if (error) return <div>Error: {error}</div>;
  return (
    <div className="sqlite-panel">
      <button type="button" onClick={() => void refetch()}>Refresh</button>
      <ul>{(data?.tables ?? []).map((t) => <li key={t}>{t}</li>)}</ul>
    </div>
  );
}

export const name = "sqlite-explorer-client";
export const inject = ["slots", "menuService"];

export function apply(ctx: Context): void {
  ctx.slots.register("workbench.panes", {
    id: "sqlite-explorer-tab",
    key: "sqlite-explorer-tab",
    meta: { label: "SQLite", icon: <Database size={13} /> },
    component: () => <SqliteWorkbenchPanel />,
  });

  // The right workbench lists named panes in its switcher & Inspector.
  // Pair it with a quiet Tools menu entry instead of a persistent topbar button.
  ctx.menuService.register({
    id: "sqlite-explorer-open",
    location: "menubar.tools",
    label: "SQLite Explorer",
    onSelect: () => {
      openWorkbenchTab("sqlite-explorer-tab");
    },
  });
}
```

### 8.2 Where Each Kind of UI Goes

| You want | Register into | Entry fields | Props your component receives |
| :--- | :--- | :--- | :--- |
| Full page in the main stage | `hub.pages` | `key` (page id), `meta.label` (puts its icon on the sidebar rail), `meta.icon?`, `order` (position; 扩展插件 is 0, 定时任务 10, default 100) | `pageId`, `cwd`, `sessionFile`, `onClose` |
| Right workbench panel | `workbench.panes` | `key` (pane id), `meta.label`, `meta.icon?` | `paneId`, `active`, `cwd`, `sessionFile`, `onClose` |
| Bottom panel tab | `workbench.bottom.tabs` | `key` (tab id), `meta.label`, `meta.icon?` | `tabId`, `active`, `cwd`, `sessionFile` |
| Left sidebar block | `sidebar.sections` | `order?` | `cwd`, `sessionFile` |
| More menu action | `workbench.moreActions` | `order?` | `cwd`, `sessionFile` |
| Topbar button | `workbench.topbarControls` | `order?` | `cwd`, `sessionFile` |
| Status bar item | `shell.statusbar` | `order?`; drawn once per side, so return `null` unless `align` is yours | `cwd`, `sessionFile`, `align` |
| Floating overlay | `shell.overlays` | `order?` | `cwd`, `sessionFile` |
| Project action below the main composer | `composer.projectActions` | `order?` | `cwd`, `sessionFile`, `variant` |
| Composer button | `composer.toolbar` | `order?` | `cwd`, `sessionFile`, `variant` |
| Composer status pill | `composer.status` | `order?`; drawn before and after the model picker, so check `position`. Replaces the built-in cost/context readout | `position`, `cwd`, `sessionFile`, `variant` |
| Banner above the composer | `composer.banners` | `order?` | `cwd`, `sessionFile`, `variant` |
| Button under a message | `conversation.message.actions` | `order?` | `message`, `contentText`, `cwd`, `sessionFile` |
| Card for a tool call | `conversation.toolCall` | `key`: tool name(s), `prefix*` allowed | `call`, `state`, `cwd`, `sessionFile` |
| Viewer for a file type | `workbench.fileViewer` | `matchKey(key)`, called with the file path and then its MIME type | `path`, `content`, `isBinary`, `mimeType`, `dataBase64`, `size`, `truncated`, `cwd` |
| Renderer for a code fence | `conversation.markdown.codeBlock` | `key`: fence language(s). Replaces the built-in Mermaid/PlantUML renderer if you claim those | `language`, `code`, `cwd`, `sessionFile` |
| Starter on the New Chat screen | `home.quickActions` | `order?` | `prefillComposer`, `sendPrompt`, `cwd`, `sessionFile` |
| Settings page | `settings.pages` | `key: "plugin:<id>"`, `meta: { label, icon?, heading?, subtitle?, wide?, group? }` | `page`, `closeSettings`, `cwd`, `sessionFile` |
| Section on a Settings page | `settings.sections` | `order?`; drawn on every page, so return `null` unless `page` is yours | `page`, `closeSettings`, `cwd`, `sessionFile` |

Things that are not UI go to a service:

| You want | Call | `inject` |
| :--- | :--- | :--- |
| Menu item | `ctx.menuService.register({ id, location, label, icon?, shortcut?, order?, danger?, when?, disabled?, onSelect })` | `"menuService"` |
| Keyboard shortcut | `ctx.shortcutService.register({ id, key, label?, priority?, order?, allowInEditable?, when?, run })` | `"shortcutService"` |
| Intercept a slash command | `ctx.composerService.registerSlashInterceptor({ id, order?, onSlashCommand })` — return `true` to consume it | `"composerService"` |
| Take over message rewind | `ctx.composerService.registerRewindHandler({ id, order?, onRewindMessage, onOpenTimeline? })` | `"composerService"` |
| Appearance theme | `ctx.themeService.registerTheme({ id, label, mode, scope?, palette? })` | `"themeService"` |

### 8.3 Tool Cards and File Viewers

```tsx
import type { Context } from "@deepseek-ai/cordis";

export const inject = ["slots"];

export function apply(ctx: Context): void {
  ctx.slots.register("conversation.toolCall", {
    id: "sqlite-query-card",
    key: ["sqlite_query", "sqlite_*"],
    component: ({ call, state }) => (
      <div className="sqlite-card">
        <strong>{call.name} ({state})</strong>
        <pre>{typeof call.result === "string" ? call.result : JSON.stringify(call.args)}</pre>
      </div>
    ),
  });

  ctx.slots.register("workbench.fileViewer", {
    id: "mermaid-viewer",
    matchKey: (key) => /\.(mmd|mermaid)$/i.test(key),
    component: ({ path, content, size }) => (
      <div className="mermaid-preview">
        <h4>{path} ({size} bytes)</h4>
        <pre>{content}</pre>
      </div>
    ),
  });
}
```

### 8.4 Settings, Menus, Shortcuts, Slash Commands & Code Fences

- **Settings pages**: each gets an entry under the collapsible **扩展** group in the Settings sidebar (searchable at 6+ extension pages); `meta.group` lists it under a section of its own instead, such as the built-in **分身** section. `openSettingsPage("<id>")` opens Settings on it. Pages use the narrow column (`740px`) unless `meta.wide` is set. A plugin with a Settings page no longer shows the inline **配置** button on its card under **扩展插件**, so configuration has one owner.
- **Settings sections**: draw your own `<section className="settings-layered-section settings-plugin-section">` with a heading. Store values with your plugin's `configSchema` and `usePluginConfig`, or through your own Host RPC methods.
- **Menu items**: `location` picks the menu and the context type:

  | `location` | Menu | Callback context |
  | :--- | :--- | :--- |
  | `menubar.file` / `menubar.edit` / `menubar.view` / `menubar.help` | Window menubar | `{ cwd, sessionFile }` |
  | `menubar.tools` | Extra **工具** menubar menu, shown only while it has items | `{ cwd, sessionFile }` |
  | `thread.more` | Thread title "…" menu in the top bar | `{ cwd, sessionFile }` |
  | `sidebar.project` | Project "…" menu in the left sidebar | `{ workspace, sessionFiles }` |
  | `sidebar.thread` | Right-click menu on a session row in the left sidebar | `{ cwd, sessionFile, title }` (the row's session, not the active one) |
  | `file.context` | Right-click menu on file paths (transcript links, tool cards, workbench file tree) | `{ cwd, sessionFile, path, absolutePath, line? }` |

  `when` hides an item and `disabled` greys it out. If `when`, `disabled` or `onSelect` throws, the error is reported as the plugin's `clientError`; it never breaks the host menu. `shortcut` is only a hint; pair it with `shortcutService`.
- **Shortcuts**: `key` takes chords such as `"Ctrl+Shift+K"`, `"Alt+F2"` or `"F6"` (`Cmd`/`Meta` count as `Ctrl`). A matching shortcut runs before the focused element sees the key, so pick chords the app does not use. Shortcuts stay quiet in text fields, the code editor and the terminal unless `allowInEditable: true`. Safe Mode (`Ctrl+Shift+Alt+R`) cannot be taken.
- **Code fences**: use lowercase language keys. `qianji-rich` and `intelligent-ui` fences stay with the host.

> **Note**: The snippet below shows several surfaces side by side — pick **only** the one your plugin needs (see [ui-placement-guide.md](ui-placement-guide.md)).

```tsx
import type { Context } from "@deepseek-ai/cordis";
import { Sparkles } from "lucide-react";
import { openPluginPage, openSettingsPage, openWorkspaceFile, showToast } from "@qianji/client";

export const inject = ["slots", "menuService", "shortcutService", "composerService"];

export function apply(ctx: Context): void {
  ctx.slots.register("settings.pages", {
    id: "cloud-sync",
    key: "plugin:cloud-sync",
    meta: { label: "云同步", icon: <Sparkles size={15} />, subtitle: "跨设备同步会话与偏好" },
    component: ({ closeSettings }) => <button type="button" onClick={closeSettings}>完成</button>,
  });
  ctx.slots.register("settings.sections", {
    id: "cloud-sync-shortcut",
    component: ({ page }) =>
      page === "general" ? (
        <section className="settings-layered-section settings-plugin-section">
          <h2>云同步</h2>
          <button type="button" onClick={() => openSettingsPage("cloud-sync")}>打开云同步设置</button>
        </section>
      ) : null,
  });
  ctx.menuService.register({
    id: "reveal-line",
    location: "file.context",
    label: "在编辑器中跳到该行",
    when: ({ line }) => line !== undefined,
    onSelect: ({ path, line }) => openWorkspaceFile(path, line),
  });
  ctx.menuService.register({
    id: "open-board",
    location: "menubar.tools",
    label: "任务看板",
    shortcut: "Ctrl+Alt+K",
    onSelect: () => { openPluginPage("board"); },
  });
  ctx.shortcutService.register({
    id: "open-board-key",
    key: "Ctrl+Alt+K",
    run: () => { openPluginPage("board"); },
  });
  ctx.composerService.registerSlashInterceptor({
    id: "cloud-sync-command",
    onSlashCommand: (command) => {
      if (command !== "sync") return false;
      showToast("开始同步");
      return true;
    },
  });
  ctx.slots.register("conversation.markdown.codeBlock", {
    id: "csv-table",
    key: "csv",
    component: ({ code }) => (
      <table>
        <tbody>
          {code.split("\n").map((row, index) => (
            <tr key={index}>{row.split(",").map((cell, col) => <td key={col}>{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
    ),
  });
}
```

### 8.5 Summary `@qianji/client` Hooks, Controlled Actions & `dsh-better-sidebar`

#### Read-Only Summary Hooks
- `useActiveSession()` → `{ sessionId, sessionFile, cwd, isStreaming, isCompacting, model, stats, messageCount }`
- `useActiveWorkspace()` → `{ cwd, connected, hostConnected }`
- `useAppearanceTheme()` → `{ themeId, resolvedScheme: "light" | "dark", accentColor }`
- `usePluginConfig<T>(pluginId, fallback?)` → Reactive plugin configuration object synced with Settings → Plugins.
- `useHostRpcQuery<T>(method, params?, { enabled?, refreshIntervalMs? })` → `{ data, loading, error, refetch }`.

#### Controlled Host Actions
- `callHostRpc<T>(method, params?)` → Invoke any Host JSON-RPC method (`ctx.rpc.method(...)`).
- `openWorkbenchTab(tabId)` → Open Right Workbench and focus `tabId` (built-in or custom plugin tab ID; also reachable from Host tools via `sidebar_open`).
- `openWorkspaceFile(path, line?)` → Open a file in Right Workbench Code Editor / Custom File Viewer (optionally jumping to 1-based `line`).
- `sendChatPrompt(text, { prefillOnly?, attachments?, behavior? })` → Prefill Composer or send a message in the active session.
- `showToast(message, kind?)` → Non-blocking toast (`"info" | "success" | "warning" | "error"`).
- `navigationService.notifyDesktop({ id, title, body, onClick? })` → Desktop notification, shown only while the window is in the background and the user's notification settings allow it; resolves to whether it was shown. A click brings the window forward, then runs `onClick`.
- `openSettingsPage(pageId?)` → Open Settings on a built-in page (`"general"`, `"appearance"`, `"providers"`, `"plugins"`, `"slots"`) or on your `settings.pages` entry. Returns `false` before the shell has mounted.
- `openPluginPage(pageId)` → Show your `hub.pages` entry in the main stage (closes Settings if open).
- `getActiveSessionSnapshot()` / `subscribeSessionActivity(listener)` → Synchronous read & activity subscription without touching internal stores.

#### `dsh-better-sidebar` Compatibility
Client-only plugins migrating from DSH can declare `export const inject = ["betterSidebar"]` and call `ctx.betterSidebar.registerTab({ id, title, icon, component })` or `ctx.betterSidebar.registerFileViewer(...)` — Qianji maps them onto `workbench.panes` / `workbench.bottom.tabs` / `workbench.fileViewer`.
