import { useMemo, useState } from "react";
import { Download } from "lucide-react";
import { CanvasEmptyState, CanvasWidgetSwitcher } from "../../builtin-plugins/intelligent-ui/canvasChrome";
import { saveWidgetExport } from "../../builtin-plugins/intelligent-ui/widgetSandbox";
import { deriveSessionIntelligentUis } from "../../lib/intelligentUi";
import { groupTranscriptMessages } from "../../lib/transcriptTurns";
import { showToast } from "../../notifications";
import { useAppStore } from "../../store";
import { useIntelligentUiStore } from "../../store/intelligentUiStore";
import { useComposerState, useFrontendService, useThemeState } from "../../sdk/frontendServices";
import { formatSendShortcutHint } from "../../builtin-plugins/core-composer/composerKeys";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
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

  if (!activeGroup) return <CanvasStarters />;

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

function CanvasStarters() {
  const composer = useFrontendService("composerService");
  const snapshot = useComposerState();
  const shortcut = formatSendShortcutHint(useThemeState()?.requireCtrlEnter === true);
  const [choice, setChoice] = useState<{ prompt: string; key: string } | null>(null);
  const [undo, setUndo] = useState<{ key: string; before: string; after: string }[]>([]);

  function fill(prompt: string, mode?: "combine" | "replace") {
    const current = composer?.getSnapshot();
    if (!composer || !current) {
      showToast("输入框尚未就绪，请稍后再试", "warning");
      return;
    }
    const { draft, sessionKey } = current;
    if (draft && !mode) {
      setChoice({ prompt, key: sessionKey });
      return;
    }
    setChoice(null);
    if (mode && choice?.key !== sessionKey) return;
    const after = mode === "combine" ? prompt + "\n\n" + draft : prompt;
    if (draft && after !== draft) {
      setUndo(history => [...history.slice(-9), { key: sessionKey, before: draft, after }]);
    }
    composer.setDraft(after, sessionKey);
    composer.focusInput(sessionKey);
    showToast(`已填入输入框，按 ${shortcut} 发送`, "info");
  }

  const last = undo.at(-1);
  return (
    <>
      <CanvasEmptyState onUseStarter={prompt => fill(prompt)}
        onUndo={last && last.key === snapshot?.sessionKey && last.after === snapshot?.draft ? () => {
          if (composer?.getSnapshot().sessionKey !== last.key || composer.getDraft() !== last.after) return;
          composer.setDraft(last.before, last.key);
          setUndo(history => history.slice(0, -1));
          composer.focusInput(last.key);
        } : undefined}
      />
      {choice && choice.key === snapshot?.sessionKey && (
        <Dialog open title="输入框里还有草稿" onOpenChange={() => setChoice(null)}
          description="可以把示例放在原文前面，或只使用示例。填入后不会自动发送。"
          footer={<>
            <Button onClick={() => setChoice(null)}>取消</Button>
            <Button onClick={() => fill(choice.prompt, "replace")}>替换草稿</Button>
            <Button variant="primary" onClick={() => fill(choice.prompt, "combine")}>保留原文并添加示例</Button>
          </>}>
          <p>{choice.prompt}</p>
        </Dialog>
      )}
    </>
  );
}
