/**
 * Pure tiling layout math and slot-registry pane discovery for `core-workbench` (ADR 0023).
 */
import { createContext, useSyncExternalStore } from "react";
import type {
  PaneDropZone,
  WorkbenchSplitDirection,
  WorkbenchTileNode,
} from "@qianji/client";
import type { SlotRegistry } from "@qianji/client-slots";

export interface NormalizedRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface WorkbenchTileSash {
  readonly id: string;
  readonly direction: WorkbenchSplitDirection;
  readonly offset: number;
  readonly start: number;
  readonly span: number;
  readonly container: NormalizedRect;
}

export interface ComputedTileLayout {
  readonly panes: Readonly<Record<string, NormalizedRect>>;
  readonly sashes: readonly WorkbenchTileSash[];
  readonly hasHorizontalSplit: boolean;
}

export const MIN_RIGHT_WIDTH = 268;
export const MAX_RIGHT_WIDTH = 1080;
/** What the right workbench always leaves for the conversation beside it, window permitting. */
const MIN_CONVERSATION_WIDTH = 360;
/** Below this, two panes side by side would each be narrower than the workbench may be. */
export const MIN_SIDE_BY_SIDE_WIDTH = MIN_RIGHT_WIDTH * 2;
/** Available width after the sidebar, before the right rail expands to show two columns. */
export const WorkSurfaceWidth = createContext(0);
export const MIN_SPLIT_SURFACE_WIDTH = MIN_CONVERSATION_WIDTH + MIN_SIDE_BY_SIDE_WIDTH + 1; // rail border

export function splitAction(horizontal: boolean, surfaceWidth: number, sidebarWidth: number) {
  if (horizontal) return { label: "切换为上下分屏", action: "stack" } as const;
  if (surfaceWidth <= 0 || surfaceWidth >= MIN_SPLIT_SURFACE_WIDTH) {
    return { label: "切换为左右分屏", action: "split" } as const;
  }
  if (surfaceWidth + sidebarWidth >= MIN_SPLIT_SURFACE_WIDTH) {
    return { label: "当前上下分屏，宽度不足。收起侧栏并切换为左右分屏", action: "collapse" } as const;
  }
  return { label: `当前上下分屏。请拉宽窗口，左右分屏需要至少 ${MIN_SIDE_BY_SIDE_WIDTH} 像素的工作台`, action: "narrow" } as const;
}

const MIN_SPLIT_RATIO = 0.22;
const MAX_SPLIT_RATIO = 0.78;
let syntheticSplitSeq = 0;

function nextSyntheticSplitId(): string {
  syntheticSplitSeq += 1;
  return `cw-tile-split-${syntheticSplitSeq}`;
}

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio));
}

export function hasPaneInTree(root: WorkbenchTileNode | null, paneId: string): boolean {
  if (root === null) return false;
  if (root.type === "leaf") return root.paneId === paneId;
  return hasPaneInTree(root.first, paneId) || hasPaneInTree(root.second, paneId);
}

function countLeaves(root: WorkbenchTileNode): number {
  if (root.type === "leaf") return 1;
  return countLeaves(root.first) + countLeaves(root.second);
}

export function insertPaneIntoTree(root: WorkbenchTileNode | null, paneId: string): WorkbenchTileNode {
  if (root === null) return { type: "leaf", paneId };
  if (hasPaneInTree(root, paneId)) return root;
  if (root.type === "leaf") {
    return {
      type: "split",
      id: nextSyntheticSplitId(),
      direction: "vertical",
      ratio: 0.5,
      first: root,
      second: { type: "leaf", paneId },
    };
  }
  if (root.direction === "vertical") {
    return {
      type: "split",
      id: nextSyntheticSplitId(),
      direction: "horizontal",
      ratio: 0.56,
      first: root,
      second: { type: "leaf", paneId },
    };
  }
  if (countLeaves(root.first) < countLeaves(root.second)) {
    return { ...root, first: insertPaneIntoTree(root.first, paneId) };
  }
  return { ...root, second: insertPaneIntoTree(root.second, paneId) };
}

export function pruneTreeToAllowed(
  root: WorkbenchTileNode | null,
  allowed: ReadonlySet<string>,
): WorkbenchTileNode | null {
  if (root === null) return null;
  if (root.type === "leaf") return allowed.has(root.paneId) ? root : null;
  const first = pruneTreeToAllowed(root.first, allowed);
  const second = pruneTreeToAllowed(root.second, allowed);
  if (first === null) return second;
  if (second === null) return first;
  if (first === root.first && second === root.second) return root;
  return { ...root, first, second };
}

