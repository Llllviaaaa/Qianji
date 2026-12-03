/**
 * Flyout thinking-level selector submenu for `ModelPicker`
 * (`src/components/models/ThinkingLevelMenu.tsx`).
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Plus, X } from "lucide-react";
import { normalizeThinkingLevelId, thinkingLabel } from "../../lib/thinkingLevels";

export interface ThinkingLevelMenuProps {
  levels: string[];
  removableCustomLevels: ReadonlySet<string>;
  currentLevel: string | null;
  focusOnOpen: boolean;
  onCustomInputOpenChange: (open: boolean) => void;
  onDismiss: () => void;
  onSelect: (level: string) => void;
  onAddCustom: (raw: string) => void;
  onRemoveCustom: (level: string) => void;
}

export function ThinkingLevelMenu({
  levels,
  removableCustomLevels,
  currentLevel,
  focusOnOpen,
  onCustomInputOpenChange,
  onDismiss,
  onSelect,
  onAddCustom,
  onRemoveCustom,
}: ThinkingLevelMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [addingCustom, setAddingCustom] = useState(false);
  const [customDraft, setCustomDraft] = useState("");

  useEffect(() => {
    onCustomInputOpenChange(addingCustom);
  }, [addingCustom, onCustomInputOpenChange]);

  useLayoutEffect(() => {
    const el = menuRef.current;
    const anchor = el?.parentElement;
    if (!el || !anchor || window.getComputedStyle(el).position !== "absolute") return;
    el.style.top = "";
    el.style.right = "";
    const anchorRect = anchor.getBoundingClientRect();
    const margin = 12;
    const defaultTop = anchorRect.top - 5;
    const overflowBottom = defaultTop + el.offsetHeight - (window.innerHeight - margin);
    if (overflowBottom > 0) {
      const maxShiftUp = Math.max(0, defaultTop - margin);
      el.style.top = `${-5 - Math.min(overflowBottom, maxShiftUp)}px`;
    }
    const defaultLeft = anchorRect.left - 9 - el.offsetWidth;
    if (defaultLeft < margin) {
      el.style.right = `calc(100% + ${Math.round(9 - (margin - defaultLeft))}px)`;
    }
  }, [addingCustom, levels.length]);

  useEffect(() => {
    if (!focusOnOpen) return;
    const buttons = menuRef.current?.querySelectorAll<HTMLElement>("button");
    (menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? buttons?.[0])?.focus();
  }, [focusOnOpen]);

  const normalizedDraft = normalizeThinkingLevelId(customDraft);

  return (
    <div
      ref={menuRef}
      className="model-picker-levels"
      role="menu"
      aria-label="思考等级"
      onKeyDown={(event) => {
        if ((event.target as HTMLElement | null)?.tagName === "INPUT") {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setAddingCustom(false);
            setCustomDraft("");
          }
          return;
        }
        if (event.key === "Escape" || event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          event.stopPropagation();
          onDismiss();
          return;
        }
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        event.stopPropagation();
        const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLElement>("button") ?? []);
        const index = buttons.indexOf(document.activeElement as HTMLElement);
        const step = event.key === "ArrowDown" ? 1 : -1;
        buttons[(index + step + buttons.length) % buttons.length]?.focus();
      }}
    >
      <div className="model-picker-levels-heading">思考等级</div>
      {levels.map((level) => {
        const isRemovable = removableCustomLevels.has(level);
        return (
          <button
            type="button"
            role="menuitemradio"
            aria-checked={level === currentLevel}
            className={level === currentLevel ? "active" : ""}
            key={level}
            onClick={() => onSelect(level)}
          >
            <span>{thinkingLabel(level)}</span>
            {isRemovable && (
              <span
                role="button"
                tabIndex={-1}
                aria-label={`移除思考等级 ${level}`}
                title={`移除自定义等级 ${level}`}
                className="model-picker-level-remove"
                onClick={(event) => {
                  event.stopPropagation();
                  onRemoveCustom(level);
                }}
              >
                <X size={11} strokeWidth={2} />
              </span>
            )}
            {level === currentLevel && <Check size={13} strokeWidth={2} />}
          </button>
        );
      })}
      <div className="model-picker-separator" />
      {!addingCustom ? (
        <button
          type="button"
          className="model-picker-level-add-btn"
          onClick={() => setAddingCustom(true)}
        >
          <Plus size={12} strokeWidth={2} />
          <span>新增思考等级…</span>
        </button>
      ) : (
        <form
          className="model-picker-level-custom-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!normalizedDraft) return;
            onAddCustom(normalizedDraft);
          }}
        >
          <input
            autoFocus
            value={customDraft}
            onChange={(event) => setCustomDraft(event.target.value)}
            placeholder="如 xhigh / auto / 16384"
            aria-label="自定义思考等级"
            spellCheck={false}
          />
          <button type="submit" disabled={!normalizedDraft}>
            添加
          </button>
        </form>
      )}
    </div>
  );
}
