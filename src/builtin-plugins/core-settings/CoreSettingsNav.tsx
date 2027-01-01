import { useEffect, useRef, useState, type ReactElement } from "react";
import { ArrowLeft, Search, X } from "lucide-react";
import { buildSettingsGroups } from "./settingsDirectory";
import { matchingField, searchSettings, type SettingsNavEntry } from "./settingsEntries";

export { searchSettings, type SettingsNavEntry } from "./settingsEntries";

declare const __QJ_DESKTOP_VERSION__: string;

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
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const nav = useRef<HTMLElement>(null);
  const { groups, top, bots } = buildSettingsGroups([...builtinNav, ...extensionNav, ...searchOnly]);
  const current = top.some(item => item.id === shownPage) ? shownPage
    : bots.some(item => item.id === shownPage) ? "bot:general" : "advanced";
  const searching = query.trim() !== "";
  const hits = searching ? searchSettings([...builtinNav, ...extensionNav, ...searchOnly].map(item => {
    const title = top.find(entry => entry.id === item.id);
    return title && title.label !== item.label
      ? { ...title, keywords: [item.label, item.keywords].join(" ") } : item;
  }), query) : [];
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
  }, [current, searching, top.length]);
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
    const active = (searching ? shownPage : current) === item.id;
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
          title="返回工作区 (Esc)" aria-label="返回工作区">
          <ArrowLeft size={15} strokeWidth={1.9} /><span>返回工作区</span><kbd>Esc</kbd>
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
          {groups.map(section => (
            <div key={section.name} className="settings-nav-group" data-settings-nav-group={section.name}>
              <div className="settings-nav-group-header">
                <span className="settings-nav-group-label">{section.name}</span>
              </div>
              {section.entries.map(renderNavButton)}
            </div>
          ))}
        </>}
      </nav>
      <div className="settings-nav-footer"><span className="dsh-claude-brand-mark" aria-hidden />
        <span className="settings-nav-app" title={`打开设置 (${shortcutLabel})`}>千机</span>
        {typeof __QJ_DESKTOP_VERSION__ === "string" && <small>v{__QJ_DESKTOP_VERSION__}</small>}</div>
    </aside>
  );
}
