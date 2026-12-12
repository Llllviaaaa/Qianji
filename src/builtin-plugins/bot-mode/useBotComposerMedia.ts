import { featuresOf } from "./botFeatures";
import { useFeatureRpc } from "./botFeatureRpc";
/**
 * Rich-media paste, HTML5 drag-drop, Tauri webview drop, and upload-staging hook
 * extracted from `BotChatComposer` (`useBotComposerMedia.ts`).
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type RefObject,
} from "react";
import type { Context } from "@deepseek-ai/cordis";
import { agent, useBotRpcService, useFrontendService, type AttachmentPayload } from "@qianji/client";
import {
  convertDataUrlsToBotAttachments,
  convertFilesToBotAttachments,
  extractRichPastePayload,
} from "./botComposerAttachments";
import { botDataStore, botFeatureEpoch, useBotSnapshot, isDesktopShell, updateBotDraft, useBotUiState } from "./botUiAtoms";

export function useBotComposerMedia(options: {
  readonly ctx?: Context;
  readonly formRef: RefObject<HTMLFormElement | null>;
}) {
  const { ctx, formRef } = options;
  const enabled = featuresOf(useBotSnapshot()).files;
  const rpcService = useFeatureRpc(useBotRpcService(ctx));
  const navigationService = useFrontendService("navigationService", ctx);
  const { activeSessionId, composerAttachments: attachments, stagingCount, sending, sendFailed } = useBotUiState();
  const setStagingCount = useCallback((change: (current: number) => number) => {
    updateBotDraft(activeSessionId, (draft) => ({ stagingCount: change(draft.stagingCount) }));
  }, [activeSessionId]);
  const setAttachments = useCallback((change: (current: readonly AttachmentPayload[]) => AttachmentPayload[]) => {
    updateBotDraft(activeSessionId, (draft) => ({ composerAttachments: change(draft.composerAttachments) }));
  }, [activeSessionId]);
  const [dragOver, setDragOver] = useState(false);

  const notifyError = useCallback(
    (msg: string) => {
      navigationService?.showToast(msg, "warning");
    },
    [navigationService],
  );

  const ingestFiles = useCallback(
    async (files: readonly File[]) => {
      if (files.length === 0 || !featuresOf(botDataStore.get()).files) return;
      const epoch = botFeatureEpoch("files");
      setStagingCount((c) => c + 1);
      try {
        const loaded = await convertFilesToBotAttachments(files, {
          rpcService,
          onError: notifyError,
        });
        if (loaded.length > 0 && botFeatureEpoch("files") === epoch) setAttachments((prev) => [...prev, ...loaded]);
      } finally {
        if (botFeatureEpoch("files") === epoch) setStagingCount((c) => Math.max(0, c - 1));
      }
    },
    [notifyError, rpcService, setAttachments, setStagingCount],
  );

  const ingestDataUrls = useCallback(
    async (dataUrls: readonly string[]) => {
      if (dataUrls.length === 0 || !featuresOf(botDataStore.get()).files) return;
      const epoch = botFeatureEpoch("files");
      setStagingCount((c) => c + 1);
      try {
        const loaded = await convertDataUrlsToBotAttachments(dataUrls, {
          rpcService,
          onError: notifyError,
        });
        if (loaded.length > 0 && botFeatureEpoch("files") === epoch) setAttachments((prev) => [...prev, ...loaded]);
      } finally {
        if (botFeatureEpoch("files") === epoch) setStagingCount((c) => Math.max(0, c - 1));
      }
    },
    [notifyError, rpcService, setAttachments, setStagingCount],
  );

  const ingestLocalPaths = useCallback(
    async (paths: readonly string[]) => {
      if (paths.length === 0 || !featuresOf(botDataStore.get()).files) return;
      const epoch = botFeatureEpoch("files");
      setStagingCount((c) => c + 1);
      try {
        const loaded: AttachmentPayload[] = [];
        for (const p of paths) {
          if (epoch !== botFeatureEpoch("files")) return;
          try {
            loaded.push(await agent.readAttachment(p));
          } catch {
            notifyError(`无法读取拖入的文件：${p.split(/[\\/]/).pop() ?? p}`);
          }
        }
        if (loaded.length > 0 && botFeatureEpoch("files") === epoch) setAttachments((prev) => [...prev, ...loaded]);
      } finally {
        if (botFeatureEpoch("files") === epoch) setStagingCount((c) => Math.max(0, c - 1));
      }
    },
    [notifyError, setAttachments, setStagingCount],
  );

  const ingestLocalPathsRef = useRef(ingestLocalPaths);
  useEffect(() => {
    ingestLocalPathsRef.current = ingestLocalPaths;
  }, [ingestLocalPaths]);

  useEffect(() => {
    if (!enabled || !isDesktopShell()) return undefined;
    const isOverComposer = (position: { x: number; y: number }) => {
      const rect = formRef.current?.getBoundingClientRect();
      if (!rect) return false;
      const dpr = window.devicePixelRatio || 1;
      const x = position.x / dpr;
      const y = position.y / dpr;
      return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    };
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void import("@tauri-apps/api/webview")
      .then(({ getCurrentWebview }) =>
        getCurrentWebview().onDragDropEvent(({ payload }) => {
          if (payload.type === "leave") {
            setDragOver(false);
            return;
          }
          const over = isOverComposer(payload.position);
          if (payload.type === "drop") {
            setDragOver(false);
            if (over && payload.paths.length > 0) {
              void ingestLocalPathsRef.current(payload.paths);
            }
            return;
          }
          setDragOver(over);
        }),
      )
      .then((stop) => {
        if (cancelled) stop();
        else unlisten = stop;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [enabled, formRef]);

  const handleFilesSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    event.target.value = "";
    await ingestFiles(list);
  };

  const handlePaste = (event: ClipboardEvent<HTMLElement>) => {
    if (!enabled) return;
    const rich = extractRichPastePayload(event.clipboardData);
    if (rich.kind === "none") return;
    event.preventDefault();
    if (rich.kind === "files") {
      void ingestFiles(rich.files);
    } else {
      void ingestDataUrls(rich.dataUrls);
    }
  };

  const handleDragOver = (event: DragEvent<HTMLFormElement>) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = enabled ? "copy" : "none";
    if (!enabled) return;
    if (!dragOver) setDragOver(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLFormElement>) => {
    if (formRef.current && !formRef.current.contains(event.relatedTarget as Node | null)) {
      setDragOver(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLFormElement>) => {
    const files = event.dataTransfer?.files;
    if (!files || files.length === 0) return;
    event.preventDefault();
    setDragOver(false);
    void ingestFiles(Array.from(files));
  };

  const removeAttachment = (index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  return {
    enabled,
    attachments: enabled ? attachments : [],
    sending,
    sendFailed,
    stagingCount: enabled ? stagingCount : 0,
    dragOver: enabled && dragOver,
    handleFilesSelected,
    handlePaste,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    removeAttachment,
  };
}
