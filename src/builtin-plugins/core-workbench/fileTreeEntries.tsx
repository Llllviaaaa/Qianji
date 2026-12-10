import type { ReactElement } from "react";
import { FileCode2, FileText, Globe } from "lucide-react";

const CODE_EXTS = new Set([
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rs", "go", "java", "c", "cpp", "h", "hpp",
  "css", "scss", "less", "json", "toml", "yaml", "yml", "sh", "ps1", "vue", "svelte", "sql",
]);

/** The icon a file gets in the workspace tree. */
export function renderFileGlyph(fileName: string): ReactElement {
  const dot = fileName.lastIndexOf(".");
  const ext = dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : "";
  if (ext === "html" || ext === "htm" || ext === "svg") {
    return <Globe size={14} className="pid-wb-icon-file is-web" />;
  }
  if (CODE_EXTS.has(ext)) {
    return <FileCode2 size={14} className="pid-wb-icon-file is-code" />;
  }
  return <FileText size={14} className="pid-wb-icon-file" />;
}

/** Folders first, then by name with numbers in numeric order. */
export function sortEntries<T extends { readonly name: string; readonly isDir: boolean }>(entries: readonly T[]): T[] {
  return [...entries].sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  });
}