export function buildEffectiveTree(
  layoutTree: WorkbenchTileNode | null,
  activePanes: readonly string[],
): WorkbenchTileNode | null {
  const allowed = new Set(activePanes);
  let tree = pruneTreeToAllowed(layoutTree, allowed);
  for (const id of activePanes) {
    if (!hasPaneInTree(tree, id)) {
      tree = insertPaneIntoTree(tree, id);
    }
  }
  return tree;
}

/** The widest the right workbench may be in a work surface this wide (0: not measured yet). */
export function maxRightWidth(surfaceWidth: number): number {
  if (surfaceWidth <= 0) return MAX_RIGHT_WIDTH;
  return Math.min(MAX_RIGHT_WIDTH, Math.max(MIN_RIGHT_WIDTH, Math.round(surfaceWidth - MIN_CONVERSATION_WIDTH)));
}

/** The same panes in the same order, with every side-by-side split turned into top-and-bottom. */
export function stackTree(node: WorkbenchTileNode): WorkbenchTileNode {
  if (node.type === "leaf") return node;
  return { ...node, direction: "vertical", first: stackTree(node.first), second: stackTree(node.second) };
}

export function computeTileLayout(root: WorkbenchTileNode | null): ComputedTileLayout {
  const panes: Record<string, NormalizedRect> = {};
  const sashes: WorkbenchTileSash[] = [];
  if (root === null) return { panes, sashes, hasHorizontalSplit: false };

  let hasHorizontalSplit = false;
  const walk = (node: WorkbenchTileNode, rect: NormalizedRect) => {
    if (node.type === "leaf") {
      panes[node.paneId] = rect;
      return;
    }
    const r = clampSplitRatio(node.ratio);
    if (node.direction === "horizontal") {
      hasHorizontalSplit = true;
      const firstWidth = rect.width * r;
      sashes.push({
        id: node.id,
        direction: "horizontal",
        offset: rect.left + firstWidth,
        start: rect.top,
        span: rect.height,
        container: rect,
      });
      walk(node.first, { left: rect.left, top: rect.top, width: firstWidth, height: rect.height });
      walk(node.second, {
        left: rect.left + firstWidth,
        top: rect.top,
        width: rect.width - firstWidth,
        height: rect.height,
      });
      return;
    }
    const firstHeight = rect.height * r;
    sashes.push({
      id: node.id,
      direction: "vertical",
      offset: rect.top + firstHeight,
      start: rect.left,
      span: rect.width,
      container: rect,
    });
    walk(node.first, { left: rect.left, top: rect.top, width: rect.width, height: firstHeight });
    walk(node.second, {
      left: rect.left,
      top: rect.top + firstHeight,
      width: rect.width,
      height: rect.height - firstHeight,
    });
  };

  walk(root, { left: 0, top: 0, width: 1, height: 1 });
  return { panes, sashes, hasHorizontalSplit };
}

export function detectPaneDropZone(relX: number, relY: number): PaneDropZone {
  const x = Math.min(1, Math.max(0, relX));
  const y = Math.min(1, Math.max(0, relY));
  if (x >= 0.28 && x <= 0.72 && y >= 0.28 && y <= 0.72) return "swap";
  const dLeft = x;
  const dRight = 1 - x;
  const dTop = y;
  const dBottom = 1 - y;
  const minDist = Math.min(dLeft, dRight, dTop, dBottom);
  if (minDist === dLeft) return "left";
  if (minDist === dRight) return "right";
  if (minDist === dTop) return "top";
  return "bottom";
}

export function hitTestPaneTarget(
  gridEl: HTMLDivElement | null,
  sourceId: string,
  clientX: number,
  clientY: number,
): { targetId: string | null; zone: PaneDropZone | null } {
  if (gridEl === null) return { targetId: null, zone: null };
  for (const el of gridEl.querySelectorAll<HTMLElement>("[data-pane-id]")) {
    const candidateId = el.dataset.paneId;
    if (!candidateId || candidateId === sourceId || el.hidden || el.style.display === "none") continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) continue;
    return {
      targetId: candidateId,
      zone: detectPaneDropZone((clientX - rect.left) / rect.width, (clientY - rect.top) / rect.height),
    };
  }
  return { targetId: null, zone: null };
}

const NOOP_UNSUB = (): void => undefined;
const NOOP_SUBSCRIBE = (_listener: () => void): (() => void) => NOOP_UNSUB;
const ZERO_VERSION = (): number => 0;

/** Subscribe reactively to a `SlotRegistry`'s structural version counter. */
export function useSlotRegistryVersion(registry: SlotRegistry | undefined): number {
  return useSyncExternalStore(
    registry === undefined ? NOOP_SUBSCRIBE : registry.subscribe,
    registry === undefined ? ZERO_VERSION : registry.getVersion,
    registry === undefined ? ZERO_VERSION : registry.getVersion,
  );
}

