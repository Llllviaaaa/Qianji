/**
 * Built-in inspector sections registered onto `workbench.inspector.sections`
 * (`env`, `context`, `outputs`, `extensions`, `diagnostics`, ADR 0023).
 *
 * Wired purely through `@qianji/client` Frontend Cordis Services and dynamic
 * `workbench.panes` discovery — zero hardcoded feature plugin gates.
 */
import { useMemo, type ReactElement } from "react";
import {
  FileCode2,
  FileText,
  Folder,
  Globe,
  Layers,
  MessageSquare,
  Monitor,
  Puzzle
} from "lucide-react";
import {
  useClientContributions,
  useFrontendService,
  useSessionState,
  useWorkbenchState,
  useWorkspaceState,
} from "@qianji/client";
import type { SlotComponentProps, WorkbenchSlotBaseProps } from "@qianji/client-slots";
import {
  deriveOutputs,
  EMPTY_MESSAGES,
  splitWorkspaceDisplay,
} from "./inspectorHelpers";
import {
  isPaneRegistered,
  listRegisteredExtensionPaneIds,
  resolvePaneTitle,
  useSlotRegistryVersion,
} from "./tilingHelpers";

function renderOutputGlyph(filePath: string): ReactElement {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "html" || ext === "htm" || ext === "svg") {
    return <Globe size={13} className="pid-wb-output-icon" />;
  }
  if (["ts", "tsx", "js", "jsx", "py", "rs", "css", "json", "vue"].includes(ext)) {
    return <FileCode2 size={13} className="pid-wb-output-icon" />;
  }
  return <FileText size={13} className="pid-wb-output-icon" />;
}

/** 1. Environment section (`env`). */
export function InspectorEnvSection({
  cwd: propCwd,
  ctx,
}: SlotComponentProps<WorkbenchSlotBaseProps, "session-maybe">): ReactElement {
  const workspace = useWorkspaceState(ctx);
  const workspaceService = useFrontendService("workspaceService", ctx);
  const cwd = propCwd ?? workspace?.cwd ?? "";
  const git = workspace?.git ?? null;
  const ws = splitWorkspaceDisplay(cwd);

  return (
    <section className="pid-wb-inspector-section" data-inspector-section="env">
      <header className="pid-wb-inspector-head">
        <span>运行环境</span>
      </header>
      <div className="pid-wb-env-rows">
        <div className="pid-wb-env-row">
          <Monitor size={13} className="pid-wb-env-icon" />
          <span>本机环境</span>
          {git?.branch !== undefined && git.branch !== "" && (
            <span className="pid-wb-env-branch">{git.branch}</span>
          )}
        </div>
        <button
          type="button"
          className="pid-wb-env-row is-folder"
          disabled={cwd === ""}
          title={cwd || "未选择工作区"}
          onClick={() => {
            if (cwd !== "") void workspaceService?.openInFileManager(cwd);
          }}
        >
          <Folder size={13} className="pid-wb-env-icon" />
          <span className="pid-wb-env-name">{ws.name}</span>
          {ws.parent !== "" && <span className="pid-wb-env-parent">{ws.parent}</span>}
        </button>
      </div>
    </section>
  );
}

/** 2. Context & task progress section (`context`). */
export function InspectorContextSection({
  cwd: propCwd,
  sessionFile: propSessionFile,
  renderFactory,
  ctx,
}: SlotComponentProps<WorkbenchSlotBaseProps, "session-maybe">): ReactElement {
  const session = useSessionState(ctx);
  const workspace = useWorkspaceState(ctx);
  const cwd = propCwd ?? workspace?.cwd ?? "";
  const sessionFile = propSessionFile !== undefined ? propSessionFile : (session?.sessionFile ?? null);

  return renderFactory("host.workbench.inspector.context", { cwd, sessionFile }) as ReactElement;
}

