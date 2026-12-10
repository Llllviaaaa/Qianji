/** How a Bot deliverable file is shown: its kind icon and its size label. */
import type { ReactElement } from "react";
import { AudioLines, FileArchive, FileCode, FileSpreadsheet, FileText, Film, Globe, Image as ImageIcon } from "lucide-react";
import type { BotFileCardKind } from "@qianji/protocol";

export function renderBotFileKindIcon(kind: BotFileCardKind): ReactElement {
  switch (kind) {
    case "image":
    case "svg":
      return <ImageIcon size={17} strokeWidth={1.85} />;
    case "video":
      return <Film size={17} strokeWidth={1.85} />;
    case "audio":
      return <AudioLines size={17} strokeWidth={1.85} />;
    case "csv":
      return <FileSpreadsheet size={17} strokeWidth={1.85} />;
    case "html":
      return <Globe size={17} strokeWidth={1.85} />;
    case "code":
    case "json":
      return <FileCode size={17} strokeWidth={1.85} />;
    case "archive":
      return <FileArchive size={17} strokeWidth={1.85} />;
    default:
      return <FileText size={17} strokeWidth={1.85} />;
  }
}

/** `""` for a missing or empty size. */
export function formatBotFileBytes(bytes?: number): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
