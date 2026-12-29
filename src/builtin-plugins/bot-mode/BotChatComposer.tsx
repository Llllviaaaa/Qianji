/**
 * Meta Muse + ChatGPT + Grok Floating Pill Composer (`BotChatComposer.tsx`).
 *
 * Supports rich-media clipboard paste (screenshots, images, audio/video, PDFs,
 * Office/code documents, and inline HTML data-URI images), drag-and-drop
 * (HTML5 + Tauri webview drop), `+` file/connector popover, and inline `@App` chips.
 */
import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import type { Context } from "@deepseek-ai/cordis";
import { ArrowUp, Check, LayoutGrid, RotateCw, Paperclip, Plus, Sparkles, Square, X } from "lucide-react";
import type { AttachmentPayload } from "@qianji/client";
import { BotComposerAttachmentStrip } from "./botComposerAttachments";
import { BotDraftHandoff } from "./BotDraftHandoff";
import { ConnectorBrandIcon } from "./BotConnectorLogos";
import {
  BotActiveDirectiveChip,
  BotSlashPopover,
  extractCommittedDraftDirective,
  filterBotSlashCommands,
  type BotSlashCommandItem,
} from "./BotSlashPopover";
import type { BotActiveFilePreviewTarget } from "./botUiAtoms";
import { openBotFilePreview } from "./botUiModals";
import { useBotComposerMedia } from "./useBotComposerMedia";
import { useDismissMenu } from "./useDismissMenu";

export interface ComposerAppItem {
  readonly id: string;
  readonly name: string;
  readonly connected: boolean;
}

export interface BotChatComposerProps {
  readonly ctx?: Context;
  readonly draft: string;
  readonly restoredText?: boolean;
  readonly quotedText: string | null;
  readonly isStreaming: boolean;
  readonly placeholder?: string;
  readonly commands?: readonly BotSlashCommandItem[];
  readonly availableApps?: readonly ComposerAppItem[];
  readonly selectedApps?: readonly string[];
  readonly onToggleApp?: (appId: string) => void;
  readonly onOpenConnectors?: () => void;
  readonly onPreviewFile?: (target: BotActiveFilePreviewTarget) => void;
  readonly onDraftChange: (next: string) => void;
  readonly onClearQuote: () => void;
  readonly onSubmit: (attachments: AttachmentPayload[]) => Promise<void>;
  readonly onAbort: () => void;
  /** Beside the `+` button: what the chat may do. */
  readonly leftControls?: ReactNode;
  /** Before the send button: which model answers. */
  readonly rightControls?: ReactNode;
}