/** 3. Outputs section (`outputs`). */
export function InspectorOutputsSection({
  cwd: propCwd,
  ctx,
}: SlotComponentProps<WorkbenchSlotBaseProps, "session-maybe">): ReactElement {
  const session = useSessionState(ctx);
  const workspace = useWorkspaceState(ctx);
  const workbenchService = useFrontendService("workbenchService", ctx);
  const registry = ctx?.get("slots")?.registry;
  useSlotRegistryVersion(registry);

  const cwd = propCwd ?? workspace?.cwd ?? "";
  const messages = session?.messages ?? EMPTY_MESSAGES;
  const outputs = useMemo(() => deriveOutputs(messages, 20), [messages]);
  const uncommittedCount = workspace?.git?.files.length ?? 0;
  const reviewAvailable = isPaneRegistered(registry, "review");

  return (
    <section className="pid-wb-inspector-section" data-inspector-section="outputs">
      <header className="pid-wb-inspector-head">
        <span>产出文件</span>
        {reviewAvailable && uncommittedCount > 0 && (
          <button type="button" className="pid-wb-inspector-action" onClick={() => workbenchService?.openReview()}>
            审查 ({uncommittedCount})
          </button>
        )}
      </header>
      {outputs.length > 0 ? (
        <ul className="pid-wb-output-list">
          {outputs.map((output) => (
            <li key={output.id} className="pid-wb-output-row">
              <button
                type="button"
                className="pid-wb-output-btn"
                title={output.path}
                onClick={() => {
                  if (cwd !== "") void workbenchService?.openFile(output.path, { cwd });
                }}
              >
                {renderOutputGlyph(output.path)}
                <span className="pid-wb-output-name">{output.fileName}</span>
                {output.dirHint !== "" && <span className="pid-wb-output-dir">{output.dirHint}</span>}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="pid-wb-inspector-empty">本轮尚未写入或修改工作区文件。</p>
      )}
    </section>
  );
}

/** 4. Extensions section (`extensions`) — dynamically lists registered extension panes + legacy tabs. */
export function InspectorExtensionsSection({
  ctx,
}: SlotComponentProps<WorkbenchSlotBaseProps, "session-maybe">): ReactElement | null {
  const workbench = useWorkbenchState(ctx);
  const workbenchService = useFrontendService("workbenchService", ctx);
  const contributions = useClientContributions();
  const registry = ctx?.get("slots")?.registry;
  useSlotRegistryVersion(registry);

  const openPanes = workbench?.openPanes ?? [];
  const registeredExtIds = listRegisteredExtensionPaneIds(registry);
  const registeredSet = new Set(registeredExtIds);
  const legacyOnlyTabs = contributions.rightWorkbenchTabs.filter((tab) => !registeredSet.has(tab.id));

  if (registeredExtIds.length === 0 && legacyOnlyTabs.length === 0) return null;

  return (
    <section className="pid-wb-inspector-section" data-inspector-section="extensions">
      <header className="pid-wb-inspector-head">
        <span>扩展视图</span>
      </header>
      <div className="pid-wb-ext-tabs" role="tablist" aria-label="扩展面板">
        {registeredExtIds.map((paneId) => {
          const isOpen = openPanes.includes(paneId);
          const label = resolvePaneTitle(paneId, registry, contributions.rightWorkbenchTabs);
          const icon =
            registry?.getKeyedCandidates("workbench.panes", paneId)[0]?.meta?.icon ??
            (paneId === "side-chat" ? <MessageSquare size={12} /> : paneId === "intelligent-ui-canvas" ? <Layers size={12} /> : <Puzzle size={12} />);
          return (
            <button
              key={paneId}
              type="button"
              role="tab"
              data-wb-tab={paneId}
              aria-selected={isOpen}
              className={`pid-wb-ext-tab-btn${isOpen ? " active" : ""}`}
              onClick={() => workbenchService?.activateExtensionPane(paneId)}
            >
              {icon}
              <span>{label}</span>
            </button>
          );
        })}
        {legacyOnlyTabs.map((tab) => {
          const isOpen = openPanes.includes(tab.id);
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              data-wb-tab={tab.id}
              aria-selected={isOpen}
              className={`pid-wb-ext-tab-btn${isOpen ? " active" : ""}`}
              onClick={() => workbenchService?.activateExtensionPane(tab.id)}
            >
              {tab.icon ?? <Puzzle size={12} />}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** 5. Diagnostics footer section (`diagnostics`). */
export function InspectorDiagnosticsSection({
  cwd: propCwd,
  sessionFile: propSessionFile,
  renderFactory,
  ctx,
}: SlotComponentProps<WorkbenchSlotBaseProps, "session-maybe">): ReactElement {
  const workspace = useWorkspaceState(ctx);
  const session = useSessionState(ctx);
  const cwd = propCwd ?? workspace?.cwd ?? "";
  const sessionFile = propSessionFile !== undefined ? propSessionFile : (session?.sessionFile ?? null);

  return renderFactory("host.workbench.inspector.diagnostics", { cwd, sessionFile }) as ReactElement;
}
