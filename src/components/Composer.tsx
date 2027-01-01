/** The editable input for the built-in composer.input slot. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type { SlotComponentProps } from "@qianji/client-slots";
import { focusDraft, ReviewDraftSummary } from "./composer/ReviewDraftSummary";
import { ComposerDirectiveBar } from "./composer/ComposerDirectiveBar";
import { ComposerSuggestionMenus } from "./composer/ComposerSuggestionMenus";
import { useComposerSuggestionsAndDrop } from "./composer/useComposerSuggestionsAndDrop";
import { useTextareaAutoGrow } from "./composer/useTextareaAutoGrow";
import { insertNewlineAtSelection, resolveChatEnterAction, restoreCaret } from "../builtin-plugins/core-composer/composerKeys";
import { useMentionPending } from "../builtin-plugins/core-composer/mentionPending";
import { findMentionCandidates } from "../lib/workspaceSearch";
import { useAppStore } from "../store";
import type { SlashCommand } from "../types";
import { useComposerState, useFrontendService, useSessionHandle, useSessionState, useThemeState } from "@qianji/client";

export interface ComposerProps {
  readonly cwd?: string;
  readonly sessionFile?: string | null;
  readonly sessionKey: string;
  readonly sessionId?: string | null;
  readonly placeholder?: string;
  readonly disabled?: boolean;
  readonly isolated?: boolean;
  readonly quickChat?: boolean;
  readonly onSubmit?: () => void;
}

export function Composer({
  cwd = "",
  sessionKey,
  sessionId,
  placeholder = "输入消息…",
  disabled = false,
  isolated = false,
  quickChat = false,
  onSubmit,
  ctx,
}: SlotComponentProps<ComposerProps, "root">): ReactElement {
  const composerService = useFrontendService("composerService", ctx);
  const composerSnap = useComposerState(sessionKey, ctx);
  const sessionState = useSessionState(ctx);
  const themeState = useThemeState(ctx);
  const requireCtrlEnter = themeState?.requireCtrlEnter === true;
  const { snapshot: handleSnap } = useSessionHandle(sessionId ?? null, undefined, ctx);

  const serviceDraft = composerSnap?.draft ?? "";
  const [text, setText] = useState(serviceDraft);
  const [caret, setCaret] = useState(serviceDraft.length);
  const [syncedServiceDraft, setSyncedServiceDraft] = useState(serviceDraft);
  const [externalFocusNonce, setExternalFocusNonce] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const suggestionMenuRef = useRef<HTMLDivElement>(null);
  const textRef = useRef(text);

  if (syncedServiceDraft !== serviceDraft) {
    setSyncedServiceDraft(serviceDraft);
    setText(serviceDraft);
    setCaret(serviceDraft.length);
    if (serviceDraft !== "") {
      setExternalFocusNonce((n) => n + 1);
    }
  }

  useEffect(() => {
    textRef.current = text;
  }, [text]);

  // Focus & move caret to end after an external prefill updates the draft.
  useEffect(() => {
    if (externalFocusNonce === 0) return;
    if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") return;
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el === null) return;
      focusDraft(el, textRef.current.length);
    });
  }, [externalFocusNonce]);

  // Resolve enclosing `[data-composer-card]` so Tauri drag-drop hit-testing covers the full card.
  useEffect(() => {
    const card = rootRef.current?.closest<HTMLDivElement>("[data-composer-card]") ?? rootRef.current;
    cardRef.current = card;
  }, []);

  const updateDraft = useCallback(
    (nextValue: string) => {
      textRef.current = nextValue;
      setText(nextValue);
      setSyncedServiceDraft(nextValue);
      composerService?.setDraft(nextValue, sessionKey);
    },
    [composerService, sessionKey],
  );

  // Focus & move caret to end when `composerService.focusInput(sessionKey)` fires (e.g. after `/rewind`).
  useEffect(() => {
    if (disabled || isolated || composerService === undefined) return undefined;
    return composerService.onFocusInput((targetKey) => {
      if (targetKey !== sessionKey || disabled || textareaRef.current === null) return false;
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (el === null) return;
          focusDraft(el, textRef.current.length);
        });
      } else {
        focusDraft(textareaRef.current, textRef.current.length);
      }
      return true;
    });
  }, [composerService, disabled, isolated, sessionKey]);

  useTextareaAutoGrow(textareaRef, text);

  const commands = useMemo<SlashCommand[]>(() => {
    if (isolated) return [...(handleSnap?.commands ?? [])];
    const raw = composerSnap?.commands ?? sessionState?.commands ?? useAppStore.getState().commands;
    return [...raw];
  }, [composerSnap?.commands, sessionState?.commands, isolated, handleSnap?.commands]);

  const onAttachFiles = useCallback(
    (paths: string[]) => {
      void composerService?.attachFiles(paths, sessionKey);
    },
    [composerService, sessionKey],
  );

  const onAttachImages = useCallback(
    (files: File[]) => {
      void composerService?.attachImages(files, sessionKey);
    },
    [composerService, sessionKey],
  );

  const effectiveCwd = cwd.trim();
  const onSearchFiles = useMemo(
    () =>
      effectiveCwd !== "" && !quickChat
        ? (query: string, signal: AbortSignal) => findMentionCandidates(effectiveCwd, query, signal)
        : undefined,
    [effectiveCwd, quickChat],
  );

  const suggest = useComposerSuggestionsAndDrop({
    text,
    setText: updateDraft,
    caret,
    setCaret,
    disabled,
    commands,
    cardRef,
    textareaRef,
    suggestionMenuRef,
    onAttachFiles,
    onAttachImages,
    onSearchFiles,
  });
  useMentionPending(suggest.mentionLoading);

  // Reflect `dragOver` onto `[data-composer-card]` and attach browser HTML5 drop listeners on the card.
  useEffect(() => {
    const card = cardRef.current ?? rootRef.current?.closest<HTMLDivElement>("[data-composer-card]") ?? null;
    if (card === null) return;
    if (suggest.dragOver) {
      card.setAttribute("data-drag-over", "true");
    } else {
      card.removeAttribute("data-drag-over");
    }
    return () => {
      card.removeAttribute("data-drag-over");
    };
  }, [suggest.dragOver]);

  const setDragOver = suggest.setDragOver;
  useEffect(() => {
    if (!suggest.browserDrop) return undefined;
    const card = cardRef.current ?? rootRef.current?.closest<HTMLDivElement>("[data-composer-card]") ?? null;
    if (card === null) return undefined;

    const onDragOver = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      setDragOver(true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (!card.contains(event.relatedTarget as Node | null)) {
        setDragOver(false);
      }
    };
    const onDrop = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      setDragOver(false);
      onAttachImages(Array.from(event.dataTransfer.files));
    };

    card.addEventListener("dragover", onDragOver);
    card.addEventListener("dragleave", onDragLeave);
    card.addEventListener("drop", onDrop);
    return () => {
      card.removeEventListener("dragover", onDragOver);
      card.removeEventListener("dragleave", onDragLeave);
      card.removeEventListener("drop", onDrop);
    };
  }, [onAttachImages, setDragOver, suggest.browserDrop]);

  const isStreaming = handleSnap?.isStreaming ?? (!isolated && sessionState?.isStreaming === true);
  const menuOpen = suggest.commandMenuOpen || suggest.mentionMenuOpen;
  const activeDescendant =
    menuOpen && suggest.suggestionCount > 0
      ? `${suggest.suggestionsId}-${Math.min(suggest.suggestionIndex, suggest.suggestionCount - 1)}`
      : undefined;

  return (
    <div
      ref={rootRef}
      className="composer-input-slot"
      data-slot="composer.input"
      data-session-key={sessionKey}
    >
      <ComposerSuggestionMenus
        commandMenuOpen={suggest.commandMenuOpen}
        commandQuery={suggest.commandQuery}
        commandMatches={suggest.commandMatches}
        activeCommand={suggest.activeCommand}
        chooseCommand={suggest.chooseCommand}
        mentionMenuOpen={suggest.mentionMenuOpen}
        mentionQuery={suggest.mentionQuery}
        mentionEntries={suggest.mentionEntries}
        mentionLoading={suggest.mentionLoading}
        activeEntry={suggest.activeEntry}
        chooseEntry={suggest.chooseEntry}
        suggestionsId={suggest.suggestionsId}
        suggestionMenuRef={suggestionMenuRef}
        setSuggestionIndex={suggest.setSuggestionIndex}
      />

      <ComposerDirectiveBar
        text={text}
        commands={commands}
        suppress={suggest.commandMenuOpen}
        onClear={(remaining) => {
          updateDraft(remaining);
          setCaret(remaining.length);
          window.requestAnimationFrame(() => textareaRef.current?.focus());
        }}
      />

      <div className="dsh-claude-input-box" data-input-scroll="" onClick={() => textareaRef.current?.focus()}>
        {!isolated && !quickChat && <ReviewDraftSummary cwd={cwd} text={text} edit={() => textareaRef.current?.focus()} />}
        <textarea
          ref={textareaRef}
          value={text}
          rows={1}
          disabled={disabled}
          className="composer-input"
          data-testid="composer-textarea"
          data-phase={isStreaming ? "streaming" : "idle"}
          data-session-key={sessionKey}
          placeholder={placeholder}
          role="combobox"
          aria-label="对话输入框"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? suggest.suggestionsId : undefined}
          aria-activedescendant={activeDescendant}
          aria-autocomplete="list"
          onChange={(event) => {
            updateDraft(event.target.value);
            setCaret(event.target.selectionStart);
          }}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
          onPaste={suggest.handlePaste}
          onBlur={() => { if (menuOpen) suggest.setSuggestionsDismissedFor(text); }}
          onKeyDown={(event) => {
            if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            if (menuOpen && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                suggest.setSuggestionsDismissedFor(text);
                return;
              }
              if (suggest.suggestionCount > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                suggest.setSuggestionIndex(
                  (idx) => (Math.min(idx, suggest.suggestionCount - 1) + step + suggest.suggestionCount) % suggest.suggestionCount,
                );
                return;
              }
            }

            const action = resolveChatEnterAction(
              {
                key: event.key,
                ctrlKey: event.ctrlKey,
                metaKey: event.metaKey,
                shiftKey: event.shiftKey,
                altKey: event.altKey,
                repeat: event.repeat,
              },
              { requireCtrlEnter, hasActiveSuggestion: suggest.suggestionCount > 0, suggestionLoading: suggest.mentionLoading },
            );

            if (action === "prevent") {
              event.preventDefault();
              return;
            }
            if (action === "accept-suggestion") {
              event.preventDefault();
              if (suggest.activeCommand !== undefined) {
                suggest.chooseCommand(suggest.activeCommand);
              } else if (suggest.activeEntry !== undefined) {
                suggest.chooseEntry(suggest.activeEntry, event.key === "Tab");
              }
              return;
            }
            if (action === "submit") {
              event.preventDefault();
              onSubmit?.();
              textareaRef.current?.focus();
              return;
            }
            if (action === "insert-newline") {
              event.preventDefault();
              const next = insertNewlineAtSelection(
                text,
                event.currentTarget.selectionStart,
                event.currentTarget.selectionEnd,
              );
              updateDraft(next.value);
              setCaret(next.caret);
              restoreCaret(textareaRef, next.caret);
            }
          }}
        />
      </div>
    </div>
  );
}
