import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, CircleDashed, Clock3, Copy, LoaderCircle, MessageSquare } from "lucide-react";
import type { ScheduledRunRecord } from "../../types";
import { describeError } from "../../lib/errors";
import { showToast } from "../../notifications";
import { formatDuration, formatRunTime, needsAttention, runStatusLabel, workspaceName } from "./scheduleView";

function RunStatusIcon({ status }: { status: ScheduledRunRecord["status"] }) {
  if (status === "running") return <LoaderCircle size={15} className="spinner-icon" />;
  if (status === "success") return <CheckCircle2 size={15} />;
  if (status === "error" || status === "timed-out") return <AlertCircle size={15} />;
  return <CircleDashed size={15} />;
}

interface HistoryProps {
  runs: ScheduledRunRecord[];
  defaultWorkspace: string;
  onOpenSession: (cwd: string, sessionFile: string) => void;
  expandedId: string | null;
  issuesOnly: boolean;
  onIssuesOnlyChange: (issuesOnly: boolean) => void;
  onExpand: (id: string | null) => void;
}

async function copyOutput(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    showToast("已复制运行结果", "info");
  } catch (error) {
    showToast("复制失败，请手动选择结果复制。" + describeError(error), "error");
  }
}

export function RunHistory({
  runs, defaultWorkspace, onOpenSession, expandedId, onExpand, issuesOnly, onIssuesOnlyChange,
}: HistoryProps) {
  const visible = issuesOnly ? runs.filter(run => needsAttention(run.status)) : runs;
  return (
    <section className="scheduled-run-history" aria-label="运行记录">
      <header>
        <div><h2>运行记录</h2><span>{runs.length ? `最近 ${runs.length} 次` : "暂无记录"}</span></div>
        {runs.length > 0 && <label><input type="checkbox" checked={issuesOnly}
          onChange={e => onIssuesOnlyChange(e.target.checked)} />只看异常</label>}
      </header>
      {!visible.length && <div className="scheduled-run-empty">
        <Clock3 size={17} /><span>{runs.length ? "最近没有失败、超时或中断的记录" : "任务运行后会在这里显示结果"}</span>
      </div>}
      <div className="scheduled-run-list">
        {visible.map(run => {
          const expanded = expandedId === run.id;
          const sessionFile = run.sessionFile;
          return (
            <article className={`scheduled-run-row ${run.status}`} key={run.id}>
              <button type="button" className="scheduled-run-summary" aria-expanded={expanded}
                onClick={() => onExpand(expanded ? null : run.id)}>
                <span className="scheduled-run-status-icon"><RunStatusIcon status={run.status} /></span>
                <span className="scheduled-run-copy">
                  <strong title={run.taskName}>{run.taskName}</strong>
                  <small>{formatRunTime(run.startedAt)} · {run.durationMs == null && run.status !== "running" ? "耗时未知" : formatDuration(run.durationMs)} · {run.trigger === "manual" ? "手动运行" : "计划运行"}</small>
                </span>
                <span className={`run-status ${run.status}`}>{runStatusLabel(run.status)}</span>
                {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </button>
              {expanded && (
                <div className="scheduled-run-detail">
                  <div className="scheduled-run-path">
                    <span>{run.cwdFromCurrentTask ? "当前目录（旧记录未保存目录）" : workspaceName(run.cwd, defaultWorkspace) || "未记录目录"}</span>
                    <code title={run.cwd}>{run.cwd}</code>
                    {run.exitCode != null && <em>退出码 {run.exitCode}</em>}
                  </div>
                  <pre>{run.output || (run.status === "running" ? "任务正在执行…" : "没有文本输出")}</pre>
                  <div className="schedule-result-actions">
                    {sessionFile && run.cwd && <button type="button" className="secondary-button"
                      onClick={() => onOpenSession(run.cwd, sessionFile)}><MessageSquare size={14} />打开会话</button>}
                    {run.output && <button type="button" className="secondary-button"
                      onClick={() => void copyOutput(run.output)}><Copy size={14} />复制结果</button>}
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
