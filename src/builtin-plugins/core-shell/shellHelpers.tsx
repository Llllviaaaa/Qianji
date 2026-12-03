import { useId } from "react";
import type { SessionServiceSnapshot, TranscriptDensity, UiMessage } from "@qianji/client";

type SessionItem = SessionServiceSnapshot["sessions"][number];

export interface PanelSizeBounds {
  readonly min: number;
  readonly max: number;
  readonly fallback: number;
  readonly step: number;
}

export const SIDEBAR_BOUNDS: PanelSizeBounds = {
  min: 200,
  max: 380,
  fallback: 260,
  step: 16,
};

export const WORKSPACE_PANEL_BOUNDS: PanelSizeBounds = {
  min: 300,
  max: 960,
  fallback: 460,
  step: 24,
};

export const TRANSCRIPT_DENSITY_ORDER: readonly TranscriptDensity[] = [
  "summary",
  "normal",
  "verbose",
];

export const TRANSCRIPT_DENSITY_LABELS: Readonly<Record<TranscriptDensity, string>> = {
  summary: "摘要",
  normal: "普通",
  verbose: "详细",
};

export function clampPanelSize(value: number, bounds: PanelSizeBounds, maxOverride?: number): number {
  const upper = maxOverride === undefined ? bounds.max : Math.max(bounds.min, Math.min(bounds.max, maxOverride));
  if (!Number.isFinite(value)) return bounds.fallback;
  return Math.round(Math.min(upper, Math.max(bounds.min, value)));
}

export function resolveWorkspacePanelMaxWidth(viewportWidth: number, scale: number, sidebarWidth: number): number {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const logicalWidth = viewportWidth / safeScale;
  const reserved = sidebarWidth + 360;
  return Math.max(WORKSPACE_PANEL_BOUNDS.min, Math.min(WORKSPACE_PANEL_BOUNDS.max, Math.floor(logicalWidth - reserved)));
}

export function aggregateDiffStats(diff: string | undefined): { additions: number; deletions: number } {
  if (!diff) return { additions: 0, deletions: 0 };
  let additions = 0;
  let deletions = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) additions += 1;
    else if (line.startsWith("-") && !line.startsWith("---")) deletions += 1;
  }
  return { additions, deletions };
}

function normalizePath(path: string | null | undefined): string {
  if (!path) return "";
  return path.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

export function resolveActiveSessionTitle(options: {
  readonly sessions: readonly SessionItem[];
  readonly sessionFile: string | null;
  readonly sessionId: string | null;
  readonly sessionName: string | null;
  readonly messages: readonly UiMessage[];
}): string {
  const explicitName = options.sessionName?.trim();
  if (explicitName) return explicitName;
  const targetFile = normalizePath(options.sessionFile);
  const found = options.sessions.find(
    (item) =>
      (targetFile !== "" && normalizePath(item.file) === targetFile) ||
      (options.sessionId !== null && item.sessionId === options.sessionId),
  );
  const foundName = found?.name?.trim() || found?.firstMessage?.trim();
  if (foundName) return foundName.slice(0, 80);
  const firstUser = options.messages.find((msg) => msg.role === "user")?.content?.trim();
  if (firstUser) return firstUser.slice(0, 80);
  return "新对话";
}

export function DockLeftIcon({ open = false, size = 15 }: { readonly open?: boolean; readonly size?: number }) {
  const clipId = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <defs>
        <clipPath id={clipId}>
          <rect x="1.75" y="2.25" width="12.5" height="11.5" rx="2.5" />
        </clipPath>
      </defs>
      <rect
        x="1.75"
        y="2.25"
        width="4.5"
        height="11.5"
        fill="currentColor"
        fillOpacity={open ? 0.78 : 0.14}
        clipPath={`url(#${clipId})`}
      />
      <path d="M6.25 2.5V13.5" stroke="currentColor" strokeWidth="1.25" />
      <rect x="1.75" y="2.25" width="12.5" height="11.5" rx="2.5" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}
