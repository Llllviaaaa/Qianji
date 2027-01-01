import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { SettingsTools } from "./settings/SettingsTools";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { ScheduleDialog } from "./ScheduleDialog";
import { useFrontendService } from "@qianji/client";
import { schedulePromptWarning, scheduleSeeds } from "../builtin-plugins/core-conversation/schedulePrompt";
import { sidebarProjectLabels } from "../builtin-plugins/core-sidebar/sidebarHelpers";
import { parseLocalRunAt, toDatetimeLocalValue } from "../builtin-plugins/bot-mode/scheduleLocalTime";
import { queryKeys } from "../lib/queries";
import { describeError } from "../lib/errors";
import { localPathKey } from "@qianji/protocol";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { scheduleClient } from "../lib/scheduleClient";
import { scheduleSummary } from "../lib/schedule";
import { CalendarClock, Expand, FolderOpen, LoaderCircle, Plus, RefreshCw, Search, X } from "lucide-react";
import { TaskList } from "./schedule/TaskList";
import { RunHistory } from "./schedule/RunHistory";
import { duplicateTask, isDefaultWorkspace, permissionLabel, workspaceName } from "./schedule/scheduleView";
import { agent } from "../lib/agent";
import type { ScheduledFrequency, ScheduledPermissionMode, ScheduledRunRecord, ScheduledTask } from "../types";
import { isTauriDesktop } from "../lib/tauriRuntime";

interface ScheduledTasksPageProps {
  onExpand?: () => void;
  workspaces: string[];
  defaultWorkspace?: string;
  onTasksChanged: () => void;
  onOpenSession: (workspace: string, file: string) => void;
  onError: (message: string) => void;
}

const EMPTY_TASK: ScheduledTask = {
  id: "",
  name: "",
  prompt: "",
  cwd: "",
  frequency: "daily",
  scope: "agent",
  hour: 9,
  minute: 0,
  weekday: 1,
  permissionMode: "ask",
  timeoutMinutes: 30,
  enabled: true,
  lastRunAt: null,
  nextRunAt: null,
  lastStatus: "",
  lastMessage: "",
};

