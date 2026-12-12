// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./novnc.d.ts" />
/**
 * Real `@novnc/novnc` RFB canvas surface (`BotVncCanvas`).
 *
 * The remote canvas accepts input only during handoff, with focus on user click.
 */
import { useEffect, useRef, useState, type ReactElement } from "react";
import { Loader2, Maximize2, RefreshCw } from "lucide-react";
import type RFB from "@novnc/novnc";
import { desktopConnectionKey, openDesktopRfb, setDesktopInput } from "./vncConnection";

type VncConnectionState = "connecting" | "connected" | "disconnected";
const RETRY_DELAYS_MS = [800, 1_500, 2_800, 4_500, 7_000] as const;

function canMountDomRfb(): boolean {
  if (typeof window === "undefined" || typeof WebSocket === "undefined") return false;
  if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) return false;
  return true;
}

export function BotVncCanvas(props: {
  readonly wsUrl: string;
  readonly nodeRevision: string;
  readonly viewOnly: boolean;
  readonly posterSrc: string | null;
  readonly onRequestExpand?: () => void;
  readonly onRefreshUrl?: () => Promise<string | null | undefined> | void;
  readonly onRfbReady?: (rfb: RFB | null) => void;
  readonly onConnectionChange?: (state: VncConnectionState) => void;
}): ReactElement {
  const {
    wsUrl,
    nodeRevision,
    viewOnly,
    posterSrc,
    onRequestExpand,
    onRefreshUrl,
    onRfbReady,
    onConnectionChange,
  } = props;

  const screenRef = useRef<HTMLDivElement | null>(null);
  const latestUrlRef = useRef(wsUrl);
  const rfbRef = useRef<RFB | null>(null);
  const liveOnceRef = useRef(false);
  const autoRetryRef = useRef(0);
  const viewOnlyInitRef = useRef(viewOnly);
  const onRefreshUrlRef = useRef(onRefreshUrl);
  const onRfbReadyRef = useRef(onRfbReady);
  const onConnChangeRef = useRef(onConnectionChange);
  const [attempt, setAttempt] = useState(0);
  const connKey = `${desktopConnectionKey(wsUrl, nodeRevision)}:${attempt}`;
  const [connRecord, setConnRecord] = useState<{
    readonly key: string;
    readonly state: "connected" | "disconnected" | "reconnecting";
  } | null>(null);

  const isReconnecting = connRecord !== null && connRecord.key === connKey && connRecord.state === "reconnecting";
  const connection: VncConnectionState =
    connRecord !== null && connRecord.key === connKey && connRecord.state !== "reconnecting"
      ? connRecord.state
      : "connecting";

  useEffect(() => {
    latestUrlRef.current = wsUrl;
    onRefreshUrlRef.current = onRefreshUrl;
    onRfbReadyRef.current = onRfbReady;
    onConnChangeRef.current = onConnectionChange;
  }, [onConnectionChange, onRefreshUrl, onRfbReady, wsUrl]);

  useEffect(() => {
    onConnChangeRef.current?.(connection);
  }, [connection]);

  useEffect(() => {
    viewOnlyInitRef.current = viewOnly;
    if (rfbRef.current !== null) {
      setDesktopInput(rfbRef.current, viewOnly);
    }
  }, [viewOnly]);

  useEffect(() => {
    const container = screenRef.current;
    if (container === null || !canMountDomRfb()) return undefined;

    const controller = new AbortController();
    let activeClient: RFB | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const markDisconnected = () => {
      if (controller.signal.aborted) return;
      const retryIdx = autoRetryRef.current;
      const retryDelay = RETRY_DELAYS_MS[retryIdx];
      if (retryDelay !== undefined) {
        autoRetryRef.current = retryIdx + 1;
        setConnRecord({ key: connKey, state: "reconnecting" });
        retryTimer = setTimeout(() => {
          void Promise.resolve(onRefreshUrlRef.current?.())
            .catch(() => undefined)
            .finally(() => {
              if (!controller.signal.aborted) {
                setAttempt((prev) => prev + 1);
              }
            });
        }, retryDelay);
        return;
      }
      setConnRecord({ key: connKey, state: "disconnected" });
    };

    void openDesktopRfb(container, latestUrlRef.current, {
      viewOnly: viewOnlyInitRef.current,
      signal: controller.signal,
      events: {
        connected: () => {
          autoRetryRef.current = 0;
          liveOnceRef.current = true;
          setConnRecord({ key: connKey, state: "connected" });
        },
        disconnected: markDisconnected,
      },
    }).then(
      (connected) => {
        if (controller.signal.aborted) {
          connected.disconnect();
          return;
        }
        setDesktopInput(connected, viewOnlyInitRef.current);
        activeClient = connected;
        rfbRef.current = connected;
        onRfbReadyRef.current?.(connected);
      },
      () => {
        markDisconnected();
      },
    );

    return () => {
      controller.abort();
      if (retryTimer !== undefined) clearTimeout(retryTimer);
      activeClient?.disconnect();
      if (rfbRef.current === activeClient) {
        rfbRef.current = null;
        onRfbReadyRef.current?.(null);
      }
    };
  }, [connKey]);

  return (
    <div
      data-live-desktop=""
      data-testid="computer-vnc-canvas"
      data-state={connection}
      data-view-only={viewOnly ? "true" : "false"}
      className="qj-cs-vnc-inline"
    >
      <div className="qj-cs-vnc-stage">
        {posterSrc !== null && connection !== "connected" && (
          <img src={posterSrc} alt="" aria-hidden="true" className="qj-cs-vnc-poster" />
        )}
        <div
          ref={screenRef}
          inert={viewOnly}
          role="application"
          aria-label="千机的桌面"
          data-testid="computer-vnc-screen"
          className="qj-cs-vnc-mount"
        />

        {viewOnly && onRequestExpand !== undefined && (
          <button
            type="button"
            data-testid="computer-vnc-expand-btn"
            title="放大查看桌面"
            aria-label="放大查看桌面"
            className="qj-cs-screen-corner-pill"
            onClick={onRequestExpand}
          >
            <Maximize2 size={11.5} />
            <span>全屏</span>
          </button>
        )}

        {connection === "connecting" && (
          <div role="status" className="qj-cs-vnc-overlay">
            <Loader2 size={16} className="animate-spin" />
            <span>{isReconnecting ? "正在自动重连桌面画面…" : "正在连接桌面画面…"}</span>
          </div>
        )}

        {connection === "disconnected" && (
          <div role="alert" className="qj-cs-vnc-disconnected">
            <span>桌面实时连接已中断</span>
            <button
              type="button"
              data-testid="computer-vnc-reconnect-btn"
              className="qj-cs-vnc-bar-btn"
              onClick={() => {
                autoRetryRef.current = 0;
                void Promise.resolve(onRefreshUrlRef.current?.())
                  .catch(() => undefined)
                  .finally(() => setAttempt((prev) => prev + 1));
              }}
            >
              <RefreshCw size={12} />
              <span>重新连接</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
