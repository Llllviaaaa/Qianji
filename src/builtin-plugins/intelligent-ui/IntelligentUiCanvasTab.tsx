/**
 * Built-in `intelligent-ui` workbench canvas pane (`IntelligentUiCanvasTab`, ADR 0023).
 *
 * Wired purely via `@qianji/client` Frontend Cordis Services — zero internal
 * store imports or host component traversals.
 */
import { useMemo, useState, type ReactElement } from "react";
import { Download } from "lucide-react";
import {
  sendChatPrompt,
  showToast,
  useAppearanceTheme,
  useFrontendService,
  useSessionState,
  type UiMessage,
} from "@qianji/client";
import type { SlotComponentProps, WorkbenchPaneSlotProps } from "@qianji/client-slots";
import {
  buildInitialWidgetState,
  deriveIntelligentUis,
  type IntelligentUiArtifact,
  type IntelligentUiStateMap,
} from "@qianji/protocol";
import { CanvasEmptyState, CanvasWidgetSwitcher, STARTER_FILLED_NOTICE } from "./canvasChrome";
import { buildSandboxedWidgetHtml, interpolateWidgetText, serializeWidgetArtifact } from "./widgetView";

const EMPTY_MESSAGES: readonly UiMessage[] = [];

function DeclarativeArtifactView({ artifact }: { readonly artifact: IntelligentUiArtifact }): ReactElement {
  const [state, setState] = useState<IntelligentUiStateMap>(() => buildInitialWidgetState(artifact.spec));
  const [prevKey, setPrevKey] = useState(`${artifact.id}:${artifact.version}`);

  const currentKey = `${artifact.id}:${artifact.version}`;
  if (prevKey !== currentKey) {
    setPrevKey(currentKey);
    setState(buildInitialWidgetState(artifact.spec));
  }

  const blocks = artifact.spec?.blocks ?? [];

  return (
    <div className="pi-iui-card" data-iui-widget={artifact.id} data-iui-version={artifact.version}>
      <header className="pi-iui-card-head">
        <strong>{artifact.title}</strong>
        {artifact.subtitle !== undefined && <span className="pid-wb-muted">{artifact.subtitle}</span>}
      </header>
      <div className="pi-iui-card-body">
        {blocks.map((block, idx) => {
          if (block.type === "callout") {
            return (
              <div key={`b-${idx}`} className="pi-iui-callout">
                {block.title !== undefined && <strong>{block.title}</strong>}
                <p>{interpolateWidgetText(block.body, state)}</p>
              </div>
            );
          }
          if (block.type === "stats") {
            return (
              <div key={`b-${idx}`} className="pi-iui-stats-grid">
                {block.items.map((item, sIdx) => {
                  const display =
                    item.value !== undefined
                      ? interpolateWidgetText(String(item.value), state)
                      : item.formula !== undefined && item.formula.trim() in state
                        ? String(state[item.formula.trim()])
                        : "—";
                  return (
                    <div key={`s-${sIdx}`} className="pi-iui-stat-card">
                      <span className="pi-iui-stat-label">{item.label}</span>
                      <strong className="pi-iui-stat-val">
                        {item.prefix ?? ""}
                        {display}
                        {item.suffix ?? ""}
                      </strong>
                    </div>
                  );
                })}
              </div>
            );
          }
          if (block.type === "controls") {
            return (
              <div key={`b-${idx}`} className="pi-iui-controls-grid">
                {block.items.map((ctrl) => {
                  const val = state[ctrl.key];
                  return (
                    <label key={ctrl.key} className="pi-iui-control-field">
                      <span>
                        {ctrl.label}
                        {ctrl.unit !== undefined ? ` (${ctrl.unit})` : ""}
                      </span>
                      {ctrl.kind === "toggle" ? (
                        <input
                          type="checkbox"
                          checked={Boolean(val)}
                          onChange={(event) => setState((prev) => ({ ...prev, [ctrl.key]: event.target.checked }))}
                        />
                      ) : ctrl.kind === "select" ? (
                        <select
                          value={String(val ?? "")}
                          onChange={(event) => setState((prev) => ({ ...prev, [ctrl.key]: event.target.value }))}
                        >
                          {(ctrl.options ?? []).map((opt) => (
                            <option key={String(opt.value)} value={String(opt.value)}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type={ctrl.kind === "slider" ? "range" : ctrl.kind === "number" ? "number" : "text"}
                          min={ctrl.min}
                          max={ctrl.max}
                          step={ctrl.step}
                          value={String(val ?? "")}
                          onChange={(event) =>
                            setState((prev) => ({
                              ...prev,
                              [ctrl.key]:
                                ctrl.kind === "slider" || ctrl.kind === "number"
                                  ? Number(event.target.value)
                                  : event.target.value,
                            }))
                          }
                        />
                      )}
                    </label>
                  );
                })}
              </div>
            );
          }
          if (block.type === "table") {
            return (
              <table key={`b-${idx}`} className="pi-iui-table">
                <thead>
                  <tr>
                    {block.columns.map((col) => (
                      <th key={col.key}>{col.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rIdx) => (
                    <tr key={`row-${rIdx}`}>
                      {block.columns.map((col) => (
                        <td key={col.key}>{String(row[col.key] ?? "")}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            );
          }
          if (block.type === "form") {
            return (
              <form
                key={`b-${idx}`}
                className="pi-iui-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const template = block.promptTemplate ?? `已提交 ${artifact.title}`;
                  void sendChatPrompt(interpolateWidgetText(template, state));
                }}
              >
                <button type="submit" className="pid-wb-btn small primary">
                  {block.submitLabel ?? "提交"}
                </button>
              </form>
            );
          }
          return null;
        })}
      </div>
    </div>
  );
}

/** Keyed `"intelligent-ui-canvas"` pane registered onto `workbench.panes`. */
export function IntelligentUiCanvasTab({
  ctx,
  renderFactory,
}: SlotComponentProps<WorkbenchPaneSlotProps, "session-maybe">): ReactElement {
  const hasHostCanvas =
    (ctx?.slots?.registry?.getFactoryCandidates("host.intelligentUi.canvas").length ?? 0) > 0;
  const session = useSessionState(ctx);
  const composerService = useFrontendService("composerService", ctx);
  const appearance = useAppearanceTheme();

  const messages = session?.messages ?? EMPTY_MESSAGES;
  const groups = useMemo(() => deriveIntelligentUis(messages).orderedGroups, [messages]);
  const [selectedWidgetId, setSelectedWidgetId] = useState<string | null>(null);
  const [selectedVersions, setSelectedVersions] = useState<Record<string, number>>({});

  const activeGroup = useMemo(() => {
    if (groups.length === 0) return null;
    if (selectedWidgetId !== null) {
      const matched = groups.find((grp) => grp.id === selectedWidgetId);
      if (matched !== undefined) return matched;
    }
    return groups[groups.length - 1] ?? null;
  }, [groups, selectedWidgetId]);

  if (hasHostCanvas) {
    return (
      <div data-feature-pane="intelligent-ui" style={{ display: "contents" }}>
        {renderFactory("host.intelligentUi.canvas", {})}
      </div>
    );
  }

  if (activeGroup === null) {
    return (
      <CanvasEmptyState
        featurePane="intelligent-ui"
        onUseStarter={(prompt) => {
          if (composerService !== undefined) {
            composerService.prefill(prompt);
          } else {
            void sendChatPrompt(prompt, { prefillOnly: true });
          }
          showToast(STARTER_FILLED_NOTICE, "info");
        }}
      />
    );
  }

  const activeVerNum = selectedVersions[activeGroup.id] ?? activeGroup.latest.version;
  const activeArtifact =
    activeGroup.versions.find((item) => item.version === activeVerNum) ?? activeGroup.latest;
  const isDark = appearance.resolvedScheme === "dark";

  const handleDownload = () => {
    const isHtml = activeArtifact.engine === "html";
    const content = isHtml
      ? buildSandboxedWidgetHtml(activeArtifact, isDark)
      : serializeWidgetArtifact(activeArtifact);
    const ext = isHtml ? "html" : "json";
    const mime = isHtml ? "text/html;charset=utf-8" : "application/json;charset=utf-8";
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${activeArtifact.id}-v${activeArtifact.version}.${ext}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast(`已导出 ${activeArtifact.id}-v${activeArtifact.version}.${ext}`, "info");
  };

  return (
    <div className="pi-iui-canvas-pane" data-feature-pane="intelligent-ui">
      <div className="pi-iui-canvas-topbar">
        <CanvasWidgetSwitcher groups={groups} activeId={activeGroup.id} onSelect={setSelectedWidgetId} />

        {activeGroup.versions.length > 1 && (
          <div className="pi-iui-version-switcher">
            {activeGroup.versions.map((ver) => (
              <button
                key={ver.version}
                type="button"
                className={`pid-wb-pill${ver.version === activeArtifact.version ? " active" : ""}`}
                onClick={() => setSelectedVersions((prev) => ({ ...prev, [activeGroup.id]: ver.version }))}
              >
                v{ver.version}
              </button>
            ))}
          </div>
        )}

        <button
          type="button"
          className="pi-iui-canvas-export-btn"
          onClick={handleDownload}
          title={activeArtifact.engine === "html" ? "导出独立 HTML 文件" : "导出组件 JSON 定义"}
        >
          <Download size={12} strokeWidth={1.8} />
          <span>导出</span>
        </button>
      </div>

      <div className={`pi-iui-canvas-scroll${activeArtifact.engine === "html" ? " is-html-stage" : ""}`}>
        {activeArtifact.engine === "html" ? (
          <iframe
            className="pi-iui-html-iframe"
            title={activeArtifact.title}
            sandbox="allow-scripts"
            srcDoc={buildSandboxedWidgetHtml(activeArtifact, isDark)}
          />
        ) : (
          <DeclarativeArtifactView artifact={activeArtifact} />
        )}
      </div>
    </div>
  );
}
