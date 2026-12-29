import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Check, FolderOpen, MessageCircle, Search } from "lucide-react";
import { localPathKey, sameLocalPath } from "@qianji/protocol";

interface WorkspacePickerProps {
  workspace: string;
  options: readonly string[];
  names: ReadonlyMap<string, string>;
  onSelect: (path: string) => void;
  onBrowse: () => void;
  onQuickChat?: () => void;
  close: () => void;
}

export function WorkspacePicker({ workspace, options, names, onSelect, onBrowse, onQuickChat, close }: WorkspacePickerProps) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const paths = useMemo(() => {
    const needle = query.trim().replaceAll("\\", "/").toLowerCase();
    return [...new Set(options)].filter(path => path && path.replaceAll("\\", "/").toLowerCase().includes(needle));
  }, [options, query]);
  const active = Math.min(index, paths.length - 1);

  // A docked workbench and UI scaling can leave very little space below the chip.
  useLayoutEffect(() => {
    const el = menu.current;
    const anchor = el?.parentElement;
    if (!el || !anchor) return;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const scale = anchor.offsetHeight ? rect.height / anchor.offsetHeight || 1 : 1;
      const area = anchor.closest(".new-task-scroll")?.getBoundingClientRect();
      const above = rect.top - Math.max(0, area?.top ?? 0);
      const below = Math.min(window.innerHeight, area?.bottom ?? window.innerHeight) - rect.bottom;
      const showAbove = below < 340 * scale && above > below;
      el.dataset.above = String(showAbove);
      el.style.maxHeight = Math.max(95, (showAbove ? above : below) / scale - 18) + "px";
    };
    position();
    window.addEventListener("resize", position);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(position) : null;
    observer?.observe(anchor);
    return () => { window.removeEventListener("resize", position); observer?.disconnect(); };
  }, []);

  useLayoutEffect(() => {
    menu.current?.querySelector('[data-highlighted="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, query]);

  const select = (path: string) => { close(); onSelect(path); };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || !paths.length) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat && paths[active]) select(paths[active]);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setIndex((active + (event.key === "ArrowDown" ? 1 : -1) + paths.length) % paths.length);
    }
  };
  return (
    <div ref={menu} className="workspace-context-menu qj-project-picker">
      <label>
        <Search size={14} />
        <input autoFocus role="combobox" aria-label="搜索项目" placeholder="搜索项目名称或路径"
          aria-controls={id} aria-expanded="true" aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? id + "-" + active : undefined}
          value={query} onKeyDown={onKey}
          onChange={event => { setQuery(event.target.value); setIndex(0); }} />
      </label>
      <div className="workspace-context-list" role="listbox" id={id} aria-label="项目列表">
        {paths.map((path, i) => {
          const selected = sameLocalPath(workspace, path);
          const name = names.get(localPathKey(path)) ?? path;
          return (
            <button type="button" key={path} title={path} role="option" tabIndex={-1}
              id={id + "-" + i} aria-selected={selected} data-highlighted={active === i}
              onClick={() => select(path)}>
              <span>{name}<bdi dir="ltr">{path}</bdi></span>
              {selected && <Check size={14} />}
            </button>
          );
        })}
      </div>
      {!paths.length && <small role="status">{query.trim() ? "没有匹配的项目，试试文件夹名" : "还没有最近使用的项目"}</small>}
      <button type="button" className="workspace-context-new" onClick={() => { close(); onBrowse(); }}>
        <FolderOpen size={14} />打开其他文件夹…
      </button>
      {onQuickChat && (
        <button type="button" className="workspace-context-new" onClick={() => { close(); onQuickChat(); }}>
          <MessageCircle size={14} /><span>默认工作区（快速对话）</span>
          {!workspace && <Check size={13} />}
        </button>
      )}
    </div>
  );
}
