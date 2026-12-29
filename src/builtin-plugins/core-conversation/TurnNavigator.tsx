import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { useLocaleState } from "@qianji/client";
import { singleLineExcerpt, type ConversationTurnGroup } from "./conversationHelpers";

interface TurnNavigatorProps {
  readonly turns: readonly ConversationTurnGroup[];
  readonly leadingNotice: boolean;
  readonly previousCount: number;
  readonly revealEarlier: () => void;
}

interface Destination {
  readonly id: string;
  readonly number: number;
  readonly text: string;
}

// Display enough context to identify the hit without mounting entire prompts.
export function turnFilter(needle: string) {
  // Unicode lower-casing can change the length of a string before the hit.
  const pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
  return (text: string) => turnMatch(text, pattern);
}

function turnMatch(text: string, pattern: RegExp) {
  const hit = pattern.exec(text);
  if (!hit) return null;
  const index = hit.index;
  const start = Math.max(0, index - 6);
  const end = index + hit[0].length;
  // Don't split emoji when trimming either side of the match.
  const left = start > 0 && /[\uDC00-\uDFFF]/.test(text[start]) ? start - 1 : start;
  const right = end + 60;
  return {
    before: (left === 0 ? "" : "…") + text.slice(left, index),
    match: text.slice(index, end),
    after: text.slice(end, /[\uD800-\uDBFF]/.test(text[right - 1]) ? right + 1 : right),
  };
}

/** Turns are in document order. Probe log2(n) positions, even after many pages. */
export function currentTurnIndex(count: number, threshold: number, topAt: (index: number) => number): number {
  let low = 0;
  let high = count;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (topAt(mid) <= threshold) low = mid + 1;
    else high = mid;
  }
  return Math.max(0, low - 1);
}

function messageNode(root: HTMLElement, id: string): HTMLElement | null {
  const domId = `message-${id}`;
  const node = document.getElementById(domId);
  if (node === null || root.contains(node)) return node;
  // A side conversation may display a copy of the same message.
  return root.querySelector(`#${CSS.escape(domId)}`);
}

function TurnPicker({
  items, current, onJump, focusOnOpen, previousCount, revealEarlier,
}: Pick<TurnNavigatorProps, "previousCount" | "revealEarlier"> & {
  items: readonly Destination[];
  current: number;
  onJump: (id: string) => void;
  focusOnOpen: boolean;
}): ReactNode {
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const english = useLocaleState()?.locale === "en";
  const prompt = english ? "Find a loaded question" : "查找已加载的提问";
  const shown = useMemo(() => {
    const match = turnFilter(query.trim());
    return items.flatMap((item) => {
      const excerpt = match(item.text);
      return excerpt === null ? [] : [{ ...item, ...excerpt }];
    });
  }, [items, query]);
  const currentId = items[current]?.id;

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const row = list.querySelector<HTMLElement>("[aria-current=true]");
    if (row) list.scrollTop = row.offsetTop - list.clientHeight / 2;
    if (focusOnOpen) (inputRef.current ?? row)?.focus({ preventScroll: true });
  }, [focusOnOpen]);

  return (
    <div
      className="dsh-claude-turn-nav dsh-claude-popover-card"
      data-open="true"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
            event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
        if (event.key === "Enter" && event.target === inputRef.current && shown[0]) {
          event.preventDefault();
          onJump(shown[0].id);
          return;
        }
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        const rows = listRef.current?.querySelectorAll("button");
        if (!rows?.length) return;
        event.preventDefault();
        const previous = Array.from(rows).findIndex((row) => row === document.activeElement);
        const index = event.key === "ArrowUp" ? (previous <= 0 ? rows.length - 1 : previous - 1) : (previous + 1) % rows.length;
        rows[index].focus({ preventScroll: true });
        rows[index].scrollIntoView({ block: "nearest" });
      }}
    >
      {items.length > 6 && (
        <label className="turn-nav-filter">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            ref={inputRef}
            aria-label={prompt}
            placeholder={prompt}
            maxLength={160}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      )}
      <div className="dsh-claude-turn-nav-list" ref={listRef}>
        {shown.length === 0 && <span role="status">
          {previousCount > 0
            ? (english ? "No matches in loaded questions" : "已加载的对话中没有匹配的提问")
            : (english ? "No matching questions" : "没有匹配的提问")}
        </span>}
        {shown.map((item) => (
          <button
            key={item.id}
            type="button"
            className="dsh-claude-turn-nav-row"
            data-current={item.id === currentId || undefined}
            aria-current={item.id === currentId || undefined}
            aria-label={`${english ? `Jump to turn ${item.number}, ` : `跳到第 ${item.number} 轮，`}${item.before}${item.match}${item.after}`}
            onClick={() => onJump(item.id)}
          >
            <span className="turn-nav-number">{item.number}</span>
            <span className="dsh-claude-turn-nav-text">
              {item.before}{item.match && <mark>{item.match}</mark>}{item.after}
            </span>
            <span className="dsh-claude-turn-nav-dash" aria-hidden="true" />
          </button>
        ))}
      </div>
      {previousCount > 0 && query.trim() !== "" && (
        <button
          type="button"
          className="turn-nav-earlier"
          onClick={() => {
            inputRef.current?.focus({ preventScroll: true });
            revealEarlier();
          }}
        >
          {english ? `Search ${previousCount} earlier ${previousCount === 1 ? "turn" : "turns"}` : `继续查找更早的 ${previousCount} 轮`}
        </button>
      )}
    </div>
  );
}

