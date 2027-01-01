export type AppearanceScope = "builtin" | "user" | "project";

export interface ThemePalette {
  app: string;
  panel: string;
  panelStrong: string;
  panelSoft: string;
  hover: string;
  active: string;
  border: string;
  borderStrong: string;
  text: string;
  text2: string;
  text3: string;
  accent: string;
  accentText: string;
  sidebar: string;
}

export interface AppearanceThemeDefinition {
  id: string;
  label: string;
  mode: "system" | "light" | "dark";
  scope: AppearanceScope;
  sourcePath?: string;
  palette?: ThemePalette;
}

export interface AppearanceCatalog {
  themes: AppearanceThemeDefinition[];
}

export const LIGHT_PALETTE: ThemePalette = {
  app: "#ffffff",
  sidebar: "#f6f7f9",
  panel: "#ffffff",
  panelSoft: "#f7f8fa",
  panelStrong: "#eff1f4",
  hover: "#eff1f4",
  active: "#e6e9ef",
  border: "#e5e7eb",
  borderStrong: "#dde0e5",
  text: "#1e2025",
  text2: "#363b44",
  text3: "#626975",
  accent: "#212329",
  accentText: "#ffffff",
};

export const DARK_PALETTE: ThemePalette = {
  app: "#1b1d21",
  sidebar: "#15171a",
  panel: "#25282d",
  panelSoft: "#23262b",
  panelStrong: "#2b2e34",
  hover: "#2b2e34",
  active: "#31343a",
  border: "#33373e",
  borderStrong: "#41454e",
  text: "#f3f4f7",
  text2: "#d8dbe2",
  text3: "#b6bcc7",
  accent: "#f1f2f5",
  accentText: "#202126",
};

export const BUILTIN_APPEARANCE_CATALOG: AppearanceCatalog = {
  themes: [
    { id: "system", label: "跟随系统", mode: "system", scope: "builtin" },
    { id: "light", label: "浅色", mode: "light", scope: "builtin", palette: LIGHT_PALETTE },
    { id: "dark", label: "深色", mode: "dark", scope: "builtin", palette: DARK_PALETTE },
  ],
};

export function mergeAppearanceCatalog(themes: readonly AppearanceThemeDefinition[]): AppearanceCatalog {
  if (themes.length === 0) return BUILTIN_APPEARANCE_CATALOG;
  const byId = new Map(BUILTIN_APPEARANCE_CATALOG.themes.map((item) => [item.id, item]));
  const ordered = [...themes].sort((left, right) => {
    const rank = (scope: AppearanceScope) => scope === "project" ? 2 : scope === "user" ? 1 : 0;
    return rank(left.scope) - rank(right.scope);
  });
  for (const item of ordered) byId.set(item.id, item);
  return { themes: [...byId.values()] };
}

export function resolveAppearanceTheme(
  catalog: AppearanceCatalog,
  id: string,
  systemDark: boolean,
): AppearanceThemeDefinition {
  const selected = catalog.themes.find((theme) => theme.id === id)
    ?? catalog.themes.find((theme) => theme.id === "system")
    ?? BUILTIN_APPEARANCE_CATALOG.themes[0];
  if (selected.mode !== "system") return selected;
  const resolvedId = systemDark ? "dark" : "light";
  return catalog.themes.find((theme) => theme.id === resolvedId)
    ?? BUILTIN_APPEARANCE_CATALOG.themes.find((theme) => theme.id === resolvedId)
    ?? BUILTIN_APPEARANCE_CATALOG.themes[0];
}

export function buildThemeCssVariables(palette: ThemePalette): Record<string, string> {
  return {
    "--qj-bg-app": palette.app,
    "--qj-bg-canvas": palette.app,
    "--qj-bg-sidebar": palette.sidebar,
    "--qj-bg-surface": palette.panel,
    "--qj-bg-subtle": palette.panelSoft,
    "--qj-bg-elevated": palette.panelStrong,
    "--qj-bg-hover": palette.hover,
    "--qj-bg-active": palette.active,
    "--qj-border-default": palette.border,
    "--qj-border-strong": palette.borderStrong,
    "--pi-stage-border": palette.border,
    "--qj-text-primary": palette.text,
    "--qj-text-secondary": palette.text2,
    "--qj-text-muted": palette.text3,
    "--qj-text-inverse": palette.app,
    "--qj-brand-primary": palette.accent,
    "--qj-brand-contrast": palette.accentText,
    "--app": palette.app,
    "--panel": palette.panel,
    "--panel-strong": palette.panelStrong,
    "--panel-soft": palette.panelSoft,
    "--hover": palette.hover,
    "--active": palette.active,
    "--border": palette.border,
    "--border-strong": palette.borderStrong,
    "--text": palette.text,
    "--text-2": palette.text2,
    "--text-3": palette.text3,
    "--accent": palette.accent,
    "--accent-custom": palette.accent,
    "--accent-text": palette.accentText,
    "--sidebar-bg": palette.sidebar,
    "--sidebar-text": palette.text2,
    "--thread-muted": palette.text3,
  };
}
