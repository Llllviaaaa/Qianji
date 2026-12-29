import { useId, useRef, useState } from "react";
import { ArrowRight, CheckCheck, ChevronDown, ChevronUp, History, PencilLine } from "lucide-react";
import { taskLabel, taskTime, type ProjectTask } from "./recentProjectTask";

export function HomeTaskLinks({ latest, drafts, pending, running, onOpen }: {
  latest: ProjectTask;
  drafts: readonly ProjectTask[];
  pending: boolean;
  running: boolean;
  onOpen: (item: ProjectTask) => void;
}) {
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [first, ...others] = drafts;

  function link(item: ProjectTask) {
    const label = taskLabel(item);
    const recent = latest === item;
    const status = recent && pending ? "待确认" : recent && running ? "进行中"
      : recent && item !== first ? "上次任务" : "待续写";
    const Icon = status === "待确认" ? CheckCheck : status === "待续写" ? PencilLine : History;
    return (
      <button key={item.file} type="button" className="qj-home-resume" data-testid={recent ? "home-resume" : undefined}
        title={label} onClick={() => onOpen(item)}>
        <Icon size={16} aria-hidden="true" />
        <span>{status}</span>
        <bdi>{label}</bdi>
        <span className="qj-home-time">{taskTime(item)}</span>
        <ArrowRight size={15} aria-hidden="true" />
      </button>
    );
  }

  return (
    <div className="qj-home-links" onKeyDown={event => {
      if (event.key !== "Escape" || !expanded) return;
      event.preventDefault();
      event.stopPropagation();
      setExpanded(false);
      toggle.current?.focus();
    }}>
      {first && first !== latest && link(latest)}
      <div className="qj-home-link-row">
        {link(first ?? latest)}
        {others.length > 0 && (
          <button type="button" className="qj-home-action" ref={toggle} aria-controls={id} aria-expanded={expanded}
            onClick={() => setExpanded(previous => !previous)}>
            {expanded ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
            {expanded ? "收起草稿" : `展开其余 ${others.length} 份草稿`}
          </button>
        )}
      </div>
      {others.length > 0 && (
        <div id={id} className="qj-home-other-drafts" hidden={!expanded} role="group" aria-label="其余待续写任务">
          {expanded && others.map(link)}
        </div>
      )}
    </div>
  );
}