function uniqueWorkspaces(workspaces: string[]): string[] {
  const seen = new Set<string>();
  return workspaces.filter((workspace) => {
    const key = localPathKey(workspace);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const NO_TASKS: ScheduledTask[] = [];
const NO_RUNS: ScheduledRunRecord[] = [];

interface HistorySelection {
  issuesOnly: boolean;
  // Omit on entry to a task's history to show its latest result. null closes all rows.
  expandedId?: string | null;
  followingTaskId?: string;
  taskId?: string;
}

export function ScheduledTasksPage({
  onExpand,
  workspaces,
  defaultWorkspace,
  onTasksChanged,
  onOpenSession,
  onError,
}: ScheduledTasksPageProps) {
  const defaultDirQuery = useQuery({
    queryKey: ["default-workspace-dir", defaultWorkspace ?? ""],
    queryFn: () => agent.quickChatDir(),
    enabled: !defaultWorkspace && isTauriDesktop(),
    staleTime: Infinity,
  });
  const effectiveDefaultWorkspace = (defaultWorkspace?.trim() || defaultDirQuery.data || "").trim();
  const workspaceOptions = useMemo(
    () => uniqueWorkspaces([effectiveDefaultWorkspace, ...workspaces]),
    [effectiveDefaultWorkspace, workspaces],
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const navigation = useFrontendService("navigationService");
  const route = onExpand ? undefined : navigation?.getSnapshot().activeRoute;
  const seed = route && scheduleSeeds.get(route);
  // Leave the handoff available through React's double initialization, then
  // release it as soon as the editor is mounted.
  useEffect(() => { if (route) scheduleSeeds.delete(route); }, [route]);
  const [editorOpen, setEditorOpen] = useState(Boolean(seed));
  const [draft, setDraft] = useState<ScheduledTask>(() => seed ? {
    ...EMPTY_TASK, ...seed, name: Array.from(seed.prompt.split(/\r?\n/, 1)[0] ?? "").slice(0, 32).join(""),
    permissionMode: "read-only", enabled: false,
  } : EMPTY_TASK);
  const [source, setSource] = useState<"conversation" | { taskName: string } | null>(seed ? "conversation" : null);
  const [createdId, setCreatedId] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<HistorySelection>({ issuesOnly: false, expandedId: null });
  const historyRef = useRef<HTMLElement>(null);

  const queryClient = useQueryClient();
  const scheduled = useQuery({
    queryKey: queryKeys.scheduled(),
    queryFn: scheduleClient.overview,
  });
  const tasks = scheduled.data?.tasks ?? NO_TASKS;
  // Keep the same project hint when a search hides the other matching task.
  const labels = useMemo(() => {
    const names = sidebarProjectLabels(tasks.map(task => task.cwd), path => workspaceName(path, effectiveDefaultWorkspace));
    const projects = new Map<string, Set<string>>();
    for (const task of tasks) {
      const group = projects.get(task.name) ?? new Set<string>();
      group.add(localPathKey(task.cwd));
      projects.set(task.name, group);
    }
    const workspace = (cwd: string) => names.get(localPathKey(cwd)) ?? workspaceName(cwd, effectiveDefaultWorkspace);
    const title = (task: ScheduledTask) => (projects.get(task.name)?.size ?? 0) > 1
      ? `${workspace(task.cwd)} · ${task.name}` : task.name;
    return { workspace, title };
  }, [tasks, effectiveDefaultWorkspace]);
  const scope = tasks.find(task => task.id === history.taskId);
  // The global overview is capped, so filtering it locally can lose whole days.
  const taskRuns = useQuery({
    queryKey: [...queryKeys.scheduled(), "runs", scope?.id],
    queryFn: () => scheduleClient.listRuns(scope?.id),
    enabled: Boolean(scope),
  });
  const runs = (scope ? taskRuns.data : scheduled.data?.runs) ?? NO_RUNS;
  const expandedRunId = history.followingTaskId
    ? runs.find(run => run.taskId === history.followingTaskId && run.trigger === "manual" && run.status === "running")?.id ?? null
    : history.expandedId === undefined && scope ? runs[0]?.id ?? null : history.expandedId ?? null;
  const openHistory = (task?: ScheduledTask) => {
    setHistory(task ? { issuesOnly: false, taskId: task.id } : { issuesOnly: false, expandedId: null });
    historyRef.current?.focus({ preventScroll: true });
    historyRef.current?.scrollIntoView({ block: "start" });
  };
  const stopFollowing = () => setHistory(current => current.followingTaskId
    ? { issuesOnly: current.issuesOnly, taskId: current.taskId, expandedId: null }
    : current);
  // The spinner is for the first load and the refresh button; event-driven
  // refreshes after a run update stay silent, as before.
  const loading = scheduled.isPending || manualRefreshing;
  const reload = useCallback(
    () => queryClient.invalidateQueries({ queryKey: queryKeys.scheduled() }),
    [queryClient],
  );
  const refreshNow = () => {
    setManualRefreshing(true);
    void reload().finally(() => setManualRefreshing(false));
  };

  const reportSubscriptionError = useEffectEvent((error: unknown) => {
    onError("定时任务自动刷新不可用，请手动刷新。" + describeError(error));
  });
  useEffect(() => {
    if (!isTauriDesktop()) return;
    let disposed = false;
    let reported = false;
    let refreshTimer: number | undefined;
    const unlisten: UnlistenFn[] = [];
    const queueRefresh = () => {
      if (disposed) return;
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => void reload(), 100);
    };
    const subscribe = (registration: Promise<UnlistenFn>) => {
      void registration.then(stop => {
        if (disposed) stop();
        else unlisten.push(stop);
      }).catch(error => {
        if (disposed || reported) return;
        reported = true;
        reportSubscriptionError(error);
      });
    };
    subscribe(scheduleClient.onTaskUpdated(queueRefresh));
    subscribe(scheduleClient.onRunUpdated(queueRefresh));
    return () => {
      disposed = true;
      window.clearTimeout(refreshTimer);
      unlisten.forEach((stop) => stop());
    };
  }, [reload]);

  const openCreate = (original?: ScheduledTask) => {
    stopFollowing();
    setSource(original ? { taskName: labels.title(original) } : null);
    setDraft(original ? duplicateTask(original, tasks)
      : { ...EMPTY_TASK, cwd: effectiveDefaultWorkspace || workspaceOptions[0] || "" });
    setSaveError("");
    setEditorOpen(true);
  };

  const pickTaskDirectory = async () => {
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title: "选择计划任务工作目录",
      ...(draft.cwd ? { defaultPath: draft.cwd } : {}),
    });
    if (typeof selected === "string" && selected.trim()) {
      setDraft((current) => ({ ...current, cwd: selected.trim() }));
    }
  };

  const selectableWorkspaces = useMemo(
    () => uniqueWorkspaces([...workspaceOptions, draft.cwd]),
    [draft.cwd, workspaceOptions],
  );

  const openEdit = (task: ScheduledTask) => {
    stopFollowing();
    setSource(null);
    setDraft({ ...task });
    setSaveError("");
    setEditorOpen(true);
  };

  const save = async () => {
    if (saving) return;
    if (source === "conversation") {
      const warning = schedulePromptWarning(draft.prompt.trim()) || schedulePromptWarning(draft.name.trim());
      if (warning) {
        setSaveError(warning);
        return;
      }
    }
    if (draft.frequency === "once" && (!draft.runAt || draft.runAt <= Date.now())) {
      setSaveError("请选择未来的单次执行日期和时间");
      return;
    }
    setSaveError("");
    setSaving(true);
    try {
      const saved = await agent.saveScheduledTask({ ...draft, name: draft.name.trim(), prompt: draft.prompt.trim() });
      setCreatedId(draft.id ? "" : saved.id);
      setEditorOpen(false);
      await reload();
    } catch (error) {
      setSaveError(describeError(error));
    } finally {
      setSaving(false);
    }
  };

  const actOnTask = async (task: ScheduledTask, action: "run" | "toggle" | "cancel" | "remove") => {
    const taskId = scope?.id === task.id ? task.id : undefined;
    const follow = { issuesOnly: false, expandedId: null, followingTaskId: task.id, taskId };
    try {
      if (action === "run") {
        setHistory(follow);
        const result = await agent.runScheduledTask(task.id);
        if (!result.success && result.run.status !== "cancelled") onError("任务未完成，请查看运行记录");
        onTasksChanged();
        // Only reveal this result if the user hasn't picked another run or filter since.
        setHistory(current => current === follow ? { issuesOnly: false, expandedId: result.run.id, taskId } : current);
      } else if (action === "cancel") {
        await agent.cancelScheduledTask(task.id);
      } else if (action === "toggle") {
        await agent.saveScheduledTask({ ...task, enabled: !task.enabled });
      } else {
        await agent.deleteScheduledTask(task.id);
      }
    } catch (error) {
      if (action === "run") setHistory(current => current === follow ? { ...history, followingTaskId: undefined } : current);
      onError(describeError(error));
    } finally {
      await reload();
    }
  };

  const createButton = <button type="button" className="primary-button qj-new-schedule" onClick={() => openCreate()}>
    <Plus size={15} />新建任务
  </button>;
  const refresh = <button type="button" className="icon-button" title={onExpand ? "刷新任务" : "刷新"} onClick={refreshNow} disabled={loading}>
    <RefreshCw size={16} className={loading ? "spinner-icon" : ""} />
  </button>;
  return (
    <section className="scheduled-tasks-page" data-embedded={onExpand ? "true" : undefined}>
      {onExpand ? (
        <SettingsTools>
          {tasks.length > 0 && <button type="button" className="icon-button" title="搜索和筛选任务"
            aria-expanded={filtersOpen} onClick={() => setFiltersOpen(open => !open)}><Search size={16} /></button>}
          <button type="button" className="icon-button" title="在独立页面管理定时任务"
            aria-label="在独立页面管理定时任务" onClick={onExpand}><Expand size={16} /></button>
          {refresh}
          {createButton}
        </SettingsTools>
      ) : (
        <header className="work-center-header">
          <h1>定时任务</h1>
          <div className="work-center-header-actions">{refresh}{createButton}</div>
        </header>
      )}

      {scheduled.isError && <div className="schedule-load-error" role="alert">
        <span>{scheduled.data ? "刷新失败，以下是上次的结果。" : "加载定时任务失败。"}{describeError(scheduled.error)}</span>
        <button type="button" className="secondary-button" disabled={loading} onClick={refreshNow}>重试</button>
      </div>}
      {tasks.length > 0 ? (
        <TaskList embedded={Boolean(onExpand)} filtersOpen={!onExpand || filtersOpen} tasks={tasks} labels={labels} onFilterChange={stopFollowing} onHistory={openHistory}
          createdId={createdId} onDismissCreated={() => setCreatedId("")}
          onEdit={openEdit} onDuplicate={openCreate} onAction={actOnTask} />
      ) : loading ? (
        <div className="work-center-empty" role="status"><LoaderCircle className="spinner-icon" size={21} />正在加载定时任务…</div>
      ) : !scheduled.isError && (
        <div className="work-center-empty">
          <CalendarClock size={26} />
          <strong>还没有定时任务</strong>
          <span>可以先试试让千机在每个工作日早上检查项目，整理待办。</span>
        </div>
      )}

      {(runs.length > 0 || tasks.length > 0) && <RunHistory embedded={Boolean(onExpand)} runs={runs} defaultWorkspace={effectiveDefaultWorkspace}
        historyRef={historyRef} taskName={scope ? labels.title(scope) : undefined} onShowAll={() => openHistory()}
        loading={Boolean(scope && taskRuns.isPending)} failed={Boolean(scope && taskRuns.isError)} onRetry={refreshNow}
        expandedId={expandedRunId} issuesOnly={history.issuesOnly} onOpenSession={onOpenSession}
        onExpand={expandedId => setHistory({ issuesOnly: history.issuesOnly, expandedId, taskId: scope?.id })}
        onIssuesOnlyChange={issuesOnly => setHistory({ issuesOnly, expandedId: null, taskId: scope?.id })} />}

      {editorOpen && (
        <ScheduleDialog draft={draft} saving={saving} close={() => setEditorOpen(false)}>{(dismiss) => (
          <form className="schedule-editor" onSubmit={(event) => { event.preventDefault(); void save(); }}
            onKeyDown={event => {
              if (source && event.key === "Enter" && event.target instanceof HTMLInputElement
                && !event.nativeEvent.isComposing) event.preventDefault();
            }}>
            <header>
              <div>
                <strong>{draft.id ? "编辑计划任务" : "新建计划任务"}</strong>
                {source === "conversation"
                  ? <small>来自对话，仅带入这条指令。请核对目录和时间，默认只读、停用。</small>
                  : source
                    ? <small>从「{source.taskName}」复制。副本默认只读、停用，原任务保持不变。</small>
                    : <small>任务在本机执行，并固定使用下面选择的权限。</small>}
                {draft.model && <small>指定模型 · {draft.model.provider} / {draft.model.model}</small>}
              </div>
              <button type="button" className="icon-button" title="关闭" onClick={dismiss}><X size={17} /></button>
            </header>
            <label><span>名称</span><input value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} placeholder="例如：每日检查未提交更改" required /></label>
            <label>
              <span>工作目录</span>
              <div className="schedule-cwd-picker">
                <select value={draft.cwd} onChange={(event) => setDraft((current) => ({ ...current, cwd: event.target.value }))} required>
                  <option value="" disabled>选择工作目录</option>
                  {selectableWorkspaces.map((workspace) => (
                    <option key={workspace} value={workspace}>
                      {isDefaultWorkspace(workspace, effectiveDefaultWorkspace) ? "默认工作区（快速对话）" : workspaceName(workspace, effectiveDefaultWorkspace)} — {workspace}
                    </option>
                  ))}
                </select>
                {isTauriDesktop() && (
                  <button type="button" className="secondary-button schedule-cwd-browse-btn" onClick={() => void pickTaskDirectory()} title="选择其他文件夹">
                    <FolderOpen size={14} />浏览…
                  </button>
                )}
              </div>
            </label>
            <label><span>要完成的任务</span><textarea value={draft.prompt} onChange={(event) => setDraft((current) => ({ ...current, prompt: event.target.value }))} placeholder="描述每次运行时要完成的工作" required rows={5} /></label>
            <label><span>运行权限</span><select value={draft.permissionMode} onChange={(event) => setDraft((current) => ({ ...current, permissionMode: event.target.value as ScheduledPermissionMode }))}><option value="read-only">只读</option><option value="ask">先询问（无界面确认时阻止操作）</option><option value="workspace-write">工作区写入</option></select><small className="schedule-field-help">计划任务不会使用完全访问；需要交互确认的工具会被权限守卫阻止并写入运行记录。</small></label>
            <div className="schedule-editor-grid">
              <label><span>频率</span><select value={draft.frequency} onChange={(event) => setDraft((current) => ({ ...current, frequency: event.target.value as ScheduledFrequency }))}><option value="interval">每隔 N 分钟</option><option value="hourly">每小时</option><option value="daily">每天</option><option value="weekdays">工作日</option><option value="weekly">每周</option><option value="once">单次</option></select></label>
              {draft.frequency === "interval" && <label><span>间隔（分钟）</span><input type="number" min={5} max={1440} value={draft.intervalMinutes ?? 30} onChange={(event) => setDraft((current) => ({ ...current, intervalMinutes: Number(event.target.value) }))} /></label>}
              {draft.frequency === "weekly" && <label><span>星期</span><select value={draft.weekday} onChange={(event) => setDraft((current) => ({ ...current, weekday: Number(event.target.value) }))}>{["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"].map((label, index) => <option key={label} value={index}>{label}</option>)}</select></label>}
              {draft.frequency === "once" && (
                <label className="schedule-once">
                  <span>执行日期和时间（本机时区 {Intl.DateTimeFormat().resolvedOptions().timeZone}）</span>
                  <input type="datetime-local" required value={toDatetimeLocalValue(draft.runAt)}
                    onChange={(event) => {
                      const runAt = parseLocalRunAt(event.target.value);
                      setSaveError("");
                      setDraft((current) => runAt == null ? { ...current, runAt: null }
                        : { ...current, runAt, hour: new Date(runAt).getHours(), minute: new Date(runAt).getMinutes() });
                    }} />
                </label>
              )}
              {draft.frequency !== "once" && draft.frequency !== "hourly" && draft.frequency !== "interval" && <label><span>小时</span><input type="number" min={0} max={23} value={draft.hour} onChange={(event) => setDraft((current) => ({ ...current, hour: Number(event.target.value) }))} /></label>}
              {draft.frequency !== "once" && draft.frequency !== "interval" && <label><span>分钟</span><input type="number" min={0} max={59} value={draft.minute} onChange={(event) => setDraft((current) => ({ ...current, minute: Number(event.target.value) }))} /></label>}
              <label><span>超时（分钟）</span><input type="number" min={1} max={240} value={draft.timeoutMinutes ?? 30} onChange={(event) => setDraft((current) => ({ ...current, timeoutMinutes: Number(event.target.value) }))} /></label>
            </div>
            <label className="schedule-enable">
              <input type="checkbox" checked={draft.enabled} onChange={event => {
                const enabled = event.currentTarget.checked;
                setDraft(current => ({ ...current, enabled }));
              }} />
              保存后启用定时执行
            </label>
            {saveError && <div role="alert">{saveError}</div>}
            <footer>
              <small className="schedule-preview" role="status">
                {draft.enabled ? "启用" : "停用"} · {scheduleSummary(draft)} · {permissionLabel(draft.permissionMode)}
              </small>
              <button type="button" className="secondary-button" onClick={dismiss}>取消</button>
              <button type="submit" className="primary-button" disabled={saving || !draft.name.trim() || !draft.prompt.trim() || !draft.cwd}>
                {saving && <LoaderCircle size={14} className="spinner-icon" />}保存任务
              </button>
            </footer>
          </form>
        )}</ScheduleDialog>
      )}
    </section>
  );
}
