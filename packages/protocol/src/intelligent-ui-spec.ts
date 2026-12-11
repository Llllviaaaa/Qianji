/**
 * The Intelligent UI declarative spec: the blocks a widget is made of, how a
 * spec is parsed, and the state it starts with.
 */
import { isRecord } from "./utils.ts";

export type IntelligentUiEngine = "declarative" | "html";
export type IntelligentUiStateValue = number | string | boolean;
export type IntelligentUiStateMap = Record<string, IntelligentUiStateValue>;

export interface IntelligentUiControlOption {
  label: string;
  value: string | number;
}

export interface IntelligentUiControlItem {
  key: string;
  label: string;
  kind: "slider" | "number" | "text" | "select" | "toggle";
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  placeholder?: string;
  help?: string;
  options?: IntelligentUiControlOption[];
}

export interface IntelligentUiStatItem {
  label: string;
  formula?: string;
  value?: string | number;
  prefix?: string;
  suffix?: string;
  decimals?: number;
  caption?: string;
  tone?: "default" | "accent" | "good" | "warn";
}

export interface IntelligentUiChartDatum {
  label: string;
  value?: number;
  formula?: string;
  secondaryValue?: number;
  secondaryFormula?: string;
  tone?: "accent" | "muted" | "good" | "warn";
}

export interface IntelligentUiTableColumn {
  key: string;
  label: string;
  align?: "left" | "right" | "center";
  sortable?: boolean;
}

export interface IntelligentUiChecklistItem {
  id: string;
  label: string;
  detail?: string;
  checked?: boolean;
}

export interface IntelligentUiTabItem {
  id: string;
  label: string;
  content?: string;
  blocks?: IntelligentUiBlock[];
}

export type IntelligentUiBlock =
  | {
      type: "controls";
      title?: string;
      columns?: number;
      items: IntelligentUiControlItem[];
    }
  | {
      type: "stats";
      title?: string;
      columns?: number;
      items: IntelligentUiStatItem[];
    }
  | {
      type: "chart";
      title?: string;
      subtitle?: string;
      kind?: "bar" | "line" | "area" | "donut";
      unit?: string;
      secondaryLabel?: string;
      height?: number;
      series: IntelligentUiChartDatum[];
    }
  | {
      type: "table";
      title?: string;
      searchable?: boolean;
      columns: IntelligentUiTableColumn[];
      rows: Array<Record<string, unknown>>;
    }
  | {
      type: "tabs";
      items: IntelligentUiTabItem[];
    }
  | {
      type: "form";
      title?: string;
      description?: string;
      submitLabel?: string;
      promptTemplate?: string;
      fields?: IntelligentUiControlItem[];
    }
  | {
      type: "callout";
      tone?: "neutral" | "info" | "warn" | "good";
      title?: string;
      body: string;
    }
  | {
      type: "checklist";
      title?: string;
      submitLabel?: string;
      promptTemplate?: string;
      items: IntelligentUiChecklistItem[];
    };

export interface IntelligentUiDeclarativeSpec {
  state?: IntelligentUiStateMap;
  blocks: IntelligentUiBlock[];
}

export interface IntelligentUiArtifact {
  id: string;
  version: number;
  title: string;
  subtitle?: string;
  engine: IntelligentUiEngine;
  spec?: IntelligentUiDeclarativeSpec;
  html?: string;
  updatedAt: string;
  running?: boolean;
}

/** A widget as the Host records it: the spec is stored as the model sent it. */
export type IntelligentUiRecordedArtifact = Omit<IntelligentUiArtifact, "spec" | "running"> & { spec?: Record<string, unknown> };

export interface IntelligentUiRpcMethodMap {
  "intelligentUi.list": {
    params: { sessionId: string };
    result: { widgets: Array<{ id: string; versions: IntelligentUiRecordedArtifact[]; latest?: IntelligentUiRecordedArtifact }> };
  };
}

export interface IntelligentUiVersionGroup {
  id: string;
  versions: IntelligentUiArtifact[];
  latest: IntelligentUiArtifact;
}

