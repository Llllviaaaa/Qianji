import { useMemo } from "react";
import { Download } from "lucide-react";
import { CanvasEmptyState, CanvasWidgetSwitcher, STARTER_FILLED_NOTICE } from "../../builtin-plugins/intelligent-ui/canvasChrome";
import { saveWidgetExport } from "../../builtin-plugins/intelligent-ui/widgetSandbox";
import { deriveSessionIntelligentUis } from "../../lib/intelligentUi";
import { groupTranscriptMessages } from "../../lib/transcriptTurns";
import { showToast } from "../../notifications";
import { useAppStore } from "../../store";
import { useIntelligentUiStore } from "../../store/intelligentUiStore";
import { IntelligentUiCard } from "../IntelligentUiCard";

export function IntelligentUiCanvasTab() {
  const messages = useAppStore((state) => state.messages);
  const selectedWidgetId = useIntelligentUiStore((state) => state.selectedWidgetId);
  const selectedVersionById = useIntelligentUiStore((state) => state.selectedVersionById);
  const setSelectedWidgetId = useIntelligentUiStore((state) => state.setSelectedWidgetId);

  const summary = useMemo(() => {
    const grouped = groupTranscriptMessages(messages);
    return deriveSessionIntelligentUis(grouped);
  }, [messages]);

  const activeGroup = useMemo(() => {
    if (summary.orderedGroups.length === 0) return null;
    if (selectedWidgetId) {
      const matched = summary.groupsById.get(selectedWidgetId);
      if (matched) return matched;
    }
    return summary.orderedGroups.at(-1) ?? null;
  }, [selectedWidgetId, summary]);

  if (!activeGroup) {
    return (
      <CanvasEmptyState
        onUseStarter={(prompt) => {
          useAppStore.setState({ composerPrefill: prompt });
          showToast(STARTER_FILLED_NOTICE, "info");
        }}
      />
    );
  }

  const activeVerNum = selectedVersionById[activeGroup.id] ?? activeGroup.latest.version;
  const activeArtifact =
    activeGroup.versions.find((item) => item.version === activeVerNum) ?? activeGroup.latest;

  const handleDownload = () => {
    const isDark = typeof document !== "undefined" && document.documentElement.dataset.theme === "dark";
    showToast(`已导出 ${saveWidgetExport(activeArtifact, isDark)}`, "info");
  };

  return (
    <div className="pi-iui-canvas-pane">
      <div className="pi-iui-canvas-topbar">
        <CanvasWidgetSwitcher groups={summary.orderedGroups} activeId={activeGroup.id} onSelect={setSelectedWidgetId} />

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
        <IntelligentUiCard group={activeGroup} mode="canvas" />
      </div>
    </div>
  );
}
