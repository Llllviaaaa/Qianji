# CSS `@layer` + `@scope` Isolation, Global Skins & `--qj-*` Design Tokens

## 1. How Qianji Isolates Plugin Styles

Qianji enforces a deterministic CSS cascade order in `src/styles/index.css`:

```css
@layer theme, base, plugin-ui, legacy, skin, components, plugin-skin, utilities;
```

### Default Scoped Channel (`@layer plugin-ui`)
When a client plugin calls `ctx.styles.inject(css, key?)` — or imports a relative `./styles.css` file — Qianji automatically wraps the stylesheet in:

```css
@layer plugin-ui {
  @scope ([data-qj-plugin="<plugin-id>"]) {
    /* your plugin CSS (`:root` rewritten to `:scope`) */
  }
}
```

### Opt-In Global Skin Channel (`@layer plugin-skin`)
For full-app skin plugins (`template: "global-skin"`), `import "./skin.global.css"` (any `*.global.css` file) or `ctx.styles.injectGlobal(css, key?)` wraps rules in unscoped `@layer plugin-skin { ... }`, sitting **above** host `legacy`, `skin`, and `components` and **below** Tailwind `utilities`. All injected sheets clean up and roll back automatically on HMR or plugin unload.

### Rules for Stable Plugin Styling
1. **Never inject raw `<style>` tags into `document.head`**. Always use `ctx.styles.inject(css)` / `import "./styles.css"` (scoped) or `ctx.styles.injectGlobal(css)` / `import "./skin.global.css"` (global skin).
2. **Never write `:root` or `body` overrides** inside ordinary widget CSS (use `registerTheme` for color themes, or `*.global.css` only when building an explicit global skin plugin).
3. **Never hardcode hex colors** like `#ffffff` or `#111111` for surfaces/text — always reference `--qj-*` semantic tokens so light mode, dark mode, and custom user skins work without code changes.
4. **Use concise class names** (e.g. `.card`, `.toolbar`, `.badge`) safely in scoped CSS: `@scope ([data-qj-plugin="<plugin-id>"])` prevents collisions with host classes and other plugins.

---

## 2. Semantic `--qj-*` Theme Tokens

Call `qianji_inspect(topic: "theme_tokens")` anytime to inspect the live token list. Core tokens available everywhere (`src/styles/tokens.css`):

### Surfaces & Backgrounds
- `--qj-bg-app`: Main application canvas background
- `--qj-bg-canvas`: Primary stage canvas alias (`var(--qj-bg-app)`)
- `--qj-bg-sidebar`: Left navigation sidebar surface
- `--qj-bg-surface`: Panel, card, and drawer surface
- `--qj-bg-subtle`: Muted code block / secondary container fill
- `--qj-bg-elevated`: Floating popover, modal, and dropdown surface
- `--qj-bg-hover`: Interactive hover background
- `--qj-bg-active`: Selected / pressed item background

### Typography
- `--qj-text-primary`: Primary body & heading text
- `--qj-text-secondary`: Supporting descriptions & metadata
- `--qj-text-muted`: Placeholders, timestamps, subtle hints
- `--qj-text-inverse`: Inverse text on high-contrast fills
- `--qj-font-sans`: UI sans-serif font family
- `--qj-font-mono`: Monospace code font family
- `--qj-font-serif`: Display serif (Noto Serif SC) for one-off greetings; not for body text

### Borders & Radii
- `--qj-border-subtle`: Low-contrast inner hairline border
- `--qj-border-default`: Standard 1px hairline divider / card border
- `--qj-border-strong`: Emphasized or focused container border
- `--qj-radius-2xs`: `4px` (tags, tiny chips)
- `--qj-radius-xs`: `6px` (small controls, inline buttons)
- `--qj-radius-sm`: `8px` (buttons, inputs, list rows)
- `--qj-radius-md`: `12px` (cards, menus, panels)
- `--qj-radius-lg`: `16px` (large panels, the composer)
- `--qj-radius-xl`: `24px` (dialogs, sheets)
- `--qj-radius-pill`: `9999px` (pills; use `50%` for circles)

Pick a step instead of writing a pixel radius. Only 1–3px (hairlines, bubble tails) stay literal.

### Type Scale
Pick a step instead of writing a pixel `font-size`; 12–13px carry most UI text.
- `--qj-fs-3xs` `10px`, `--qj-fs-2xs` `11px`, `--qj-fs-xs` `12px` (captions, metadata)
- `--qj-fs-sm` `13px` (rows, nav, controls), `--qj-fs-md` `14px` (titles of a row or card), `--qj-fs-lg` `15px` (section headings)
- `--qj-fs-xl` `16px`, `--qj-fs-2xl` `18px`, `--qj-fs-3xl` `20px`, `--qj-fs-4xl` `22px` (page title), `--qj-fs-5xl` `24px`, `--qj-fs-6xl` `28px`, `--qj-fs-display` `34px` (hero greeting only)

### Brand & Semantic Status
- `--qj-brand-primary`: User's active accent color
- `--qj-brand-hover`: Interactive hover tint for brand fills
- `--qj-brand-soft`: Translucent accent tint (`12%`–`14%` mix) for active pills/chips
- `--qj-brand-contrast`: High-contrast foreground on brand fills
- `--qj-status-success`: Positive / connected / passed state
- `--qj-status-warning`: Caution / pending approval state
- `--qj-status-danger`: Error / destructive action state
- `--qj-status-info`: Informational highlight state

---

## 3. Clean Card & Button Pattern

```tsx
const WIDGET_CSS = `
.card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: var(--qj-radius-md);
  border: 1px solid var(--qj-border-default);
  background: var(--qj-bg-surface);
  color: var(--qj-text-primary);
}
.meta {
  font-size: 12px;
  color: var(--qj-text-secondary);
}
.action-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: var(--qj-radius-sm);
  border: 1px solid var(--qj-border-default);
  background: var(--qj-bg-elevated);
  color: var(--qj-text-primary);
  font-size: 12px;
  cursor: pointer;
}
.action-btn:hover {
  background: var(--qj-bg-hover);
}
`;
```
