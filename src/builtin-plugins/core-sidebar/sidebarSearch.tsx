import { createContext, useContext, type KeyboardEvent } from "react";
import type { SidebarSessionItem } from "./sidebarHelpers";
import { formatSessionTitle } from "./sidebarHelpers";

export const SidebarQuery = createContext("");

export function SidebarMatch({ text, excerpt = false }: { text: string; excerpt?: boolean }) {
  const query = useContext(SidebarQuery);
  if (query === "") return text;
  const start = text.toLowerCase().indexOf(query.toLowerCase());
  if (start < 0) return text;
  // Host excerpts can have 28 CJK characters before the hit, enough to
  // truncate it completely in a compact sidebar.
  const before = excerpt && start > 9 ? `…${text.slice(start - 8, start)}` : text.slice(0, start);
  return <>{before}<mark>{text.slice(start, start + query.length)}</mark>{text.slice(start + query.length)}</>;
}

/** Keep native button and focus semantics. Follow rendered order, including time buckets. */
export function handleSidebarSearchKey(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const { key, target } = event;
  if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Enter") return;
  if (!(target instanceof HTMLElement)) return;
  const sidebar = target.closest('[data-slot="sidebar"]');
  const input = sidebar?.querySelector<HTMLInputElement>("[data-sidebar-query]");
  if (!sidebar || !input) return;
  const typing = target === input;
  if (key === "Enter" && (!typing || !input.value.trim())) return;
  if (!typing && !target.matches("button[data-sidebar-result]")) return;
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
