import { createContext, Fragment, useContext, type KeyboardEvent } from "react";
import type { SidebarSessionItem } from "./sidebarHelpers";
import { formatSessionTitle, sidebarTerms } from "./sidebarHelpers";

export const SidebarQuery = createContext("");

export function SidebarMatch({ text, excerpt = false }: { text: string; excerpt?: boolean }) {
  const query = useContext(SidebarQuery);
  if (query === "") return text;
  const lower = text.toLowerCase();
  const literal = query.toLowerCase();
  const matches = (lower.includes(literal) ? [literal] : sidebarTerms(query))
    .map((term) => ({ start: lower.indexOf(term), size: term.length }))
    .filter(({ start }) => start >= 0)
    .sort((a, b) => a.start - b.start || b.size - a.size);
  if (!matches.length) return text;
  // Host excerpts can have 28 CJK characters before the hit, enough to
  // truncate it completely in a compact sidebar.
  let cursor = excerpt && matches[0].start > 9 ? matches[0].start - 8 : 0;
  const prefix = cursor ? "…" : "";
  const segments = [];
  for (const { start, size } of matches) {
    if (start < cursor) continue;
    segments.push(<Fragment key={start}>{text.slice(cursor, start)}<mark>{text.slice(start, start + size)}</mark></Fragment>);
    cursor = start + size;
  }
  return <>{prefix}{segments}{text.slice(cursor)}</>;
}

/** Keep the project visible when focus or hover replaces the row's badge with actions. */
export function SidebarResultExcerpt({ project, snippet, onOpen }: {
  project?: string;
  snippet?: string;
  onOpen: () => void;
}) {
  if (!project && !snippet) return null;
  return (
    <button type="button" className="thread-search-snippet" title={[project, snippet].filter(Boolean).join("\n")} onClick={onOpen}>
      {project && <SidebarMatch text={project} />}
      {project && snippet && " · "}
      {snippet && <SidebarMatch text={snippet} excerpt />}
    </button>
  );
}

/** Keep native button and focus semantics. Follow rendered order, including time buckets. */
export function handleSidebarSearchKey(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const { key, target } = event;
  if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Enter" && key !== "Escape") return;
  if (!(target instanceof HTMLElement)) return;
  // Docked search sits above the list, while a temporary drawer owns its search field.
  const sidebar = target.closest(".pid-shell-sidebar") ?? target.closest('[data-slot="sidebar"]');
  const input = sidebar?.querySelector<HTMLInputElement>("[data-sidebar-query]");
  if (!sidebar || !input) return;
  const typing = target === input;
  if (key === "Enter" && (!typing || !input.value.trim())) return;
  if (!typing && !target.matches("button[data-sidebar-result]")) return;
  if (key === "Escape") {
    if (typing || !input.value) return;
    event.preventDefault();
    event.stopPropagation();
    input.focus();
    input.select();
    return;
  }
  const rows = Array.from(sidebar.querySelectorAll<HTMLButtonElement>("button[data-sidebar-result]:enabled"));
  if (rows.length === 0) return;
  const index = typing ? -1 : rows.findIndex((row) => row === target);
  const next = key === "ArrowUp" ? rows[typing ? rows.length - 1 : index - 1] : rows[index + 1];
  event.preventDefault();
  event.stopPropagation();
  if (key === "Enter") next?.click();
  else (next ?? input).focus();
}

export function confirmSidebarDelete(session: SidebarSessionItem) {
  return window.confirm(`确定要删除对话“${formatSessionTitle(session)}”吗？删除后无法恢复。`);
}
