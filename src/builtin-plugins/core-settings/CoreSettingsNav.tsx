import { useEffect, useRef, useState, type ReactElement } from "react";
import { ArrowLeft, ChevronDown, Search, X } from "lucide-react";
import { COMMON, EXTENSIONS } from "./featureCatalog";
import { groupSettings, matchingField, searchSettings, type SettingsNavEntry } from "./settingsEntries";

export { searchSettings, type SettingsNavEntry } from "./settingsEntries";

interface CoreSettingsNavProps {
  readonly isPage: boolean;
  readonly shownPage: string;
  readonly shortcutLabel?: string;
  readonly builtinNav: readonly SettingsNavEntry[];
  readonly extensionNav: readonly SettingsNavEntry[];
  readonly searchOnly?: readonly SettingsNavEntry[];
  readonly onSelectPage: (pageId: string, field?: string) => void;
  readonly onClose: () => void;
}

export function CoreSettingsNav({
  isPage, shownPage, shortcutLabel = "Ctrl+,", builtinNav, extensionNav, searchOnly = [], onSelectPage, onClose,
}: CoreSettingsNavProps): ReactElement {
  const [openChoices, setOpenChoices] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [query, setQuery] = useState("");
  const [lastShown, setLastShown] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const nav = useRef<HTMLElement>(null);
  const selected = extensionNav.find(item => item.id === shownPage);
  const selectedGroup = selected ? selected.group ?? EXTENSIONS : undefined;
  const selectionKey = JSON.stringify([shownPage, selectedGroup]);
  if (lastShown !== selectionKey) {
    setLastShown(selectionKey);
    if (selectedGroup && openChoices.get(selectedGroup) === false) {
      const choices = new Map(openChoices);
      choices.delete(selectedGroup);
      setOpenChoices(choices);
    }
  }

  const groups = groupSettings(extensionNav);
  const groupNames = [...groups.keys()];
  const searching = query.trim() !== "";
  const hits = searching ? searchSettings([...builtinNav, ...extensionNav, ...searchOnly], query) : [];
  const choose = (item: SettingsNavEntry) => {
    setQuery("");
    onSelectPage(item.id, matchingField(item, query)?.key);
  };

  useEffect(() => {
    if (searching) {
      if (nav.current) nav.current.scrollTop = 0;
      return;
    }
    const list = nav.current;
    if (!list) return;
    const reveal = () => list.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView?.({ block: "nearest" });
    reveal();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [selectionKey, searching]);
  useEffect(() => {
    const find = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !(event.ctrlKey || event.metaKey)
        || event.key.toLowerCase() !== "f" || document.querySelector("[data-escape-layer]")) return;
      event.preventDefault();
      search.current?.focus();
      search.current?.select();
    };
    if (typeof window === "undefined") return;
    window.addEventListener("keydown", find);
    return () => window.removeEventListener("keydown", find);
  }, []);

  const renderNavButton = (item: SettingsNavEntry): ReactElement => {
    const active = shownPage === item.id;
    const hint = item.sourceLabel ?? (searching && (matchingField(item, query)?.label ?? item.group));
    return (
      <button key={item.id} type="button" className={active ? "active" : ""}
        aria-current={active ? "page" : undefined}
        data-settings-page={item.id}
        data-testid={`settings-nav-${item.id}`}
        data-qj-contributed-by={item.contributedBy}
        title={item.heading}
        onClick={() => choose(item)}>
        {active && <span className="settings-nav-pill" aria-hidden="true" />}
        {item.icon}
        <span className="settings-nav-name">{item.label}
          {hint && <small>{hint}</small>}
        </span>
      </button>
    );
  };

  return (
    <aside className="settings-navigation">
      {isPage ? (
        <button type="button" className="settings-back-btn" onClick={onClose}
          title="返回应用 (Esc)" aria-label="返回应用">
          <ArrowLeft size={15} strokeWidth={1.9} /><span>返回应用</span>
        </button>
      ) : <div className="settings-modal-brand">设置</div>}
      <div className="settings-nav-filter-wrap">
        <Search size={15} aria-hidden="true" />
        <input type="search" ref={search} autoFocus className="settings-nav-filter-input" value={query}
          placeholder="搜索设置" aria-label="搜索设置" aria-keyshortcuts="Control+f Meta+f"
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape" && query) {
              event.preventDefault();
              event.stopPropagation();
              setQuery("");
            } else if (event.key === "Enter" && hits[0]) {
              event.preventDefault();
              choose(hits[0]);
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              nav.current?.querySelector<HTMLButtonElement>("[data-settings-page]")?.focus();
            }
          }}
        />
        {query ? <button type="button" aria-label="清空设置搜索" onClick={() => {
          setQuery("");
          search.current?.focus();
        }}><X size={14} /></button> : <kbd>{/cmd|⌘|meta/i.test(shortcutLabel) ? "⌘ F" : "Ctrl F"}</kbd>}
      </div>
      <nav className={`settings-nav-scroll${searching ? " is-searching" : ""}`} aria-label="设置分类" ref={nav}
        onKeyDown={event => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
          const index = buttons.findIndex(button => button === event.target);
          if (index < 0) return;
          event.preventDefault();
          if (index === 0 && event.key === "ArrowUp") search.current?.focus();
          else buttons[index + (event.key === "ArrowUp" ? -1 : 1)]?.focus();
        }}>
        {searching ? <>
          <div className="settings-nav-match" role="status">
            {hits.length ? `找到 ${hits.length} 项设置` : "没有匹配的设置，试试其他关键词。"}
          </div>
          {hits.map(renderNavButton)}
        </> : <>
          {builtinNav.map(renderNavButton)}
          {groupNames.map(name => {
            const items = groups.get(name) ?? [];
            const open = openChoices.get(name) ?? (selectedGroup === name || [COMMON, EXTENSIONS].includes(name));
            return (
              <div key={name} className="settings-nav-group" data-settings-nav-group={name}>
                <div className="settings-nav-group-header">
                  <button type="button" className="settings-nav-group-toggle" aria-expanded={open}
                    onClick={() => setOpenChoices(new Map(openChoices).set(name, !open))}>
                    <span className="settings-nav-group-label">{name}</span>
                    <span className="settings-nav-group-meta">
                      {items.length > 1 && <em className="settings-nav-group-count">{items.length}</em>}
                      <ChevronDown size={13} className={open ? "is-open" : ""} aria-hidden="true" />
                    </span>
                  </button>
                </div>
                {open && items.map(renderNavButton)}
              </div>
            );
          })}
        </>}
      </nav>
      <div className="settings-nav-footer"><span className="settings-nav-app">千机</span><kbd>{shortcutLabel}</kbd></div>
    </aside>
  );
}
