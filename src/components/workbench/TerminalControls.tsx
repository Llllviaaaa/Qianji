import { Eraser, Folder, Plus, SquareTerminal, X } from "lucide-react";

interface TerminalControlsProps {
  cwd: string;
  sessions: readonly { id: string; title: string; shell: string; exitCode?: number | null }[];
  active: string | null;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onClose: (id: string) => void;
  onClear: () => void;
  canCreate: boolean;
}

/** One compact toolbar for the terminal pane. Keep the bottom drawer's own tab strip. */
export function TerminalControls({ cwd, sessions, active, onSelect, onCreate, onClose, onClear, canCreate }: TerminalControlsProps) {
  return (
    <div className="qj-terminal-tools">
      <Folder aria-hidden size={14} />
      <span title={cwd}>{cwd.split(/[\\/]/).filter(Boolean).at(-1) || cwd || "尚未选择工作区"}</span>
      {sessions.length > 0 && <>
        <SquareTerminal aria-hidden size={14} />
        <select value={active ?? ""} aria-label="切换终端" onChange={e => onSelect(e.target.value)}>
          {sessions.map((item, i) => {
            const name = item.shell.split(/[\\/]/).pop()?.replace(/\.exe$/i, "") || "终端";
            return <option key={item.id} value={item.id} title={item.title}>
              {name} {i + 1}{item.exitCode !== undefined ? " · 已退出" : ""}
            </option>;
          })}
        </select>
      </>}
      <button type="button" className="pid-wb-btn small" aria-label="新建终端" title="新建终端"
        onClick={onCreate} disabled={!canCreate}>
        <Plus size={14} /><span>新建终端</span>
      </button>
      <button type="button" className="pid-wb-icon-btn" title="清屏" aria-label="清屏"
        disabled={!active} onClick={onClear}><Eraser size={15} /></button>
      <button type="button" className="pid-wb-icon-btn" title="结束当前终端" aria-label="结束当前终端"
        disabled={!active} onClick={() => active && onClose(active)}><X size={14} /></button>
    </div>
  );
}
