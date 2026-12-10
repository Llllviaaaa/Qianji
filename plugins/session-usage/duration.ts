// Shared by the host half (the /usage report) and the client half of this plugin.

export function formatDuration(ms: number, liveTicking: boolean): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  const totalSec = ms / 1_000;
  if (totalSec < 60) {
    if (liveTicking) {
      return `${Math.max(1, Math.floor(totalSec))}秒`;
    }
    return totalSec < 10 ? `${totalSec.toFixed(1)}秒` : `${Math.round(totalSec)}秒`;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = liveTicking ? Math.floor(totalSec % 60) : Math.round(totalSec % 60);
  if (secs === 60) {
    return `${mins + 1}分0秒`;
  }
  return `${mins}分${secs}秒`;
}
