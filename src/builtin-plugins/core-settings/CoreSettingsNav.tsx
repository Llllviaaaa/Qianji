import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { ArrowLeft, ChevronDown, Search, X } from "lucide-react";
import { CHAT, COMMON, DEV, EXTENSIONS, TASKS, type SettingField } from "./featureCatalog";

export interface SettingsNavEntry {
  readonly id: string;
  readonly label: string;
  readonly heading: string;
  readonly subtitle: string;
  readonly icon: ReactNode;
  readonly wide: boolean;
  readonly contributedBy?: string;
  readonly group?: string;
  readonly keywords?: string;
  readonly fields?: readonly SettingField[];
}

const groupOrder = [COMMON, CHAT, TASKS, DEV];
const builtInSearch: Record<string, string> = {
  general: "桌面系统通知 快捷键 Ctrl Enter 发送消息 换行 防止休眠 防止系统休眠 默认外部编辑器 默认目录 默认工作目录 后台 插队 排队 排队下一轮 立即引导 检查更新 应用更新 更新方式 自动下载",
  appearance: "深色模式 浅色模式 暗色 亮色 对话阅读字号 全局界面缩放 消息密度 侧边栏 切换左侧栏快捷键 弹窗 设置页面展示方式 思考 推理",
  providers: "API Key 密钥 供应商 接口地址 提供商 默认模型 模型配置 思考强度 定价 价格 协作 分工",
  plugins: "安装 更新 市场 信任 启用 停用 卸载 项目插件",
  slots: "异常 冲突 默认 恢复 接管",
};

export function searchSettings(items: readonly SettingsNavEntry[], query: string) {
  const words = query.trim().toLowerCase().split(/\s+/);
  const rank = (item: SettingsNavEntry) => {
    const title = [item.label, item.heading, item.contributedBy].join(" ").toLowerCase();
    const all = [title, item.group, item.subtitle, item.keywords, builtInSearch[item.id]].join(" ").toLowerCase();
    if (!words.every(word => all.includes(word))) return -1;
    if (item.label.toLowerCase() === words.join(" ")) return 0;
    if (words.every(word => title.includes(word))) return 1;
    return matchingField(item, query) ? 2 : 3;
  };
  return items.map(item => ({ item, rank: rank(item) }))
    .filter(hit => hit.rank >= 0).sort((a, b) => a.rank - b.rank).map(hit => hit.item);
}

/** Jump to a control only for an unambiguous match. A page title still opens the whole page. */
function matchingField(item: SettingsNavEntry, query: string): SettingField | undefined {
  const phrase = query.trim().toLowerCase();
  if (!item.fields || !phrase || item.label.toLowerCase().includes(phrase)) return;
  const title = [item.label, item.heading, item.group].join(" ").toLowerCase();
  const terms = phrase.split(/\s+/).filter(term => !title.includes(term));
  if (!terms.length) return;
  const exact = item.fields.find(field => [field.key, field.label].some(value => value.toLowerCase() === terms.join(" ")));
  if (exact) return exact;
  const matches = item.fields.filter(field => {
    const text = [field.key, field.label, field.description].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });
  return matches.length === 1 ? matches[0] : undefined;
}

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

  const groups = new Map<string, SettingsNavEntry[]>();
  for (const item of extensionNav) {
    const name = item.group ?? EXTENSIONS;
    groups.set(name, [...(groups.get(name) ?? []), item]);
  }
  const groupRank = (name: string) => name === EXTENSIONS ? 99 : groupOrder.includes(name) ? groupOrder.indexOf(name) : 10;
  const groupNames = [...groups.keys()].sort((a, b) => groupRank(a) - groupRank(b));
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
    const hint = searching && (matchingField(item, query)?.label ?? item.group);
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
        <input type="search" ref={search} className="settings-nav-filter-input" value={query}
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