export function BotChatComposer({
  ctx,
  draft,
  quotedText,
  restoredText,
  isStreaming,
  placeholder = "输入消息、粘贴图片/文件，或输入 / 调用技能",
  commands = [],
  availableApps = [],
  selectedApps = [],
  onToggleApp,
  onOpenConnectors,
  onPreviewFile,
  onDraftChange,
  onClearQuote,
  onSubmit,
  onAbort,
  leftControls,
  rightControls,
}: BotChatComposerProps): ReactElement {
  const formRef = useRef<HTMLFormElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const plusAnchorRef = useRef<HTMLDivElement | null>(null);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);
  const [dismissedSlashDraft, setDismissedSlashDraft] = useState<string | null>(null);
  const slashListboxId = useId();

  const media = useBotComposerMedia({ ctx, formRef });

  const slashQuery =
    draft.startsWith("/") && !draft.includes(" ") && !draft.includes("\n")
      ? draft.slice(1)
      : null;
  const slashMatches = useMemo(
    () => filterBotSlashCommands(commands, slashQuery),
    [commands, slashQuery],
  );
  const slashOpen =
    slashQuery !== null && slashMatches.length > 0 && dismissedSlashDraft !== draft;
  const clampedSlashIdx = slashMatches.length > 0 ? Math.min(slashIndex, slashMatches.length - 1) : 0;
  const activeDirective = useMemo(
    () => (slashOpen ? null : extractCommittedDraftDirective(draft, commands)),
    [commands, draft, slashOpen],
  );

  const selectSlashCommand = (cmd: BotSlashCommandItem) => {
    const next = `/${cmd.name} `;
    setDismissedSlashDraft(null);
    setSlashIndex(0);
    onDraftChange(next);
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(next.length, next.length);
      });
    }
  };

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(24, Math.min(el.scrollHeight, 140))}px`;
  }, [draft]);

  useDismissMenu(plusMenuOpen, plusAnchorRef, () => setPlusMenuOpen(false));

  const submitCurrent = async (event?: FormEvent) => {
    event?.preventDefault();
    if (media.stagingCount > 0 || media.sending) return;
    if (draft.trim() === "" && media.attachments.length === 0) return;
    const queued = [...media.attachments];
    setPlusMenuOpen(false);
    await onSubmit(queued);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (slashOpen) {
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissedSlashDraft(draft);
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setSlashIndex((idx) => (Math.min(idx, slashMatches.length - 1) + step + slashMatches.length) % slashMatches.length);
        return;
      }
      if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
        const picked = slashMatches[clampedSlashIdx];
        if (picked !== undefined) {
          event.preventDefault();
          selectSlashCommand(picked);
          return;
        }
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submitCurrent();
    }
  };

  const hasDraft = draft.trim() !== "" || media.attachments.length > 0;
  const connectedItems = availableApps.filter((a) => a.connected);
  const menuApps = (connectedItems.length > 0 ? connectedItems : availableApps).slice(0, 6);
  const previewHandler = onPreviewFile ?? ((target: BotActiveFilePreviewTarget) => openBotFilePreview(target));

  return (
    <div className="qj-bot-composer-wrap">
      <form
        ref={formRef}
        className={`qj-muse-pill-composer${media.dragOver ? " is-drag-over" : ""}`}
        data-drag-over={media.dragOver ? "true" : undefined}
        onSubmit={(e) => void submitCurrent(e)}
        onDragOver={media.handleDragOver}
        onDragLeave={media.handleDragLeave}
        onDrop={media.handleDrop}
      >
        {slashOpen && (
          <BotSlashPopover
            matches={slashMatches}
            activeIndex={clampedSlashIdx}
            query={slashQuery ?? ""}
            listboxId={slashListboxId}
            onHoverIndex={setSlashIndex}
            onSelect={selectSlashCommand}
          />
        )}

        {!slashOpen && <BotDraftHandoff key={draft} text={draft} />}
        {restoredText && (
          <small role="status">只恢复了草稿文字。发送前请重新添加需要的附件、引用和连接器。</small>
        )}
        {quotedText !== null && (
          <div className="qj-sanctuary-quote-bar">
            <span className="qj-sanctuary-quote-text">回复：{quotedText}</span>
            <button
              type="button"
              className="qj-sanctuary-micro-btn"
              aria-label="取消引用"
              onClick={onClearQuote}
            >
              <X size={12} />
            </button>
          </div>
        )}

        {(activeDirective !== null || media.attachments.length > 0 || media.stagingCount > 0 || selectedApps.length > 0) && (
          <div className="qj-sanctuary-attachment-row">
            {activeDirective !== null && (
              <BotActiveDirectiveChip
                directive={activeDirective}
                onClear={() => {
                  onDraftChange(activeDirective.remainingDraft);
                  textareaRef.current?.focus();
                }}
              />
            )}
            {selectedApps.map((appId) => {
              const info = availableApps.find((a) => a.id === appId);
              return (
                <span key={appId} className="qj-composer-app-chip" data-testid={`composer-app-chip-${appId}`}>
                  <ConnectorBrandIcon id={appId} size={15} />
                  <span>@{info?.name ?? appId}</span>
                  <button
                    type="button"
                    aria-label={`取消关联 ${info?.name ?? appId}`}
                    onClick={() => onToggleApp?.(appId)}
                  >
                    ×
                  </button>
                </span>
              );
            })}
            <BotComposerAttachmentStrip
              attachments={media.attachments}
              stagingCount={media.stagingCount}
              onRemove={media.removeAttachment}
              onPreview={previewHandler}
            />
          </div>
        )}

        <div className="qj-muse-composer-row">
          {media.enabled && (<input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => void media.handleFilesSelected(e)}
          />)}

          <div ref={plusAnchorRef} className="qj-composer-plus-anchor">
            <button
              type="button"
              data-testid="composer-plus-btn"
              className="qj-muse-composer-icon-btn"
              title={media.enabled ? "添加文件与连接器" : "添加连接器"}
              aria-label={media.enabled ? "添加文件与连接器" : "添加连接器"}
              aria-expanded={plusMenuOpen}
              onClick={() => setPlusMenuOpen((v) => !v)}
            >
              <Plus size={19} strokeWidth={1.85} />
            </button>

            {plusMenuOpen && (
              <div className="qj-composer-plus-popover" role="menu" aria-label="添加内容与连接器">
                {media.enabled && (<button
                  type="button"
                  role="menuitem"
                  className="qj-composer-plus-item"
                  onClick={() => {
                    setPlusMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                >
                  <Paperclip size={15} />
                  <span>添加图片、影音与本地文件</span>
                </button>)}

                {commands.length > 0 && (
                  <button
                    type="button"
                    role="menuitem"
                    className="qj-composer-plus-item"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      setDismissedSlashDraft(null);
                      setSlashIndex(0);
                      onDraftChange("/");
                      window.requestAnimationFrame(() => textareaRef.current?.focus());
                    }}
                  >
                    <Sparkles size={15} />
                    <span className="qj-composer-plus-name">调用技能与快捷指令</span>
                    <span className="qj-conn-mini-tag">/</span>
                  </button>
                )}

                {menuApps.length > 0 && (
                  <>
                    <div className="qj-bot-menu-sep" />
                    <div className="qj-composer-plus-section">
                      {connectedItems.length > 0 ? "使用已连接应用" : "快捷接入应用"}
                    </div>
                    {menuApps.map((app) => {
                      const active = selectedApps.includes(app.id);
                      return (
                        <button
                          key={app.id}
                          type="button"
                          role="menuitem"
                          className={`qj-composer-plus-item${active ? " active" : ""}`}
                          onClick={() => {
                            if (app.connected) {
                              onToggleApp?.(app.id);
                            } else {
                              onOpenConnectors?.();
                            }
                            setPlusMenuOpen(false);
                          }}
                        >
                          <ConnectorBrandIcon id={app.id} size={20} />
                          <span className="qj-composer-plus-name">{app.name}</span>
                          {app.connected ? (
                            active ? <Check size={14} color="var(--qj-brand-primary)" /> : <span className="qj-conn-mini-tag">可用</span>
                          ) : (
                            <span className="qj-conn-mini-tag">连接</span>
                          )}
                        </button>
                      );
                    })}
                  </>
                )}

                {onOpenConnectors && (
                  <>
                    <div className="qj-bot-menu-sep" />
                    <button
                      type="button"
                      role="menuitem"
                      className="qj-composer-plus-item"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        onOpenConnectors();
                      }}
                    >
                      <LayoutGrid size={15} />
                      <span>浏览并添加更多连接器…</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {leftControls}

          <textarea
            ref={textareaRef}
            id="muse-msg-input"
            rows={1}
            role="combobox"
            aria-expanded={slashOpen}
            aria-controls={slashOpen ? slashListboxId : undefined}
            aria-activedescendant={slashOpen ? `${slashListboxId}-${clampedSlashIdx}` : undefined}
            aria-label="消息输入框"
            className="qj-sanctuary-composer-input"
            placeholder={media.enabled ? placeholder : "输入消息，或输入 / 调用技能"}
            value={draft}
            onChange={(e) => {
              setDismissedSlashDraft(null);
              setSlashIndex(0);
              onDraftChange(e.target.value);
            }}
            onPaste={media.handlePaste}
            onKeyDown={handleKeyDown}
          />

          {rightControls !== undefined && <div className="qj-bot-composer-right">{rightControls}</div>}

          {isStreaming ? (
            <button
              type="button"
              title="停止生成"
              aria-label="停止生成"
              className="qj-muse-send-circle stop"
              onClick={onAbort}
            >
              <Square size={11} fill="currentColor" />
            </button>
          ) : hasDraft ? (
            <button
              type="submit"
              disabled={media.stagingCount > 0 || media.sending}
              title={media.sending ? "发送中" : media.sendFailed ? "重试发送" : "发送"}
              aria-label={media.sending ? "发送中" : media.sendFailed ? "重试发送" : "发送消息"}
              className="qj-muse-send-circle active"
            >
              {media.sendFailed ? <RotateCw size={16} /> : <ArrowUp size={16} strokeWidth={2.2} />}
            </button>
          ) : null}
        </div>
      </form>
    </div>
  );
}
