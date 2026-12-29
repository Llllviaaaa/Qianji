import { useId, useRef, useState, type ReactNode } from "react";
import { ArrowRight, CheckCheck, ChevronDown, ChevronUp, CircleAlert, History, PencilLine } from "lucide-react";
import { taskLabel, taskTime, type AttentionStatus, type ProjectTask } from "./recentProjectTask";

export function HomeTaskLinks({ latest, drafts, attention, running, onOpen }: {
  latest: ProjectTask;
  drafts: readonly ProjectTask[];
  attention: ReadonlyMap<ProjectTask, AttentionStatus>;
  running: boolean;
  onOpen: (item: ProjectTask) => void;
}) {
  const remaining = drafts.filter(item => !attention.has(item));

  function link(item: ProjectTask) {
    const label = taskLabel(item);
    const recent = latest === item;
    const issue = attention.get(item);
    const status = issue ?? (recent && running ? "进行中" : recent && item !== remaining[0] ? "上次任务" : "待续写");
    const Icon = issue === "待确认" ? CheckCheck : issue ? CircleAlert : status === "待续写" ? PencilLine : History;
    return (
      <button key={item.file} type="button" className="qj-home-resume" data-testid={recent ? "home-resume" : undefined}
        title={label} onClick={() => onOpen(item)}>
        <Icon size={16} aria-hidden="true" />
        <span>{status}{issue && drafts.includes(item) && " · 草稿"}</span>
        <bdi>{label}</bdi>
        <span className="qj-home-time">{taskTime(item)}</span>
        <ArrowRight size={15} aria-hidden="true" />
      </button>
    );
  }

  return (
    <div className="qj-home-links">
      <TaskGroup items={[...attention.keys()]} link={link} attention />
      {!attention.has(latest) && remaining[0] !== latest && link(latest)}
      <TaskGroup items={remaining} link={link} />
    </div>
  );
}

function TaskGroup({ items, link, attention = false }: {
  items: readonly ProjectTask[];
  link: (item: ProjectTask) => ReactNode;
  attention?: boolean;
}) {
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [first, ...others] = items;
  if (!first) return null;
  const more = attention ? `另有 ${others.length} 项需关注` : `展开其余 ${others.length} 份草稿`;
  const less = attention ? "收起提醒" : "收起草稿";
  return (
    <div className="qj-home-links" onKeyDown={event => {
      if (event.key !== "Escape" || !expanded) return;
      event.preventDefault();
      event.stopPropagation();
      setExpanded(false);
      toggle.current?.focus();
    }}>
      <div className="qj-home-link-row">
        {link(first)}
        {others.length > 0 && (
          <button type="button" className="qj-home-action" ref={toggle} aria-controls={id} aria-expanded={expanded}
            onClick={() => setExpanded(previous => !previous)}>
            {expanded ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
            {expanded ? less : more}
          </button>
        )}
      </div>
      {others.length > 0 && (
        <div id={id} className="qj-home-other-drafts" hidden={!expanded} role="group"
          aria-label={attention ? "其余需关注的任务" : "其余待续写任务"}>
          {expanded && others.map(link)}
        </div>
      )}
    </div>
  );
}
