/**
 * Built-in & extension settings sidebar navigation for `CoreSettingsShell`
 * (`src/builtin-plugins/core-settings/CoreSettingsNav.tsx`).
 */
import { useState, type ReactElement, type ReactNode } from "react";
import { ArrowLeft, ChevronDown, Search } from "lucide-react";

export interface SettingsNavEntry {
  readonly id: string;
  readonly label: string;
  readonly heading: string;
  readonly subtitle: string;
  readonly icon: ReactNode;
  readonly wide: boolean;
  readonly contributedBy?: string;
  /** The sidebar section listing the page; pages without one go under 扩展. */
  readonly group?: string;
}

export const EXTENSION_NAV_GROUP = "扩展";

export interface CoreSettingsNavProps {
  readonly isPage: boolean;
  readonly shownPage: string;
  readonly shortcutLabel?: string;
  readonly builtinNav: readonly SettingsNavEntry[];
  readonly extensionNav: readonly SettingsNavEntry[];
  readonly onSelectPage: (pageId: string) => void;
  readonly onClose: () => void;
}

export function CoreSettingsNav({
  isPage,
  shownPage,
  shortcutLabel = "Ctrl+,",
  builtinNav,
  extensionNav,
  onSelectPage,
  onClose,
}: CoreSettingsNavProps): ReactElement {
  // A section the user opened or folded stays so; otherwise only 扩展 starts open.
  const [openChoices, setOpenChoices] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [extFilterQuery, setExtFilterQuery] = useState("");
  const [lastSyncedPage, setLastSyncedPage] = useState<string | null>(null);

  // Opening a page in a folded section opens the section, from the first render on.
  if (lastSyncedPage !== shownPage) {
    setLastSyncedPage(shownPage);
    const shown = extensionNav.find((item) => item.id === shownPage);
    if (shown !== undefined) {
      const shownGroup = shown.group ?? EXTENSION_NAV_GROUP;
      if (openChoices.get(shownGroup) !== true) {
        setOpenChoices(new Map(openChoices).set(shownGroup, true));
      }
      const needle = extFilterQuery.trim().toLowerCase();
      if (
        needle !== ""
        && !`${shown.label} ${shown.heading} ${shown.contributedBy ?? ""}`.toLowerCase().includes(needle)
      ) {
        setExtFilterQuery("");
      }
    }
  }

  // Pages that name a section sit in it, before 扩展; the rest are extensions.
  const groups = new Map<string, SettingsNavEntry[]>();
  for (const item of extensionNav) {
    const name = item.group ?? EXTENSION_NAV_GROUP;
    groups.set(name, [...(groups.get(name) ?? []), item]);
  }
  const groupNames = [...groups.keys()].sort(
    (a, b) => Number(a === EXTENSION_NAV_GROUP) - Number(b === EXTENSION_NAV_GROUP),
  );
  const isOpen = (name: string): boolean => openChoices.get(name) ?? name === EXTENSION_NAV_GROUP;
  const toggleGroup = (name: string): void => {
    setOpenChoices(new Map(openChoices).set(name, !isOpen(name)));
  };

  const extNeedle = extFilterQuery.trim().toLowerCase();
  const filterExtensions = (items: readonly SettingsNavEntry[]): readonly SettingsNavEntry[] =>
    extNeedle === ""
      ? items
      : items.filter((item) =>
          item.id === shownPage
          || `${item.label} ${item.heading} ${item.contributedBy ?? ""}`.toLowerCase().includes(extNeedle),
        );

  const renderNavButton = (item: SettingsNavEntry): ReactElement => {
    const isActive = shownPage === item.id;
    return (
      <button
        key={item.id}
        type="button"
        className={isActive ? "active" : ""}
        data-settings-page={item.id}
        data-testid={`settings-nav-${item.id}`}
        data-qj-contributed-by={item.contributedBy}
        onClick={() => onSelectPage(item.id)}
      >
        {isActive && <span className="settings-nav-pill" aria-hidden="true" />}
        {item.icon}
        <span>{item.label}</span>
      </button>
    );
  };

  return (
    <aside className="settings-navigation">
      {isPage && (
        <button
          type="button"
          className="settings-back-btn"
          onClick={onClose}
          title="返回应用 (Esc)"
          aria-label="返回应用"
        >
          <ArrowLeft size={15} strokeWidth={1.9} />
          <span>返回应用</span>
        </button>
      )}
      <div className="settings-modal-brand">设置</div>

      <nav className="settings-nav-scroll" aria-label="设置分类">
        {builtinNav.map(renderNavButton)}
        {groupNames.map((name) => {
          const items = groups.get(name) ?? [];
          const open = isOpen(name);
          const isExtensions = name === EXTENSION_NAV_GROUP;
          const shown = isExtensions ? filterExtensions(items) : items;
          return (
            <div key={name} className="settings-nav-group" data-settings-nav-group={name}>
              <div className="settings-nav-group-header">
                <button
                  type="button"
                  className="settings-nav-group-toggle"
                  aria-expanded={open}
                  onClick={() => toggleGroup(name)}
                >
                  <span className="settings-nav-group-label">{name}</span>
                  <span className="settings-nav-group-meta">
                    {items.length > 1 && <em className="settings-nav-group-count">{items.length}</em>}
                    <ChevronDown size={12} className={open ? "is-open" : ""} aria-hidden="true" />
                  </span>
                </button>
              </div>
              {open && (
                <>
                  {isExtensions && items.length >= 6 && (
                    <div className="settings-nav-filter-wrap">
                      <Search size={12.5} aria-hidden="true" />
                      <input
                        type="search"
                        className="settings-nav-filter-input"
                        value={extFilterQuery}
                        onChange={(event) => setExtFilterQuery(event.target.value)}
                        placeholder="筛选扩展设置…"
                        aria-label="筛选扩展设置"
                      />
                    </div>
                  )}
                  {shown.length > 0
                    ? shown.map(renderNavButton)
                    : <div className="settings-nav-empty">无匹配扩展</div>}
                </>
              )}
            </div>
          );
        })}
      </nav>

      <div className="settings-nav-footer">
        <span className="settings-nav-app">千机</span>
        <kbd>{shortcutLabel}</kbd>
      </div>
    </aside>
  );
}