export interface TurnWidgetRef {
  id: string;
  version: number;
  action: "render" | "update" | "fence";
}

export interface SessionIntelligentUiSummary {
  groupsById: Map<string, IntelligentUiVersionGroup>;
  orderedGroups: IntelligentUiVersionGroup[];
  turnWidgetsByMessageId: Map<string, TurnWidgetRef[]>;
}

export function coerceStateMap(raw: unknown): IntelligentUiStateMap {
  if (!isRecord(raw)) return {};
  const result: IntelligentUiStateMap = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "number" && Number.isFinite(value)) {
      result[key] = value;
    } else if (typeof value === "string" || typeof value === "boolean") {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Maps the field names an earlier `render_ui` description advertised onto the
 * ones the renderer reads. Recorded sessions still carry the old names.
 */
function currentFieldNames(block: unknown): unknown {
  if (!isRecord(block)) return block;
  if (block.type === "chart" && block.series === undefined && Array.isArray(block.items)) {
    const { chartType, items, ...rest } = block;
    return { ...rest, ...(chartType === undefined ? {} : { kind: chartType }), series: items };
  }
  if (block.type === "tabs") {
    const { tabs, ...rest } = block;
    const items = rest.items ?? tabs;
    if (!Array.isArray(items)) return block;
    return {
      ...rest,
      items: items.map((tab: unknown) =>
        isRecord(tab) && Array.isArray(tab.blocks) ? { ...tab, blocks: tab.blocks.map(currentFieldNames) } : tab,
      ),
    };
  }
  if (block.type === "stats" && Array.isArray(block.items)) {
    return {
      ...block,
      items: block.items.map((item: unknown) => {
        if (!isRecord(item) || typeof item.unit !== "string" || item.suffix !== undefined) return item;
        const { unit, ...rest } = item;
        return { ...rest, suffix: ` ${unit}` };
      }),
    };
  }
  return block;
}

export function parseDeclarativeSpec(raw: unknown): IntelligentUiDeclarativeSpec | undefined {
  let candidate: unknown = raw;
  if (typeof raw === "string" && raw.trim()) {
    try {
      candidate = JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  if (!isRecord(candidate) || !Array.isArray(candidate.blocks) || candidate.blocks.length === 0) {
    return undefined;
  }
  const blocks = candidate.blocks
    .map(currentFieldNames)
    .filter(
      (item): item is IntelligentUiBlock => isRecord(item) && typeof item.type === "string" && item.type.trim() !== "",
    );
  if (blocks.length === 0) return undefined;
  return {
    state: coerceStateMap(candidate.state),
    blocks,
  };
}

/**
 * Extracts initial default state for a declarative spec, combining `spec.state`
 * with sensible defaults inferred from `controls` / `form.fields`.
 */
export function buildInitialWidgetState(spec?: IntelligentUiDeclarativeSpec): IntelligentUiStateMap {
  if (!spec) return {};
  const merged: IntelligentUiStateMap = { ...(spec.state ?? {}) };
  const seedControl = (item: IntelligentUiControlItem) => {
    if (!item?.key || item.key in merged) return;
    if (item.kind === "toggle") {
      merged[item.key] = false;
    } else if (item.kind === "select") {
      const first = item.options?.[0]?.value;
      merged[item.key] = first !== undefined ? first : "";
    } else if (item.kind === "slider" || item.kind === "number") {
      merged[item.key] = typeof item.min === "number" ? item.min : 0;
    } else {
      merged[item.key] = "";
    }
  };
  const walkBlocks = (blocks: readonly IntelligentUiBlock[]) => {
    for (const block of blocks) {
      if (block.type === "controls" && Array.isArray(block.items)) {
        block.items.forEach(seedControl);
      } else if (block.type === "form" && Array.isArray(block.fields)) {
        block.fields.forEach(seedControl);
      } else if (block.type === "tabs" && Array.isArray(block.items)) {
        for (const tab of block.items) {
          if (Array.isArray(tab.blocks)) walkBlocks(tab.blocks);
        }
      }
    }
  };
  walkBlocks(spec.blocks);
  return merged;
}
