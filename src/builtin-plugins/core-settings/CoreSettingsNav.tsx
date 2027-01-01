import { useEffect, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ChevronRight, CornerDownLeft, Maximize2, Minimize2, Search, X } from "lucide-react";
import { buildSettingsGroups } from "./settingsDirectory";
import { matchingField, searchSettings, type SettingsNavEntry } from "./settingsEntries";

export { searchSettings, type SettingsNavEntry } from "./settingsEntries";

declare const __QJ_DESKTOP_VERSION__: string;

interface CoreSettingsNavProps {
  readonly indexing?: boolean;
  readonly results?: HTMLDivElement | null;
  readonly isPage: boolean;
  readonly shownPage: string;
  readonly shortcutLabel?: string;
  readonly builtinNav: readonly SettingsNavEntry[];
  readonly extensionNav: readonly SettingsNavEntry[];
  readonly searchOnly?: readonly SettingsNavEntry[];
  readonly onSelectPage: (pageId: string, field?: string) => void;
  readonly toggleMode?: () => void;
  readonly onClose: () => void;
}

export function CoreSettingsNav({
  indexing = false, results, isPage, shownPage, shortcutLabel = "Ctrl+,", builtinNav, extensionNav, searchOnly = [], onSelectPage, onClose, toggleMode,
}: CoreSettingsNavProps): ReactElement {
  const [query, setQuery] = useState("");
  const pending = useRef<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const nav = useRef<HTMLElement>(null);
  const { groups, top, bots } = buildSettingsGroups([...builtinNav, ...extensionNav, ...searchOnly]);
  const current = top.some(item => item.id === shownPage) ? shownPage
    : bots.some(item => item.id === shownPage) ? "bot:general" : "advanced";
  const searching = query.trim() !== "";
  const hits = searching ? searchSettings([...builtinNav, ...extensionNav, ...searchOnly].map(item => {
    if (item.id === "bot:channels" && /飞书|feishu/i.test(query)) {
      return { ...item, label: "飞书机器人", heading: "消息渠道", keywords: "飞书机器人 Feishu Webhook 地址 连接群机器人" };
    }
    const title = top.find(entry => entry.id === item.id);
    return title && title.label !== item.label
      ? { ...title, keywords: [item.label, item.keywords].join(" ") } : item;
  }), query) : [];
  const choose = (item: SettingsNavEntry) => {
    pending.current = null;
    setQuery("");
    const channel = item.id === "bot:channels" && /飞书|feishu/i.test(query);
    onSelectPage(item.id, channel ? "channel-feishu" : matchingField(item, query)?.key);
  };

  // A query can match fields supplied by the host after the static page list has mounted.
  useEffect(() => {
    if (indexing || pending.current === null) return;
    const request = pending.current;
    const frame = requestAnimationFrame(() => {
      if (request !== pending.current) return;
      pending.current = null;
      if (query === request && hits[0] && document.activeElement === search.current) choose(hits[0]);
    });
    return () => cancelAnimationFrame(frame);
  });

  useEffect(() => {
    if (searching) {
      results?.scrollTo?.({ top: 0 });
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
  }, [current, query, results, searching, top.length]);
  useEffect(() => {
    const find = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !(event.ctrlKey || event.metaKey)
        || event.key.toLowerCase() !== "f" || document.querySelector("[data-escape-layer]:not(.qj-result-list)")) return;
      event.preventDefault();
      search.current?.focus();
      search.current?.select();
    };
    if (typeof window === "undefined") return;
    window.addEventListener("keydown", find);
    return () => window.removeEventListener("keydown", find);
  }, []);

  const renderNavButton = (item: SettingsNavEntry): ReactElement => {
    const active = !searching && current === item.id;
    const hint = item.sourceLabel;
    return (
      <button key={item.id} type="button" className={active ? "active" : ""}
        aria-current={active ? "page" : undefined}
        data-settings-page={item.id}
        data-testid={`settings-nav-${item.id}`}
        data-qj-contributed-by={item.contributedBy}
        title={item.heading}
        onClick={() => { pending.current = null; setQuery(""); onSelectPage(item.id); }}>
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
          onBlur={() => { pending.current = null; }}
          onChange={event => { pending.current = null; setQuery(event.target.value); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape" && query) {
              event.preventDefault();
              event.stopPropagation();
              setQuery("");
            } else if (event.key === "Enter" && searching) {
              event.preventDefault();
              if (indexing) pending.current = query;
              else if (hits[0]) choose(hits[0]);
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              (searching ? results : nav.current)?.querySelector<HTMLButtonElement>("[data-settings-page]")?.focus();
            }
          }}
        />
        {query ? <button type="button" aria-label="清空设置搜索" onClick={() => {
          setQuery("");
          search.current?.focus();
        }}><X size={14} /></button> : <kbd>{/cmd|⌘|meta/i.test(shortcutLabel) ? "⌘ F" : "Ctrl F"}</kbd>}
      </div>
      <nav className="settings-nav-scroll" aria-label="设置分类" ref={nav}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape" && query) {
            event.preventDefault();
            event.stopPropagation();
            setQuery("");
            search.current?.focus();
            return;
          }
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
          const index = buttons.findIndex(button => button === event.target);
          if (index < 0) return;
          event.preventDefault();
          if (index === 0 && event.key === "ArrowUp") search.current?.focus();
          else buttons[index + (event.key === "ArrowUp" ? -1 : 1)]?.focus();
        }}>
          {groups.map(section => (
            <div key={section.name} className="settings-nav-group" data-settings-nav-group={section.name}>
              <div className="settings-nav-group-header">
                <span className="settings-nav-group-label">{section.name}</span>
              </div>
              {section.entries.map(renderNavButton)}
            </div>
          ))}
      </nav>
      {searching && results && createPortal(
        <section className="qj-result-list" aria-label="设置搜索结果" data-escape-layer onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setQuery("");
            search.current?.focus();
            return;
          }
          if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
          const items = Array.from(event.currentTarget.querySelectorAll("button"));
          const index = items.findIndex(button => button === event.target);
          if (index < 0) return;
          event.preventDefault();
          if (event.key === "Home") items[0]?.focus();
          else if (event.key === "End") items.at(-1)?.focus();
          else if (event.key === "ArrowUp" && !index) search.current?.focus();
          else items[index + (event.key === "ArrowUp" ? -1 : 1)]?.focus();
        }}>
          <h1>搜索结果</h1>
          <p className="settings-nav-match" role="status">
            {indexing ? "正在加载插件设置…" : hits.length ? "与「" + query.trim() + "」有关的设置" : "没有匹配的设置，试试其他关键词。"}
          </p>
          {hits.map((item, index) => {
            const field = matchingField(item, query);
            const channel = item.id === "bot:channels" && /飞书|feishu/i.test(query);
            const path = channel ? ["消息渠道", "连接飞书机器人"] :
              [item.sourceLabel ?? item.group ?? "设置", field?.label || item.heading];
            return <button key={item.id} type="button" data-settings-page={item.id} data-qj-contributed-by={item.contributedBy}
              onClick={() => choose(item)}>
              <span className="qj-result-icon">{item.icon}</span>
              <span><strong>{item.label}</strong><small>{path.filter(Boolean).join("　/　")}</small></span>
              {index === 0 ? <CornerDownLeft size={17} /> : <ChevronRight size={17} />}
            </button>;
          })}
        </section>, results)}

      <div className="settings-nav-footer"><span className="dsh-claude-brand-mark" aria-hidden />
        <span className="settings-nav-app" title={`打开设置 (${shortcutLabel})`}>千机</span>
        {toggleMode && <button type="button" className="settings-mode-toggle-btn"
          onClick={toggleMode} title={isPage ? "切换为居中弹窗" : "切换为独立页面"}
          aria-label={isPage ? "切换为居中弹窗" : "切换为独立页面"}>
          {isPage ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>}
        {typeof __QJ_DESKTOP_VERSION__ === "string" && <small>v{__QJ_DESKTOP_VERSION__}</small>}</div>
    </aside>
  );
}
