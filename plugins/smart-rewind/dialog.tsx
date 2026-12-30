import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  openSettingsPage,
  rewindController,
  showToast,
  useNavigationState,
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
  Settings2,
  X,
} from "lucide-react";
import { hasOtherDraft, type SmartRewindUiStore } from "./store.ts";

const modes = [
  { value: "both", label: "回退对话与代码改动", detail: "将文件恢复到发送前，原消息放回输入框。" },
  { value: "conversation", label: "仅回退对话（保留当前代码）", detail: "保留现在的文件，重新编辑这条消息。" },
  { value: "code", label: "仅恢复代码快照（保留对话）", detail: "将文件恢复到发送前，保留所有消息和当前草稿。" },
] as const;

export function SmartRewindDialogOverlay({ store }: { store: SmartRewindUiStore }) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const dialog = snapshot.dialog;
  const [inspection, setInspection] = useState<RewindTargetSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [mode, setMode] = useState<RewindMode>(snapshot.config.defaultMode);
  const [showAllTurns, setShowAllTurns] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const settingsOpen = useNavigationState()?.settingsOpen;
  useEffect(() => {
    if (settingsOpen && dialog?.open && !executing) store.closeDialog(false);
  }, [settingsOpen, dialog?.open, executing, store]);

  useLayoutEffect(() => {
    if (!dialog?.open) return;
    const opener = document.activeElement;
    const sheet = dialogRef.current;
    sheet?.focus({ preventScroll: true });
    return () => {
      if (opener instanceof HTMLElement && (document.activeElement === document.body || sheet?.contains(document.activeElement))) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [dialog?.open]);

  useEffect(() => {
    if (!dialog?.open || !dialog.selectedMessageId) {
      setInspection(null);
      setShowAllTurns(false);
      return;
    }
    let cancelled = false;
    setInspection(null);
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

  const ready = !!inspection && inspection.message.id === dialog?.selectedMessageId && !loading;
  const codeRestoreAvailable = ready && inspection.hasCheckpoint && inspection.changed;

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
    const enabledModes: RewindMode[] = modes.map(item => item.value);

    const onKeyDown = (event: KeyboardEvent) => {
      const sheet = dialogRef.current;
      if (!sheet || event.isComposing || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const active = document.activeElement;
      if (event.key === "Tab") {
        const buttons = Array.from(sheet.querySelectorAll<HTMLButtonElement>("button:enabled:not([tabindex='-1'])"));
        const first = buttons[0] ?? sheet;
        const last = buttons[buttons.length - 1] ?? sheet;
        if (!sheet.contains(active) || active === sheet || active === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (!executing) store.closeDialog(false);
        return;
      }
      if (executing || event.shiftKey || !ready || !sheet.contains(active)) return;
      // Native buttons (especially Cancel) must handle Enter themselves.
      if (event.key === "Enter" && active === sheet) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) void confirmRewind(mode);
        return;
      }
      if (!codeRestoreAvailable) return;
      const radio = active?.getAttribute("role") === "radio";
      const step = ["ArrowDown", "ArrowRight"].includes(event.key) ? 1
        : ["ArrowUp", "ArrowLeft"].includes(event.key) ? -1 : 0;
      const next = step && (radio || active === sheet)
        ? enabledModes[(enabledModes.indexOf(mode) + step + enabledModes.length) % enabledModes.length]
        : /^[123]$/.test(event.key) ? enabledModes[Number(event.key) - 1] : undefined;
      if (next) {
        event.preventDefault();
        setMode(next);
        const target = sheet.querySelector<HTMLElement>(`[data-mode="${next}"]`);
        if (radio) target?.focus();
        else target?.scrollIntoView({ block: "nearest" });
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  });

  if (!dialog?.open) return null;

  const targetTurn = dialog.turns.find((item) => item.message.id === dialog.selectedMessageId);
  const targetMessage = ready ? inspection.message : targetTurn?.message;
  const imageCount = targetMessage?.images?.length ?? 0;
  const hasUnsentDraft = mode !== "code" && hasOtherDraft(currentDraft, targetMessage?.content ?? "");

  const showTurnsBar = dialog.timelineMode || showAllTurns;
  const showOptions = (id: string) => {
    store.closeDialog(false);
    openSettingsPage("plugin:feature:active:" + id);
  };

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
        ref={dialogRef}
        className="sr-dialog"
        tabIndex={-1}
        data-escape-layer=""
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
              <p>{codeRestoreAvailable ? "选择要恢复的内容，可按数字键 1 到 3 切换。" : "回退后可重新编辑这条消息。"}</p>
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
                    : `第 ${targetTurn?.turnNumber ?? 1} 轮，共 ${dialog.turns.length} 轮`}
                </span>
                {!dialog.timelineMode && (
                  <button
                    type="button"
                    className="sr-settings"
                    aria-expanded={showTurnsBar}
                    disabled={executing}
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
                        disabled={executing}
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
                <span>你发送的消息</span>
                <div className="sr-target-tags">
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
                <span>正在检查文件改动…</span>
              </div>
            ) : inspection?.changed ? (
              <>
                <div className="sr-diff-row">
                  <FileCode2 size={14} />
                  <span>
                    发送后，{inspection.files.length > 0 ? `${inspection.files.length} 个文件有改动` : "Git 暂存区有改动"}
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
                <FileCode2 size={14} />
                <span>
                  {!ready ? "无法读取快照，请关闭后重试。"
                    : inspection.checkpointUnavailable ? "代码快照不可用，本次只能回退对话。"
                    : inspection.hasCheckpoint ? "这轮消息之后没有文件改动。"
                    : "这轮消息没有保存代码快照。"}
                </span>
                {inspection?.checkpointUnavailable && (
                  <button type="button" disabled={executing} className="sr-settings" onClick={() => showOptions("checkpoints")}>
                    查看代码快照
                  </button>
                )}
              </div>
            )}
          </div>

          {ready && (codeRestoreAvailable ? (
            <div className="sr-mode-list" role="radiogroup" aria-label="回退方式">
              {modes.map(({ value, label, detail }, index) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={mode === value}
                  data-mode={value}
                  tabIndex={mode === value ? 0 : -1}
                  className={`sr-mode-option ${mode === value ? "selected" : ""}`}
                  disabled={executing}
                  onClick={() => setMode(value)}
                >
                  <span className="sr-mode-copy">
                    <span className="sr-mode-title">{label}</span>
                    <span className="sr-mode-desc">{detail}</span>
                  </span>
                  <span className="sr-mode-right">
                    {mode === value && <Check size={15} />}
                    <kbd className="sr-kbd">{index + 1}</kbd>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="sr-mode-copy">
              <strong className="sr-mode-title">仅回退对话（保留当前代码）</strong>
              <span className="sr-mode-desc">本条和之后的消息将从对话中移除，原消息和附件会放回输入框。</span>
            </div>
          ))}

          {hasUnsentDraft && (
            <div className="sr-draft-guard-note">
              <MessageSquareReply size={14} />
              <span>{snapshot.config.protectDraft
                ? "检测到输入框内已有未发送草稿，回退后可点击「恢复原草稿」切回。"
                : "未开启草稿保护，回退会覆盖输入框里的草稿和附件。"}</span>
            </div>
          )}
        </div>

        <div className="sr-foot">
          <button type="button" className="sr-settings" disabled={executing} onClick={() => showOptions("smart-rewind")}>
            <Settings2 size={14} aria-hidden="true" />
            回退选项
          </button>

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
              disabled={!ready || executing}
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
