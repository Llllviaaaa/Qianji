/**
 * Thin helpers over Pi session-tree RPC (get_tree / fork).
 * Pure command builders are unit-tested; transport stays in the store.
 */

export interface SessionTreeEntry {
  type?: string;
  id?: string;
  parentId?: string | null;
  timestamp?: string | number;
  message?: {
    role?: string;
    content?: unknown;
    timestamp?: number;
  };
  [key: string]: unknown;
}

export interface SessionTreeNode {
  entry: SessionTreeEntry;
  children: SessionTreeNode[];
  label?: string;
  labelTimestamp?: string;
}

export interface FlatTreeNode {
  entryId: string;
  parentId: string | null;
  role: string;
  summary: string;
  depth: number;
  isLeaf: boolean;
  childCount: number;
}

function textFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block) => block && typeof block === "object" && (block as { type?: string }).type === "text")
    .map((block) => (block as { text?: string }).text ?? "")
    .join("");
}

function summarizeEntry(entry: SessionTreeEntry): { role: string; summary: string } {
  if (entry.type === "message" && entry.message) {
    const role = entry.message.role || "message";
    const text = textFromContent(entry.message.content).replace(/\s+/g, " ").trim();
    return {
      role,
      summary: text ? (text.length > 120 ? `${text.slice(0, 117)}…` : text) : `(${role})`,
    };
  }
  const type = typeof entry.type === "string" ? entry.type : "entry";
  const label = typeof entry.label === "string" ? entry.label : type;
  return { role: type, summary: label };
}

export function flattenSessionTree(
  tree: SessionTreeNode[] | undefined | null,
  leafId?: string | null,
): FlatTreeNode[] {
  const result: FlatTreeNode[] = [];

  const walk = (nodes: SessionTreeNode[], depth: number) => {
    for (const node of nodes) {
      const entryId = typeof node.entry?.id === "string" ? node.entry.id : "";
      if (!entryId) continue;
      const { role, summary } = summarizeEntry(node.entry);
      const children = Array.isArray(node.children) ? node.children : [];
      result.push({
        entryId,
        parentId: typeof node.entry.parentId === "string" ? node.entry.parentId : null,
        role,
        summary: node.label || summary,
        depth,
        isLeaf: leafId ? entryId === leafId : children.length === 0,
        childCount: children.length,
      });
      walk(children, depth + 1);
    }
  };

  walk(Array.isArray(tree) ? tree : [], 0);
  return result;
}
