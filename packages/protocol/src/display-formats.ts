/**
 * Labels the host stores in a snapshot and the UI also computes for itself.
 */

/** Local wall-clock time as `HH:MM`. */
export function formatClock(timestamp = Date.now()): string {
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** `512 B`, `1.5 KB`, `2.0 MB`. */
export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** How long ago a feed item was created; older than a week shows the date. */
export function formatFeedRelativeTime(createdAt: number, fallbackLabel?: string, nowMs = Date.now()): string {
  if (!Number.isFinite(createdAt) || createdAt <= 0) {
    return fallbackLabel && fallbackLabel.trim() !== "" ? fallbackLabel : "刚刚";
  }
  const diffMin = Math.floor(Math.max(0, nowMs - createdAt) / 60_000);
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}小时前`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return "昨天";
  if (diffDays < 7) return `${diffDays}天前`;
  const date = new Date(createdAt);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}
