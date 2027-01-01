import { useRef, useState, type ReactNode } from "react";
import { Plus, FolderOpen, UserRound } from "lucide-react";
import { useDismissOnOutside } from "../../hooks/useDismissOnOutside";
import { MemoryEditor, type MemoryCommands } from "./MemoryEditor";

/** Reading private notes is always explicit. Only the selected scope is opened. */
export function MemoryCollection({ cwd, trustBanner }: { cwd: string; trustBanner?: ReactNode }) {
  const personal = useRef<MemoryCommands>(null);
  const project = useRef<MemoryCommands>(null);
  const [picking, setPicking] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useDismissOnOutside(root, picking, setPicking, { nested: true });
  return <section className="qj-memory-collection">
    <header>
      <h2>已保存的记忆</h2>
      <div className="qj-memory-picker" ref={root}>
        <button type="button" className="primary-button" aria-expanded={picking}
          onClick={() => setPicking(value => !value)}><Plus size={16} />添加记忆</button>
        {picking && <div data-escape-layer className="qj-memory-choices" role="group" aria-label="保存位置">
          <button type="button" onClick={() => { setPicking(false); personal.current?.add(); }}>
            <UserRound size={16} />所有项目
          </button>
          <button type="button" disabled={!cwd.trim()} onClick={() => { setPicking(false); project.current?.add(); }}>
            <FolderOpen size={16} />当前项目
          </button>
        </div>}
      </div>
    </header>
    <MemoryEditor ref={personal} scope="user" />
    <MemoryEditor key={cwd} ref={project} scope="project" cwd={cwd} />
    {trustBanner}
  </section>;
}
