import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  rewindController,
  showToast,
  type RewindMode,
  type RewindTargetSummary,
} from "@qianji/client";
import {
  Check,
  FileCode2,
  History,
  Image as ImageIcon,
  LoaderCircle,
  MessageSquareReply,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import {
  readInstantOverride,
  writeInstantOverride,
  type SmartRewindUiStore,
} from "./store.ts";

export function SmartRewindDialogOverlay({ store }: { store: SmartRewindUiStore }) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const dialog = snapshot.dialog;
  const [inspection, setInspection] = useState<RewindTargetSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [mode, setMode] = useState<RewindMode>(snapshot.config.defaultMode);
  const [showAllTurns, setShowAllTurns] = useState(false);
  const [instantPref, setInstantPref] = useState<boolean>(() => {
    const stored = readInstantOverride();
    return stored ?? snapshot.config.instantWhenClean;
  });

  useEffect(() => {
    const stored = readInstantOverride();
    if (stored === null) {
      setInstantPref(snapshot.config.instantWhenClean);
    }
  }, [snapshot.config.instantWhenClean]);

  useEffect(() => {
    if (!dialog?.open || !dialog.selectedMessageId) {
      setInspection(null);
      setShowAllTurns(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void rewindController
      .inspectMessage(dialog.selectedMessageId)
      .then((res) => {
        if (cancelled) return;
        setInspection(res);
        if (res) {
          if (res.hasCheckpoint && res.changed) {
            setMode(snapshot.config.defaultMode);
          } else {
            setMode("conversation");
          }
        }
      })
      .catch(() => {
        if (!cancelled) setInspection(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dialog?.open, dialog?.selectedMessageId, snapshot.config.defaultMode]);

  const currentDraft = useMemo(() => {
    if (!dialog?.open) return { text: "", attachments: [] };
    return rewindController.getComposerDraft();
  }, [dialog?.open]);

  const codeRestoreAvailable = Boolean(inspection?.hasCheckpoint && inspection?.changed);

  const confirmRewind = async (chosenMode: RewindMode = mode) => {
    if (!dialog || !inspection || executing || loading || inspection.message.id !== dialog.selectedMessageId) return;
    if (chosenMode !== "conversation" && !codeRestoreAvailable) return;
    setExecuting(true);
    try {
      const outcome = await rewindController.performRewind({
        message: inspection.message,
        entryId: inspection.entryId,
        mode: chosenMode,
        protectDraft: snapshot.config.protectDraft,
      });
      if (outcome) {
        store.setBanner(outcome);
        if (chosenMode === "code") {
          showToast(
            `已恢复第 ${outcome.turnNumber} 轮前的代码快照（保留全部对话）`,
            "info",
          );
        }
        store.closeDialog(true);
      }
    } finally {
      setExecuting(false);
    }
  };

  useEffect(() => {
    if (!dialog?.open) return;
    const enabledModes: RewindMode[] = codeRestoreAvailable
      ? ["both", "conversation", "code"]
      : ["conversation"];

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (!executing) store.closeDialog(false);
        return;
      }
      if (event.key === "1" && codeRestoreAvailable) {
        event.preventDefault();
        setMode("both");
        return;
      }
      if (event.key === "2") {
        event.preventDefault();
        setMode("conversation");
        return;
      }
      if (event.key === "3" && codeRestoreAvailable) {
        event.preventDefault();
        setMode("code");
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setMode((curr) => {
          const idx = Math.max(0, enabledModes.indexOf(curr));
          return enabledModes[(idx + step + enabledModes.length) % enabledModes.length] ?? "both";
        });
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
        if (activeTag === "BUTTON" && (document.activeElement as HTMLElement)?.classList.contains("sr-turn-pill")) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (!loading && inspection && !executing) {
          void confirmRewind(mode);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  });

  if (!dialog?.open) return null;

  const targetTurn = dialog.turns.find((item) => item.message.id === dialog.selectedMessageId);
  const targetMessage = inspection?.message ?? targetTurn?.message;
  const imageCount = targetMessage?.images?.length ?? 0;
  const hasUnsentDraft =
    snapshot.config.protectDraft &&
    mode !== "code" &&
    ((currentDraft.text.trim() !== "" && currentDraft.text.trim() !== (targetMessage?.content.trim() ?? "")) ||
      currentDraft.attachments.length > 0);

  const showTurnsBar = dialog.timelineMode || showAllTurns;

  return (
    <div
      className="sr-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !executing) {
          store.closeDialog(false);
        }
      }}
    >
      <div
        className="sr-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={dialog.timelineMode ? "会话检查点时光机" : "智能检查点回退"}
        data-smart-rewind-dialog=""
      >
        <div className="sr-head">
          <div className="sr-head-title">
            <span className="sr-head-badge" aria-hidden="true">
              {dialog.timelineMode ? <History size={18} strokeWidth={2} /> : <RotateCcw size={17} strokeWidth={2} />}
            </span>
            <div>
              <h2>{dialog.timelineMode ? "会话检查点时光机" : "智能检查点回退"}</h2>
              <p>回退后自动将原消息与附件放回输入框 · 支持数字键 1-3 与 Enter 快捷确认</p>
            </div>
          </div>

          <button
            type="button"
            className="sr-close-btn"
            aria-label="关闭检查点回退窗口"
            disabled={executing}
            onClick={() => store.closeDialog(false)}
          >
            <X size={15} />
          </button>
        </div>

        <div className="sr-body">
          {dialog.turns.length > 1 && (
            <div className="sr-turns-strip">
              <div className="sr-section-label">
                <span>
                  {showTurnsBar
                    ? `选择要回退到的轮次（共 ${dialog.turns.length} 轮）`
                    : `当前定位：第 ${targetTurn?.turnNumber ?? 1} / ${dialog.turns.length} 轮`}
                </span>
                {!dialog.timelineMode && (
                  <button
                    type="button"
                    style={{
                      border: 0,
                      background: "transparent",
                      color: "var(--accent, #006ee4)",
                      fontSize: 11.5,
                      fontWeight: 600,
                      cursor: "pointer",
                      padding: 0,
                    }}
                    onClick={() => setShowAllTurns((val) => !val)}
                  >
                    {showTurnsBar ? "收起时间线" : "切换其他轮次"}
                  </button>
                )}
              </div>

              {showTurnsBar && (
                <div className="sr-turn-pills" role="tablist" aria-label="对话轮次列表">
                  {dialog.turns.map((item) => {
                    const active = item.message.id === dialog.selectedMessageId;
                    const label = item.message.content.replace(/\s+/g, " ").trim() || "[图片消息]";
                    return (
                      <button
                        key={item.message.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className={`sr-turn-pill ${active ? "active" : ""}`}
                        onClick={() => store.selectTurn(item.message.id)}
                        title={label}
                      >
                        <strong>#{item.turnNumber}</strong>
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {targetMessage && (
            <div className="sr-target-card">
              <div className="sr-target-meta">
                <span>第 {inspection?.turnNumber ?? targetTurn?.turnNumber ?? 1} 轮用户消息</span>
                <div className="sr-target-tags">
                  {mode !== "code" && (
                    <span className="sr-tag accent">
                      <Sparkles size={11} />
                      自动回填输入框
                    </span>
                  )}
                  {imageCount > 0 && (
                    <span className="sr-tag">
                      <ImageIcon size={11} />
                      含 {imageCount} 张图片
                    </span>
                  )}
                  {(inspection?.subsequentMessageCount ?? targetTurn?.subsequentMessageCount ?? 0) > 0 &&
                    mode !== "code" && (
                      <span className="sr-tag">
                        撤回后续 {inspection?.subsequentMessageCount ?? targetTurn?.subsequentMessageCount} 条记录
                      </span>
                    )}
                </div>
              </div>
              <p className="sr-target-preview">{targetMessage.content || "（仅图片附件消息）"}</p>
            </div>
          )}

          <div className={`sr-diff-box ${inspection?.changed ? "changed" : ""}`}>
            {loading ? (
              <div className="sr-diff-row">
                <LoaderCircle className="spin" size={14} />
                <span>正在比对工作区 Git 检查点快照…</span>
              </div>
            ) : inspection?.changed ? (
              <>
                <div className="sr-diff-row">
                  <FileCode2 size={14} />
                  <span>
                    检测到 {inspection.files.length > 0 ? `${inspection.files.length} 个文件` : "Git 暂存区"} 自此轮消息后发生修改
                  </span>
                </div>
                {inspection.files.length > 0 && (
                  <div className="sr-diff-files">
                    {inspection.files.slice(0, 12).map((file) => (
                      <span key={file} className="sr-file-chip">
                        {file}
                      </span>
                    ))}
                    {inspection.files.length > 12 && (
                      <span className="sr-file-chip">+{inspection.files.length - 12} 个文件</span>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div className="sr-diff-row">
                <Check size={14} />
                <span>
                  {!inspection ? "无法读取检查点，请关闭后重试。"
                    : inspection.checkpointUnavailable ? "代码检查点插件未运行，仅能回退对话。请在扩展插件中启用 checkpoints。"
                    : inspection.hasCheckpoint ? "本轮之后工作区文件无变动，可回退对话并重新编辑。"
                    : "本轮没有可用的代码快照。仅回退对话会保留当前文件。"}
                </span>
              </div>
            )}
          </div>

          <div className="sr-mode-list" role="radiogroup" aria-label="回退方式">
            <button
              type="button"
              role="radio"
              aria-checked={mode === "both"}
              className={`sr-mode-option ${mode === "both" ? "selected" : ""}`}
              disabled={executing || !codeRestoreAvailable}
              onClick={() => setMode("both")}
              onDoubleClick={() => {
                if (!loading && inspection && !executing) void confirmRewind("both");
              }}
            >
              <div className="sr-mode-copy">
                <span className="sr-mode-title">回退对话与代码改动</span>
                <span className="sr-mode-desc">
                  {inspection?.changed
                    ? "还原工作区文件至本轮发送前快照，回退后续对话并将原消息放回输入框"
                    : "回退本轮及后续对话，并将原消息与图片附件放回输入框重新编辑"}
                </span>
              </div>
              <div className="sr-mode-right">
                {mode === "both" && <Check size={15} color="var(--accent, #006ee4)" />}
                <kbd className="sr-kbd">1</kbd>
              </div>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={mode === "conversation"}
              className={`sr-mode-option ${mode === "conversation" ? "selected" : ""}`}
              disabled={executing}
              onClick={() => setMode("conversation")}
              onDoubleClick={() => {
                if (!loading && inspection && !executing) void confirmRewind("conversation");
              }}
            >
              <div className="sr-mode-copy">
                <span className="sr-mode-title">仅回退对话（保留当前代码）</span>
                <span className="sr-mode-desc">
                  保留当前工作区全部文件修改不回滚，仅回退对话上下文并将原消息放回输入框
                </span>
              </div>
              <div className="sr-mode-right">
                {mode === "conversation" && <Check size={15} color="var(--accent, #006ee4)" />}
                <kbd className="sr-kbd">2</kbd>
              </div>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={mode === "code"}
              className={`sr-mode-option ${mode === "code" ? "selected" : ""}`}
              disabled={executing || !codeRestoreAvailable}
              title={!codeRestoreAvailable ? "当前轮次没有需要还原的文件改动" : undefined}
              onClick={() => setMode("code")}
              onDoubleClick={() => {
                if (!loading && inspection && !executing && codeRestoreAvailable) void confirmRewind("code");
              }}
            >
              <div className="sr-mode-copy">
                <span className="sr-mode-title">仅恢复代码快照（保留对话）</span>
                <span className="sr-mode-desc">
                  仅将工作区文件还原到本轮发送前状态，完整保留当前对话记录供对照参考
                </span>
              </div>
              <div className="sr-mode-right">
                {mode === "code" && <Check size={15} color="var(--accent, #006ee4)" />}
                <kbd className="sr-kbd">3</kbd>
              </div>
            </button>
          </div>

          {hasUnsentDraft && (
            <div className="sr-draft-guard-note">
              <MessageSquareReply size={14} />
              <span>检测到输入框内已有未发送草稿，回退后会自动暂存，可在输入框顶部一键切回。</span>
            </div>
          )}
        </div>

        <div className="sr-foot">
          <label
            className="sr-instant-toggle"
            title="开启后，若该轮消息没有触发代码文件修改，点击回退图标将直接回退并回填输入框"
          >
            <input
              type="checkbox"
              checked={instantPref}
              onChange={(event) => {
                const next = event.target.checked;
                setInstantPref(next);
                writeInstantOverride(next);
              }}
            />
            <span>无文件改动时直接回退</span>
          </label>

          <div className="sr-foot-actions">
            <button
              type="button"
              className="sr-btn-ghost"
              disabled={executing}
              onClick={() => store.closeDialog(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="sr-btn-primary"
              disabled={loading || executing || !inspection}
              onClick={() => void confirmRewind(mode)}
            >
              {executing ? <LoaderCircle className="spin" size={14} /> : <RotateCcw size={14} strokeWidth={2.1} />}
              <span>{mode === "code" ? "仅恢复代码快照" : "回退并放回输入框"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
