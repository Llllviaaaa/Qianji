import { useCallback, useMemo, useSyncExternalStore } from "react";
import { FileText, ListChecks, LoaderCircle, X } from "lucide-react";
import {
  useComposerState, useFrontendService, useNavigationState, useSessionState, useWorkspaceState,
} from "@qianji/client";
import type { HomeSectionSlotProps, SlotComponentProps } from "@qianji/client-slots";
import { sameLocalPath } from "@qianji/protocol";
import { HomeModelSetup } from "./HomeModelSetup";
import { projectAttention, projectDraftSnapshot, projectTasks } from "./recentProjectTask";
import { HomeTaskLinks } from "./HomeTaskLinks";
import { EXAMPLE, needsSummaryFile, SUMMARY } from "./homeTaskPrompts";

export function HomeTaskGuide({ ctx, cwd = "", sessionFile }: SlotComponentProps<HomeSectionSlotProps, "root">) {
  const composer = useFrontendService("composerService", ctx);
  const workspace = useFrontendService("workspaceService", ctx);
  const navigation = useFrontendService("navigationService", ctx);
  const route = useNavigationState(ctx);
  const draft = useComposerState(undefined, ctx);
  const project = useWorkspaceState(ctx);
  const session = useSessionState(ctx);
  const tasks = useMemo(() => {
    if (sessionFile || project?.projects.some(item => item.hidden && sameLocalPath(item.path, cwd))) return [];
    return projectTasks(session?.sessions ?? [], cwd);
  }, [project?.projects, session?.sessions, cwd, sessionFile]);
  const latest = tasks[0];
  const subscribe = useCallback((listener: () => void) => composer?.subscribe(listener) ?? (() => {}), [composer]);
  const looking = Boolean(composer && latest && !draft?.draft && !draft?.attachments.length);
  const snapshot = useMemo(() => projectDraftSnapshot(looking ? tasks : [], key => Boolean(composer?.hasUnsentDraft(key, cwd))),
    [looking, tasks, composer, cwd]);
  const unsent = useSyncExternalStore(subscribe, snapshot, snapshot);
  const attention = useMemo(() => projectAttention(tasks, session?.approvalSessionFiles ?? [],
    session?.runningSessionFiles ?? [], route?.notifications ?? []),
    [tasks, session?.approvalSessionFiles, session?.runningSessionFiles, route?.notifications]);

  if (sessionFile || !session || session.connection !== "running" || session.isStreaming ||
      !route || route.shellMode !== "agent" || route.activeBotHandoff || route.settingsOpen) return null;

  const available = Boolean(composer && draft && !draft.sending && !draft.prefill);
  const loading = Boolean(draft?.pendingAttachmentReads);
  const empty = draft?.draft === "";
  const files = Boolean(draft?.attachments.length);
  const sample = draft?.draft === EXAMPLE && !files;
  const quiet = available && empty && !loading && !files;
  const needsFile = available && needsSummaryFile(draft?.draft ?? "", files);
  const showResume = quiet && latest && navigation;
  const showExamples = available && !latest && (empty || sample);
  const running = latest && session.runningSessionFiles.includes(latest.file);

  function fill(text: string, expected = "") {
    if (!composer || !draft) return;
    const current = composer.getSnapshot();
    if (current.sessionKey !== draft.sessionKey || current.draft !== expected || current.sending ||
        current.pendingAttachmentReads || current.prefill) return;
    composer.setDraft(text);
    composer.focusInput();
  }

  async function addFile() {
    if ((!quiet && !needsFile) || loading || !composer || !navigation) return;
    const origin = navigation.getSnapshot().activeRoute;
    const start = workspace?.getSnapshot().draftWorkspace;
    try {
      const picked = await composer.pickAttachments();
      if (picked.length === 0 || navigation.getSnapshot().activeRoute !== origin ||
          navigation.getSnapshot().settingsOpen || workspace?.getSnapshot().draftWorkspace !== start) return;
      const current = composer.getSnapshot();
      if (current.attachments.some(file => picked.some(item => item.path === file.path))) {
        if (needsFile) composer.focusInput();
        else fill(SUMMARY);
      }
    } catch {
      navigation.showToast("添加文件失败，请重新选择文件。", "error");
    }
  }

  return (
    <div className="qj-home-guide">
      <div className="qj-home-start">
        <HomeModelSetup ctx={ctx} />
        {needsFile && (
          <>
            <button type="button" className="qj-home-action" disabled={loading} onClick={() => void addFile()}>
              <FileText size={15} aria-hidden="true" />重新选择文件
            </button>
            {draft?.draft === SUMMARY && <button type="button" className="qj-home-action" disabled={loading} onClick={() => fill("", SUMMARY)}>
              <X size={15} aria-hidden="true" />清除总结要求
            </button>}
          </>
        )}
        {showExamples && (sample ? (
          <button type="button" className="qj-home-action" onClick={() => fill("", EXAMPLE)}>
            <X size={15} aria-hidden="true" />清除示例
          </button>
        ) : files ? (
          <button type="button" className="qj-home-action" onClick={() => fill(SUMMARY)} disabled={loading}>
            <FileText size={15} aria-hidden="true" />填入总结要求
          </button>
        ) : (
          <>
            <details className="qj-example">
              <summary>了解常用功能</summary>
              <div>
                <button type="button" className="qj-home-action" onClick={() => fill(EXAMPLE)}
                  title="把一段交接记录放进输入框，编辑后再发送" disabled={loading}>
                  <ListChecks size={16} aria-hidden="true" />填入待办示例
                </button>
                <span>输入 @ 引用项目文件，输入 / 查找指令。</span>
              </div>
            </details>
            <button type="button" className="qj-home-action qj-summarize" disabled={loading}
              aria-label="选文件做总结" title="选择附件并填入总结要求，确认后再发送" onClick={() => void addFile()}>
              {loading ? <LoaderCircle size={15} aria-hidden="true" /> : <FileText size={15} aria-hidden="true" />}
              {loading ? "正在添加文件…" : "总结文件"}
            </button>
          </>
        ))}
      </div>
      {showResume && (
        <HomeTaskLinks key={cwd} latest={latest} drafts={unsent} attention={attention} running={running}
          onOpen={item => navigation.navigate({ kind: "session", cwd: item.cwd, file: item.file })} />
      )}
    </div>
  );
}