/** True when at least one non-abdicated candidate is registered for `paneId` in `workbench.panes`. */
export function isPaneRegistered(registry: SlotRegistry | undefined, paneId: string): boolean {
  if (registry === undefined || paneId.trim() === "") return false;
  const candidates = registry.getKeyedCandidates("workbench.panes", paneId);
  return candidates.some((entry) => !registry.abdication.isAbdicated("workbench.panes", entry.id, entry.pluginId));
}

/** Filter requested open panes strictly against live `workbench.panes` entries. */
export function filterRegisteredPanes(
  openPanes: readonly string[],
  registry: SlotRegistry | undefined,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of openPanes) {
    const id = raw.trim();
    if (id === "" || seen.has(id)) continue;
    if (isPaneRegistered(registry, id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

const PRIMARY_WORKBENCH_PANE_KEYS = new Set(["files", "editor", "code", "terminal", "review", "preview"]);
const SESSION_SCOPED_HIDDEN_EXTENSION_PANES = new Set(["swarm"]);

/** Discover registered non-primary extension pane IDs dynamically from `workbench.panes`. */
export function listRegisteredExtensionPaneIds(registry: SlotRegistry | undefined): string[] {
  if (registry === undefined) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const entry of registry.getEntries("workbench.panes")) {
    if (registry.abdication.isAbdicated("workbench.panes", entry.id, entry.pluginId)) continue;
    for (const rawKey of entry.keys ?? []) {
      const key = rawKey.trim();
      if (
        key === ""
        || key === "*"
        || key.endsWith("*")
        || PRIMARY_WORKBENCH_PANE_KEYS.has(key)
        || SESSION_SCOPED_HIDDEN_EXTENSION_PANES.has(key)
      ) {
        continue;
      }
      if (!seen.has(key)) {
        seen.add(key);
        ids.push(key);
      }
    }
  }
  return ids;
}

/** Discover registered keyed bottom tab IDs dynamically from `workbench.bottom.tabs`. */
export function listRegisteredBottomTabIds(registry: SlotRegistry | undefined): string[] {
  if (registry === undefined) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const entry of registry.getEntries("workbench.bottom.tabs")) {
    if (registry.abdication.isAbdicated("workbench.bottom.tabs", entry.id, entry.pluginId)) continue;
    for (const rawKey of entry.keys ?? []) {
      const key = rawKey.trim();
      if (key === "" || key === "*" || key.endsWith("*")) continue;
      if (!seen.has(key)) {
        seen.add(key);
        ids.push(key);
      }
    }
  }
  return ids;
}

const KNOWN_PANE_TITLES: Readonly<Record<string, string>> = {
  files: "工作区文件",
  editor: "工作区文件",
  code: "工作区文件",
  terminal: "终端",
  review: "代码变更",
  preview: "浏览器预览",
  "side-chat": "侧边对话",
  "intelligent-ui-canvas": "画布",
  swarm: "蜂群",
};

export function resolvePaneTitle(paneId: string, registry: SlotRegistry | undefined): string {
  return KNOWN_PANE_TITLES[paneId] ?? registry?.getKeyedCandidates("workbench.panes", paneId)[0]?.meta?.label ?? paneId;
}

export interface AvailableWorkbenchPaneItem {
  readonly id: string;
  readonly label: string;
}

const ORDERED_KNOWN_PANES: readonly string[] = [
  "files",
  "review",
  "preview",
  "terminal",
  "side-chat",
  "intelligent-ui-canvas",
  "swarm",
];

function canonicalSwitcherPaneId(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed === "editor" || trimmed === "code") return "files";
  return trimmed;
}

/** Discover all registered non-abdicated right-workbench panes for the header switcher. */
export function listAvailableWorkbenchPanes(
  registry: SlotRegistry | undefined,
  activePanes: readonly string[] = [],
): AvailableWorkbenchPaneItem[] {
  const discovered = new Set<string>();
  if (registry !== undefined) {
    for (const entry of registry.getEntries("workbench.panes")) {
      if (registry.abdication.isAbdicated("workbench.panes", entry.id, entry.pluginId)) continue;
      for (const rawKey of entry.keys ?? []) {
        const key = canonicalSwitcherPaneId(rawKey);
        if (key === "" || key === "*" || key.endsWith("*")) continue;
        if (SESSION_SCOPED_HIDDEN_EXTENSION_PANES.has(key) && !activePanes.includes(key)) continue;
        discovered.add(key);
      }
    }
  }
  const orderedIds: string[] = [];
  for (const known of ORDERED_KNOWN_PANES) {
    if (discovered.has(known)) {
      orderedIds.push(known);
      discovered.delete(known);
    }
  }
  for (const rest of discovered) orderedIds.push(rest);
  return orderedIds.map((id) => ({ id, label: resolvePaneTitle(id, registry) }));
}
