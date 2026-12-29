import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, History, LoaderCircle, Pencil, Play, Search, Square, Trash2, X } from "lucide-react";
import { formatScheduleTime, scheduleSummary } from "../../lib/schedule";
import type { ScheduledTask } from "../../types";
import { needsAttention, permissionLabel, runStatusLabel } from "./scheduleView";

const FILTERS = ["全部", "已启用", "已停用", "需关注"] as const;
type Filter = typeof FILTERS[number];
type Action = "run" | "cancel" | "toggle" | "remove";

interface ListProps {
  tasks: ScheduledTask[];
  createdId: string;
  onDismissCreated: () => void;
  labels: { workspace: (cwd: string) => string; title: (task: ScheduledTask) => string };
  onEdit: (task: ScheduledTask) => void;
  onDuplicate: (task: ScheduledTask) => void;
  onFilterChange: () => void;
  onHistory: (task: ScheduledTask) => void;
  onAction: (task: ScheduledTask, action: Action) => Promise<void>;
}

export function TaskList({
  tasks, createdId, onDismissCreated, labels, onEdit, onDuplicate, onFilterChange, onHistory, onAction,
}: ListProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("全部");
  const [confirm, setConfirm] = useState<string | null>(null);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [revealId, setRevealId] = useState("");
  const notice = useRef<HTMLDivElement>(null);
  const revealed = useRef<HTMLElement>(null);
  const created = tasks.find(task => task.id === createdId);
  useEffect(() => {
    if (created?.id) notice.current?.scrollIntoView({ block: "nearest" });
  }, [created?.id]);
  useEffect(() => {
    if (!revealId) return;
    revealed.current?.focus({ preventScroll: true });
    revealed.current?.scrollIntoView({ block: "center" });
  }, [revealId]);
  const visible = useMemo(() => {
    const normalize = (value: string) => value.toLowerCase().replaceAll("\\", "/");
    const needle = normalize(query.trim());
    return tasks.filter(task => {
      // A retry replaces the failure status with "running". Keep its stop action reachable.
      if (filter === "需关注" && !needsAttention(task.lastStatus) && !pending["run:" + task.id]) return false;
      if (filter === "已启用" && !task.enabled) return false;
      if (filter === "已停用" && task.enabled) return false;
      return !needle || [task.name, task.cwd, task.prompt, labels.workspace(task.cwd)]
        .some(value => normalize(value).includes(needle));
    });
  }, [query, filter, tasks, labels, pending]);

  const changeFilter = (next: Filter, search: string) => {
    onDismissCreated();
    setRevealId("");
    setFilter(next);
    setQuery(search);
    setConfirm(null);
    onFilterChange();
  };

  const act = async (task: ScheduledTask, action: Action) => {
    const key = action + ":" + task.id;
    if (pending[key]) return;
    setConfirm(null);
    setPending(prev => ({ ...prev, [key]: true }));
    try {
      await onAction(task, action);
    } finally {
      setPending(prev => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };
  return (
    <>
      {created && <div className="schedule-created" ref={notice}>
        <span role="status">已保存「{labels.title(created)}」 · {created.enabled ? "已启用" : "已停用"}</span>
        <button type="button" className="schedule-history-link" onClick={() => {
          if (visible.includes(created)) changeFilter(filter, query);
          else changeFilter("全部", "");
          setRevealId(created.id);
        }}>{visible.includes(created) ? "定位任务" : "清除筛选并定位"}</button>
        <button type="button" className="icon-button" title="关闭保存提示" onClick={onDismissCreated}><X size={14} /></button>
      </div>}
      <div className="schedule-controls">
        <label className="schedule-search">
          <Search size={15} />
          <input type="search" placeholder="搜索任务、内容或工作目录" aria-label="搜索定时任务"
            value={query} onChange={e => changeFilter(filter, e.target.value)}
            onKeyDown={e => {
              if (e.key === "Escape" && !e.nativeEvent.isComposing && query) {
                e.stopPropagation(); changeFilter(filter, "");
              }
            }} />
        </label>
        <div className="schedule-filters" role="group" aria-label="任务状态">
          {FILTERS.map(label => (
            <button key={label} type="button" aria-pressed={filter === label}
              title={label === "需关注" ? "上次运行失败、超时或中断" : undefined}
              onClick={() => changeFilter(label, query)}>{label}</button>
          ))}
        </div>
      </div>
      <div className="scheduled-task-list">
        {!visible.length && (
          <div className="schedule-no-match">
            <span role="status">没有符合条件的任务</span>
            <button type="button" onClick={() => changeFilter("全部", "")}>清除筛选</button>
          </div>
        )}
        {visible.map(task => {
          const busy = pending["remove:" + task.id] || pending["toggle:" + task.id];
          const running = task.lastStatus === "running" || pending["run:" + task.id];
          const cancelling = pending["cancel:" + task.id];
          const locked = busy || running || cancelling;
          const status = running ? "运行中" : task.lastStatus ? "上次" + runStatusLabel(task.lastStatus) : "未运行";
          const enableOnce = task.frequency === "once" && !task.enabled;
          return (
            <article key={task.id} className={`scheduled-task-row${task.enabled ? "" : " disabled"}`}
              ref={task.id === revealId ? revealed : undefined} tabIndex={-1} aria-label={labels.title(task)}
              onKeyDown={e => { if (e.key === "Escape" && confirm === task.id) { e.stopPropagation(); setConfirm(null); } }}>
              <button type="button" role="switch" aria-checked={task.enabled} disabled={locked}
                className={`schedule-toggle ${task.enabled ? "enabled" : ""}`}
                title={task.enabled ? "停用" : "启用"}
                aria-label={`${task.enabled ? "停用" : "启用"}${labels.title(task)}`}
                onClick={() => {
                  if (enableOnce && (!task.runAt || task.runAt <= Date.now())) {
                    onEdit({ ...task, enabled: true, runAt: null });
                  } else void act(task, "toggle");
                }}><span /></button>
              <div className="scheduled-task-copy">
                <div>
                  <strong title={task.name}>{task.name}</strong>
                  <span title={task.lastMessage || undefined} className={`run-status ${running ? "running" : task.lastStatus || "idle"}`}>{status}</span>
                </div>
                <p title={task.prompt}>{task.prompt}</p>
                <small>
                  <b>{scheduleSummary(task)}</b>
                  <span>{task.enabled ? task.nextRunAt ? "下次 " + formatScheduleTime(task.nextRunAt) : "尚未安排" : "已停用"}</span>
                  <span title={task.cwd}>{labels.workspace(task.cwd)}</span>
                  <span>{permissionLabel(task.permissionMode)}</span>
                  <span>超时 {task.timeoutMinutes ?? 30} 分钟</span>
                  <button type="button" className="schedule-history-link" aria-label={`查看${labels.title(task)}的运行记录`}
                    onClick={() => onHistory(task)}><History size={13} />运行记录</button>
                </small>
              </div>
              <div className="scheduled-task-actions">
                {confirm === task.id && !locked ? (
                  <>
                    <button type="button" className="danger-text-button" onClick={() => void act(task, "remove")}><Check size={14} />确认删除</button>
                    <button type="button" className="icon-button" title="取消" onClick={() => setConfirm(null)}><X size={15} /></button>
                  </>
                ) : (
                  <>
                    {running ? (
                      <button type="button" className="secondary-button danger-text-button" disabled={cancelling}
                        onClick={() => void act(task, "cancel")}>
                        {cancelling ? <LoaderCircle size={14} className="spinner-icon" /> : <Square size={13} />}停止
                      </button>
                    ) : (
                      <button type="button" className="secondary-button" disabled={locked} onClick={() => void act(task, "run")}>
                        <Play size={14} />立即运行
                      </button>
                    )}
                    <button type="button" className="icon-button" title="编辑" disabled={locked} onClick={() => onEdit(task)}><Pencil size={15} /></button>
                    <button type="button" className="icon-button" title="复制为新任务" disabled={busy} onClick={() => onDuplicate(task)}><Copy size={15} /></button>
                    <button type="button" className="icon-button danger" title="删除" disabled={locked} onClick={() => setConfirm(task.id)}><Trash2 size={15} /></button>
                  </>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}
