import { ChevronDown, FileCode2 } from "lucide-react";
import { WorkbenchMenu } from "../../builtin-plugins/core-workbench/WorkbenchMenu";

type Change = { path: string; stats?: { added: number; deleted: number } };

export function ReviewFileMenu({ changes, onJump }: {
  changes: ReadonlyArray<Change>;
  onJump: (path: string) => void;
}) {
  const label = <strong>{changes.length} 个文件</strong>;
  if (changes.length < 2) return label;
  return (
    <WorkbenchMenu label="跳转到改动" className="qj-review-files"
      trigger={<>{label}<ChevronDown size={13} /></>}>
      {changes.map(({ path, stats }, i) => (
        <button key={i + path} title={path} type="button" onClick={() => onJump(path)}>
          <FileCode2 size={14} />
          <span>{path}</span>
          {stats && <span className="pid-wb-diff-counts">
            {stats.added > 0 && <em className="add">+{stats.added}</em>}
            {stats.deleted > 0 && <em className="del">−{stats.deleted}</em>}
          </span>}
        </button>
      ))}
    </WorkbenchMenu>
  );
}
