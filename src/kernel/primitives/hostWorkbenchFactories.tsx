/**
 * Host-owned production workbench & feature-plugin UI factories
 * (`src/kernel/primitives/hostWorkbenchFactories.tsx`, ADR 0023).
 *
 * Bridges Qianji's full-featured production workbench views (`TerminalPanel`,
 * `WorkbenchContextCard` + plan/subagent/diagnostics, `ReviewDiffTab`,
 * `BrowserPreviewTab`, and `DiagramBlock`) into built-in plugins via
 * `renderFactory(...)` while keeping every slot 100% overridable.
 */
import { createElement, lazy, Suspense, useCallback, useState, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Circle, Clock } from "lucide-react";
import { sameLocalPath, type PlanGetResult } from "@qianji/protocol";
import type {
  ClientSlotsService,
  SlotComponentProps,
  SlotFactorySpec,
  SlotRegistry,
} from "@qianji/client-slots";
import type { DiagramKind } from "../../builtin-plugins/diagram-viewer/diagramEngine";
import { DiagramBlock as HostDiagramBlock } from "../../components/DiagramBlock";
import { BrowserPreviewTab as HostBrowserPreviewTab } from "../../components/workbench/BrowserPreviewTab";
import { ReviewDiffTab as HostReviewDiffTab } from "../../components/workbench/ReviewDiffTab";
import { WorkbenchContextCard } from "../../components/workbench/WorkbenchContextCard";
import { RestoreChangesDialog } from "../../components/RestoreChangesDialog";
import type { CodeReviewScope } from "../../lib/codeReview";
import { requestCodeReview } from "./hostCodeReview";
import { deriveSubagentActivities, deriveTaskPlan } from "../../lib/envSources";
import {
  HARNESS_SESSION_PREFIX,
  harnessRuntimes,
  isHarnessSessionFile,
  isRpcMethodNotFound,
} from "../../lib/harnessRuntime";
import { useAppStore } from "../../store";
import { HOST_FACTORIES_PLUGIN_ID } from "./hostFactoriesId";

export interface HostTerminalFactoryProps {
  readonly cwd: string;
  readonly visible?: boolean;
  readonly compactHeader?: boolean;
}

export interface HostInspectorSectionFactoryProps {
  readonly cwd?: string;
  readonly sessionFile?: string | null;
}

export interface HostReviewFactoryProps {
  readonly cwd?: string;
}

export interface HostWebPreviewFactoryProps {
  readonly cwd?: string;
  readonly paneControls?: ReactNode;
  readonly onHeaderPointerDown?: (event: ReactPointerEvent<HTMLElement>) => void;
}

export interface HostDiagramBlockFactoryProps {
  readonly kind: DiagramKind;
  readonly source: string;
}

declare module "@qianji/client-slots" {
  interface SlotFactoryMap {
    "host.workbench.terminal": SlotFactorySpec<HostTerminalFactoryProps, "root">;
    "host.workbench.inspector.context": SlotFactorySpec<HostInspectorSectionFactoryProps, "root">;
    "host.workbench.inspector.diagnostics": SlotFactorySpec<HostInspectorSectionFactoryProps, "root">;
    "host.workbench.review": SlotFactorySpec<HostReviewFactoryProps, "root">;
    "host.workbench.webPreview": SlotFactorySpec<HostWebPreviewFactoryProps, "root">;
    "host.diagram.block": SlotFactorySpec<HostDiagramBlockFactoryProps, "root">;
  }
}

const HostTerminalPanel = lazy(() =>
  import("../../components/workbench/TerminalPanel").then(({ TerminalPanel }) => ({ default: TerminalPanel })),
);

function HostTerminalFactory({
  cwd,
  visible = true,
  compactHeader = false,
}: SlotComponentProps<HostTerminalFactoryProps, "root">): ReactElement {
  // Hidden tabs stay mounted after activation to preserve the PTY and scrollback.
  const [opened, setOpened] = useState(visible);
  if (visible && !opened) setOpened(true);
  if (!visible && !opened) return <></>;
  return (
    <Suspense fallback={<span role="status" className="pid-wb-muted">正在加载终端…</span>}>
      <HostTerminalPanel cwd={cwd} visible={visible} compactHeader={compactHeader} />
    </Suspense>
  );
}

