/**
 * The sidebar's plugin pages and which rows the user keeps. Every row is pinned
 * until the user unpins it, and that choice persists.
 */
import type { ReactNode } from "react";
import type { SlotRegistry } from "@qianji/client-slots";
import { createReactiveStore, useStoreValue, type ReactiveStore } from "@qianji/client-store";

const STORAGE_KEY = "qianji:sidebar-pins";

/** The user's explicit choice per row key. */
export type SidebarPinChoices = Readonly<Record<string, boolean>>;

/** A `hub.pages` entry that names itself. */
export interface SidebarPage {
  readonly id: string;
  readonly pluginId: string;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly order: number;
}

let pinStore: ReactiveStore<SidebarPinChoices> | undefined;

function storedChoices(): SidebarPinChoices {
  if (typeof window === "undefined") return {};
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((pair): pair is [string, boolean] => typeof pair[1] === "boolean"),
    );
  } catch {
    return {};
  }
}

function pins(): ReactiveStore<SidebarPinChoices> {
  pinStore ??= createReactiveStore(storedChoices());
  return pinStore;
}

export function setSidebarPin(rowKey: string, pinned: boolean): void {
  const next = { ...pins().get(), [rowKey]: pinned };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // The choice still holds until reload when storage is unavailable.
  }
  pins().set(next);
}

export function useSidebarPins(): SidebarPinChoices {
  return useStoreValue(pins());
}

export function isSidebarPinned(choices: SidebarPinChoices, rowKey: string): boolean {
  return choices[rowKey] ?? true;
}

export function pageRowKey(pageId: string): string {
  return `page:${pageId}`;
}

/** Row key of a `sidebar.nav` entry. An entry registered without an id is keyed by its plugin. */
export function navRowKey(entry: { readonly id: string; readonly pluginId: string }): string {
  // Generated ids carry a registration counter, which changes between launches.
  return `nav:${entry.id.startsWith(`${entry.pluginId}:sidebar.nav:`) ? entry.pluginId : entry.id}`;
}

export function listSidebarPages(registry: SlotRegistry | undefined): SidebarPage[] {
  return (registry?.getListEntries("hub.pages") ?? []).flatMap((entry): SidebarPage[] => {
    const key = entry.keys?.[0];
    const label = entry.meta?.label;
    if (key === undefined || label === undefined) return [];
    return [{
      id: key.replace(/^plugin:/, ""),
      pluginId: entry.pluginId,
      label,
      icon: entry.meta?.icon,
      order: entry.order,
    }];
  });
}
