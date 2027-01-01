/**
 * Searchable provider-grouped model menu dialog for `ModelPicker`
 * (`src/components/models/ModelPickerMenu.tsx`).
 */
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Check, ChevronRight, Image as ImageIcon, Search, Settings2, X } from "lucide-react";
import { thinkingLabel } from "../../lib/thinkingLevels";
import type { ModelInfo } from "../../types";
import { ProviderBrandIcon } from "../ProviderBrandIcon";
import { ThinkingLevelMenu } from "./ThinkingLevelMenu";

type LevelsOpen = false | "pointer" | "keyboard";

const ITEM_SELECTOR = "[data-picker-item]";

export interface ModelPickerMenuProps {
  model: ModelInfo | null;
  models: ModelInfo[];
  levels: string[];
  removableCustomLevels: ReadonlySet<string>;
  currentLevel: string | null;
  onClose: () => void;
  onManage?: () => void;
  onModelChange: (model: ModelInfo) => void;
  onThinkingChange: (level: string) => void;
  onAddCustomLevel: (raw: string) => void;
  onRemoveCustomLevel: (level: string) => void;
}

export function ModelPickerMenu({
  model,
  models,
  levels,
  removableCustomLevels,
  currentLevel,
  onClose,
  onManage,
  onModelChange,
  onThinkingChange,
  onAddCustomLevel,
  onRemoveCustomLevel,
}: ModelPickerMenuProps) {
  // Query and flyout state live here so they reset for free whenever the menu unmounts.
  const [query, setQuery] = useState("");
  const [levelsOpen, setLevelsOpen] = useState<LevelsOpen>(false);
  const [customInputOpen, setCustomInputOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const thinkingRowRef = useRef<HTMLButtonElement>(null);

  const groups = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const byProvider = new Map<string, ModelInfo[]>();
    for (const candidate of models) {
      if (normalized
        && !candidate.provider.toLowerCase().includes(normalized)
        && !candidate.id.toLowerCase().includes(normalized)
        && !candidate.name.toLowerCase().includes(normalized)) continue;
      const group = byProvider.get(candidate.provider) || [];
      group.push(candidate);
      byProvider.set(candidate.provider, group);
    }
    return [...byProvider.entries()];
  }, [models, query]);

  useLayoutEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.scrollIntoView({ block: "nearest" });
  }, []);

  // Use the room around the trigger, including after a pane or window resize.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const trigger = menu?.parentElement;
    if (!menu || !trigger) return;
    const align = () => {
      const box = trigger.getBoundingClientRect();
      const top = box.top - 58;
      const bottom = window.innerHeight - box.bottom - 18;
      const above = top >= 330 || top >= bottom;
      menu.dataset.side = above ? "above" : "below";
      menu.style.setProperty("--qj-picker-space", Math.max(128, above ? top : bottom) + "px");
      const shift = Math.max(0, menu.offsetWidth + 12 - box.right);
      menu.style.setProperty("--qj-picker-shift", shift + "px");
    };
    align();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(align);
    observer?.observe(trigger);
    const composer = trigger.closest(".composer-area");
    if (composer) observer?.observe(composer);
    window.addEventListener("resize", align);
    return () => { observer?.disconnect(); window.removeEventListener("resize", align); };
  }, []);

  const moveFocus = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target?.tagName === "INPUT" && target !== searchRef.current) return;
    const inSearch = target === searchRef.current;
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    if (inSearch && (event.key === "Home" || event.key === "End")) return;
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? []);
    if (!items.length) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Home") return items[0].focus();
    if (event.key === "End") return items[items.length - 1].focus();
    if (event.key === "ArrowDown") return items[index < 0 ? 0 : Math.min(index + 1, items.length - 1)].focus();
    if (index <= 0) return searchRef.current?.focus();
    items[index - 1].focus();
  };

  const closeLevelsOnPointer = () => {
    if (customInputOpen || levelsOpen === "keyboard") return;
    setLevelsOpen(false);
  };

  const closeLevelsOnFocus = () => {
    if (customInputOpen) return;
    setLevelsOpen(false);
  };

  return (
    <div ref={menuRef} className="model-picker-menu" role="dialog" aria-label="选择模型和思考等级" onKeyDown={moveFocus}>
      <label className="model-picker-search" onPointerEnter={closeLevelsOnPointer} onFocus={closeLevelsOnFocus}>
        <Search size={13} strokeWidth={1.75} />
        <input
          ref={searchRef}
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索模型"
          aria-label="搜索模型或提供商"
        />
        {query && (
          <button
            type="button"
            className="model-picker-search-clear"
            aria-label="清除搜索"
            onClick={() => {
              setQuery("");
              searchRef.current?.focus();
            }}
          >
            <X size={12} strokeWidth={2} />
          </button>
        )}
      </label>

      {levels.length > 0 && (
        <div className="model-picker-thinking">
          <button
            ref={thinkingRowRef}
            type="button"
            data-picker-item=""
            className={`model-picker-thinking-row ${levelsOpen ? "open" : ""}`}
            aria-haspopup="menu"
            aria-expanded={Boolean(levelsOpen)}
            onPointerEnter={() => setLevelsOpen((value) => value || "pointer")}
            onClick={() => setLevelsOpen((value) => (value === "keyboard" ? false : "keyboard"))}
            onKeyDown={(event) => {
              if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
              event.preventDefault();
              setLevelsOpen("keyboard");
            }}
          >
            <span className="model-picker-thinking-label">思考等级</span>
            <span className="model-picker-thinking-value">{currentLevel ? thinkingLabel(currentLevel) : "未设置"}</span>
            <ChevronRight size={13} strokeWidth={1.75} />
          </button>
          {levelsOpen && (
            <ThinkingLevelMenu
              levels={levels}
              removableCustomLevels={removableCustomLevels}
              currentLevel={currentLevel}
              focusOnOpen={levelsOpen === "keyboard"}
              onCustomInputOpenChange={setCustomInputOpen}
              onDismiss={() => {
                setCustomInputOpen(false);
                setLevelsOpen(false);
                thinkingRowRef.current?.focus();
              }}
              onSelect={(level) => {
                onClose();
                if (level !== currentLevel) onThinkingChange(level);
              }}
              onAddCustom={onAddCustomLevel}
              onRemoveCustom={onRemoveCustomLevel}
            />
          )}
        </div>
      )}
      {levels.length > 0 && <div className="model-picker-separator" />}

      <div
        ref={listRef}
        className="model-picker-list"
        role="menu"
        aria-label="模型"
        onPointerEnter={closeLevelsOnPointer}
        onFocus={closeLevelsOnFocus}
      >
        {groups.map(([provider, providerModels]) => (
          <section className="model-picker-group" key={provider} aria-label={provider}>

            {providerModels.map((candidate) => {
              const selected = model?.provider === candidate.provider && model.id === candidate.id;
              return (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  data-picker-item=""
                  className={selected ? "active" : ""}
                  key={`${candidate.provider}/${candidate.id}`}
                  title={`${candidate.provider}/${candidate.id}`}
                  onClick={() => {
                    onClose();
                    if (!selected) onModelChange(candidate);
                  }}
                >
                  <ProviderBrandIcon id={candidate.provider} name={candidate.name || candidate.id} size="sm" />
                  <span className="qj-model-option">
                    <span className="model-picker-name">{candidate.name || candidate.id}</span>
                    <small className="model-picker-provider">{[candidate.provider, candidate.reasoning && "支持推理",
                      candidate.contextWindow && candidate.contextWindow > 0 ? candidate.contextWindow.toLocaleString() + " 上下文" : ""]
                      .filter(Boolean).join(" · ")}</small>
                  </span>
                  {candidate.input?.includes("image") && (
                    <ImageIcon className="model-picker-badge" size={12} strokeWidth={1.75} aria-label="支持图片" />
                  )}
                  {selected && <Check className="model-picker-check" size={13} strokeWidth={2} />}
                </button>
              );
            })}
          </section>
        ))}
        {groups.length === 0 && (
          <div className="model-picker-empty">
            <Search size={15} strokeWidth={1.75} />
            <strong>没有匹配的模型</strong>
            <span>试试模型 ID 或提供商名称</span>
          </div>
        )}
      </div>
      {onManage && <button type="button" className="qj-manage-models" data-picker-item="" onClick={onManage}>
        <Settings2 size={15} />管理模型<ChevronRight size={14} />
      </button>}
    </div>
  );
}