function HostInspectorContextFactory({
  cwd: ownerCwd,
  sessionFile: ownerSessionFile,
}: SlotComponentProps<HostInspectorSectionFactoryProps, "root">): ReactElement {
  const storeCwd = useAppStore((s) => s.cwd);
  const storeSessionFile = useAppStore((s) => s.sessionFile);
  const messages = useAppStore((s) => s.messages);
  const cwd = (ownerCwd && ownerCwd.trim() !== "" ? ownerCwd : storeCwd).trim();
  const sessionFile = ownerSessionFile !== undefined ? ownerSessionFile : storeSessionFile;

  const hostSessionId =
    sessionFile !== null && isHarnessSessionFile(sessionFile)
      ? sessionFile.slice(HARNESS_SESSION_PREFIX.length)
      : undefined;

  const planQuery = useQuery({
    queryKey: ["workbench-plan", hostSessionId, messages.length],
    queryFn: async (): Promise<PlanGetResult> => {
      try {
        return await harnessRuntimes.call("plan.get", { sessionId: hostSessionId as string });
      } catch (error) {
        if (isRpcMethodNotFound(error)) return { plan: { explanation: "", items: [] } };
        throw error;
      }
    },
    enabled: Boolean(hostSessionId),
    staleTime: 4_000,
  });

  const derivedPlan = deriveTaskPlan(messages);
  const rpcPlan = planQuery.data?.plan;
  const planSteps =
    rpcPlan !== undefined && rpcPlan.items.length > 0
      ? rpcPlan.items
      : (derivedPlan?.steps ?? []);
  const completedSteps = planSteps.filter((step) => step.status === "completed").length;
  const subagents = deriveSubagentActivities(messages);

  return (
    <WorkbenchContextCard cwd={cwd} sessionFile={sessionFile} mode="context">
      {(planSteps.length > 0 || subagents.length > 0) && (
        <section className="pid-wb-inspector-section" data-inspector-section="plan">
          <header className="pid-wb-inspector-head">
            <span>任务进度</span>
            {planSteps.length > 0 && (
              <span className="pid-wb-muted">
                {completedSteps}/{planSteps.length}
              </span>
            )}
          </header>
          {planSteps.length > 0 && (
            <ul className="pid-wb-plan-list">
              {planSteps.map((step) => (
                <li key={step.id} className={`pid-wb-plan-item status-${step.status}`}>
                  {step.status === "completed" ? (
                    <CheckCircle2 size={13} className="pid-wb-plan-icon done" />
                  ) : step.status === "in_progress" ? (
                    <Clock size={13} className="pid-wb-plan-icon active" />
                  ) : (
                    <Circle size={13} className="pid-wb-plan-icon" />
                  )}
                  <span>{step.text}</span>
                </li>
              ))}
            </ul>
          )}
          {subagents.length > 0 && (
            <ul className="pid-wb-inspector-list">
              {subagents.map((item) => (
                <li key={item.id} className="pid-wb-connector-row">
                  <span
                    className={`pid-wb-status-dot ${
                      item.status === "completed"
                        ? "online"
                        : item.status === "failed"
                          ? "offline"
                          : "running"
                    }`}
                  />
                  <span className="pid-wb-connector-name">{item.label}</span>
                  <span className="pid-wb-muted">{item.role}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </WorkbenchContextCard>
  );
}

function HostInspectorDiagnosticsFactory({
  cwd: ownerCwd,
  sessionFile: ownerSessionFile,
}: SlotComponentProps<HostInspectorSectionFactoryProps, "root">): ReactElement {
  const storeCwd = useAppStore((s) => s.cwd);
  const storeSessionFile = useAppStore((s) => s.sessionFile);
  const cwd = (ownerCwd && ownerCwd.trim() !== "" ? ownerCwd : storeCwd).trim();
  const sessionFile = ownerSessionFile !== undefined ? ownerSessionFile : storeSessionFile;
  return createElement(WorkbenchContextCard, { cwd, sessionFile, mode: "diagnostics" });
}

function HostReviewFactory({
  cwd: ownerCwd,
  ctx,
}: SlotComponentProps<HostReviewFactoryProps, "root">): ReactElement {
  const storeCwd = useAppStore((s) => s.cwd);
  const git = useAppStore((s) => s.git);
  const gitReadError = useAppStore((s) => s.gitReadError);
  const reviewSession = useAppStore((s) => s.sessionId ?? s.runtimeId);
  const workspaceCwd = (ownerCwd && ownerCwd.trim() !== "" ? ownerCwd : storeCwd).trim();
  const mismatched = Boolean(storeCwd && workspaceCwd && !sameLocalPath(storeCwd, workspaceCwd));

  const onRefreshGit = useCallback(async () => {
    const ws = ctx?.get("workspaceService");
    if (ws !== undefined) {
      await ws.refreshGit(workspaceCwd || undefined);
    } else {
      await useAppStore.getState().refreshGit();
    }
  }, [ctx, workspaceCwd]);

  const [restoreTarget, setRestoreTarget] = useState<{ cwd: string; paths: string[]; session: boolean } | null>(null);
  if (restoreTarget && restoreTarget.cwd !== workspaceCwd) setRestoreTarget(null);
  const onRestoreFiles = useCallback(async (paths?: string[], session = false) => {
    if (paths?.length) setRestoreTarget({ cwd: workspaceCwd, paths, session });
  }, [workspaceCwd]);

  const onRequestReview = useCallback(
    (target: CodeReviewScope = { mode: "uncommitted" }) => {
      void requestCodeReview(workspaceCwd, target, () => ctx?.get("navigationService")?.setDraftMode(false));
    },
    [ctx, workspaceCwd],
  );

  return (
    <>
      <HostReviewDiffTab key={JSON.stringify([workspaceCwd, reviewSession])} cwd={workspaceCwd}
        git={mismatched ? null : git} gitError={mismatched ? "审查目录与当前会话不一致，请切换到该项目后重试。" : gitReadError}
        onRefreshGit={onRefreshGit}
        onRestoreFiles={onRestoreFiles} onRequestReview={onRequestReview} />
      {restoreTarget && <RestoreChangesDialog {...restoreTarget}
        close={() => setRestoreTarget(null)} refresh={onRefreshGit} />}
    </>
  );
}

function HostWebPreviewFactory({
  cwd = "",
  paneControls,
  onHeaderPointerDown,
}: SlotComponentProps<HostWebPreviewFactoryProps, "root">): ReactElement {
  return createElement(HostBrowserPreviewTab, {
    cwd,
    ...(paneControls === undefined ? {} : { paneControls }),
    ...(onHeaderPointerDown === undefined ? {} : { onHeaderPointerDown }),
  });
}

function HostDiagramBlockFactory({
  kind,
  source,
}: SlotComponentProps<HostDiagramBlockFactoryProps, "root">): ReactElement {
  return createElement(HostDiagramBlock, { kind, source });
}

export function registerHostWorkbenchFactories(
  target: Pick<SlotRegistry, "registerFactory"> | Pick<ClientSlotsService, "registerFactory">,
): Array<() => void> {
  return [
    target.registerFactory("host.workbench.terminal", {
      id: `${HOST_FACTORIES_PLUGIN_ID}:workbench-terminal`,
      pluginId: HOST_FACTORIES_PLUGIN_ID,
      tier: "builtin",
      priority: 0,
      scope: "root",
      component: HostTerminalFactory,
    }),
    target.registerFactory("host.workbench.inspector.context", {
      id: `${HOST_FACTORIES_PLUGIN_ID}:workbench-inspector-context`,
      pluginId: HOST_FACTORIES_PLUGIN_ID,
      tier: "builtin",
      priority: 0,
      scope: "root",
      component: HostInspectorContextFactory,
    }),
    target.registerFactory("host.workbench.inspector.diagnostics", {
      id: `${HOST_FACTORIES_PLUGIN_ID}:workbench-inspector-diagnostics`,
      pluginId: HOST_FACTORIES_PLUGIN_ID,
      tier: "builtin",
      priority: 0,
      scope: "root",
      component: HostInspectorDiagnosticsFactory,
    }),
    target.registerFactory("host.workbench.review", {
      id: `${HOST_FACTORIES_PLUGIN_ID}:workbench-review`,
      pluginId: HOST_FACTORIES_PLUGIN_ID,
      tier: "builtin",
      priority: 0,
      scope: "root",
      component: HostReviewFactory,
    }),
    target.registerFactory("host.workbench.webPreview", {
      id: `${HOST_FACTORIES_PLUGIN_ID}:workbench-web-preview`,
      pluginId: HOST_FACTORIES_PLUGIN_ID,
      tier: "builtin",
      priority: 0,
      scope: "root",
      component: HostWebPreviewFactory,
    }),
    target.registerFactory("host.diagram.block", {
      id: `${HOST_FACTORIES_PLUGIN_ID}:diagram-block`,
      pluginId: HOST_FACTORIES_PLUGIN_ID,
      tier: "builtin",
      priority: 0,
      scope: "root",
      component: HostDiagramBlockFactory,
    }),
  ];
}