export const TurnNavigator = memo(function TurnNavigator({ turns, leadingNotice, previousCount, revealEarlier }: TurnNavigatorProps): ReactNode {
  const navRef = useRef<HTMLElement>(null);
  const english = useLocaleState()?.locale === "en";
  const buttonRef = useRef<HTMLButtonElement>(null);
  const landedTimer = useRef<number | null>(null);
  const hoverTimer = useRef<number | null>(null);
  const items = useMemo(() => turns.flatMap(({ userMessage, turnIndex }) => userMessage ? [{
    id: userMessage.id,
    number: turnIndex + (leadingNotice ? 0 : 1),
    text: singleLineExcerpt(userMessage.content, Infinity),
  }] : []), [turns, leadingNotice]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [open, setOpen] = useState<"hover" | "focus" | null>(null);
  const activeIndex = items.findIndex((item) => item.id === activeId);
  const current = activeIndex < 0 ? items.length - 1 : activeIndex;
  const markCount = Math.min(14, items.length);
  const currentMark = items.length > 1 ? Math.round(current * (markCount - 1) / (items.length - 1)) : 0;

  const cancelHover = useCallback(() => {
    if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  }, []);

  useEffect(() => () => {
    cancelHover();
    if (landedTimer.current !== null) window.clearTimeout(landedTimer.current);
  }, [cancelHover]);

  useEffect(() => {
    const root = navRef.current?.closest<HTMLElement>(".conversation-transcript");
    const scroller = root?.closest(".conversation-scroll");
    if (!root || !scroller) return;
    let frame: number | null = null;
    const update = () => {
      frame = null;
      const rect = scroller.getBoundingClientRect();
      const bottom = scroller.scrollHeight - scroller.clientHeight;
      const index = bottom > 0 && scroller.scrollTop >= bottom - 2
        ? items.length - 1
        : currentTurnIndex(items.length, rect.top + 24, (i) =>
            messageNode(root, items[i].id)?.getBoundingClientRect().top ?? Infinity);
      setActiveId(items[index].id);
    };
    const schedule = () => {
      if (frame === null) frame = window.requestAnimationFrame(update);
    };
    schedule();
    scroller.addEventListener("scroll", schedule, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(scroller);
    observer?.observe(root);
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", schedule);
      observer?.disconnect();
    };
  }, [items]);

  const jump = useCallback((id: string) => {
    const root = navRef.current?.closest<HTMLElement>(".conversation-transcript");
    if (!root) return;
    const node = messageNode(root, id);
    if (!node) return;
    if (navRef.current?.contains(document.activeElement)) buttonRef.current?.focus({ preventScroll: true });
    setOpen(null);
    setActiveId(id);
    node.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" });
    const landed = "data-dsh-claude-turn-nav-landed";
    root.querySelector(`[${landed}]`)?.removeAttribute(landed);
    node.setAttribute(landed, "");
    if (landedTimer.current !== null) window.clearTimeout(landedTimer.current);
    landedTimer.current = window.setTimeout(() => node.removeAttribute(landed), 1450);
  }, []);

  useEffect(() => {
    if (items.length < 2) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      const nav = navRef.current;
      const active = document.activeElement;
      if (!nav || !active) return;
      const surface = nav.closest(".core-conversation-stage, .session-conversation-surface");
      if (surface && !surface.contains(active) &&
          (active !== document.body || !surface.matches(".core-conversation-stage"))) return;
      if (event.key === "Escape" && open !== null) {
        if (navRef.current?.contains(document.activeElement)) buttonRef.current?.focus({ preventScroll: true });
        setOpen(null);
        event.preventDefault();
        return;
      }
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      if (active instanceof HTMLElement && (
        active.isContentEditable || active.closest('[role="dialog"], .pid-right-workbench') ||
        active instanceof HTMLInputElement || (active instanceof HTMLTextAreaElement && active.value !== "")
      )) return;
      event.preventDefault();
      const target = items[current + (event.key === "ArrowUp" ? -1 : 1)];
      if (target) jump(target.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, items, jump, open]);

  if (items.length < 2) return null;
  return (
    <nav
      className="dsh-claude-turn-rail"
      ref={navRef}
      aria-label={english ? "Conversation turns" : "对话轮次导航"}
      data-open={open !== null || undefined}
      onMouseEnter={() => {
        if (open === null) hoverTimer.current = window.setTimeout(() => setOpen("hover"), 180);
      }}
      onMouseLeave={() => {
        cancelHover();
        if (!navRef.current?.contains(document.activeElement)) setOpen(null);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(null);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className="dsh-claude-turn-rail-track"
        aria-expanded={open !== null}
        aria-label={english ? `Browse turns, current turn ${items[current].number}` : `查看对话轮次，当前第 ${items[current].number} 轮`}
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        title={english ? "Browse turns · Alt + ↑ / ↓" : "查看对话轮次 · Alt + ↑ / ↓"}
        onClick={() => {
          cancelHover();
          setOpen("focus");
        }}
      >
        {Array.from({ length: markCount }, (_, index) => (
          <span key={index} className="dsh-claude-turn-rail-mark" data-current={index === currentMark || undefined} />
        ))}
      </button>
      {open !== null && <TurnPicker items={items} current={current} onJump={jump} focusOnOpen={open === "focus"}
        previousCount={previousCount} revealEarlier={revealEarlier} />}
    </nav>
  );
}, (prev, next) =>
  prev.leadingNotice === next.leadingNotice &&
  prev.previousCount === next.previousCount && prev.revealEarlier === next.revealEarlier &&
  prev.turns.length === next.turns.length &&
  prev.turns.every((turn, i) => turn.userMessage === next.turns[i].userMessage && turn.turnIndex === next.turns[i].turnIndex));
