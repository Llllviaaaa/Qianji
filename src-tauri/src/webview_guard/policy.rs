//! Pure WebView2 process-failure taxonomy, crash formatting, and storm circuit breaker.

use std::collections::{HashMap, VecDeque};
use std::time::{Duration, Instant};

use serde::Serialize;

const STORM_WINDOW: Duration = Duration::from_secs(60);
const ESCALATION_WINDOW: Duration = Duration::from_secs(30);
const MAX_HEAVY_RECOVERIES_PER_WINDOW: usize = 4;

// WebView2 COREWEBVIEW2_PROCESS_FAILED_KIND integer values
pub(crate) const KIND_BROWSER_PROCESS_EXITED: i32 = 0;
pub(crate) const KIND_RENDER_PROCESS_EXITED: i32 = 1;
pub(crate) const KIND_RENDER_PROCESS_UNRESPONSIVE: i32 = 2;
pub(crate) const KIND_FRAME_RENDER_PROCESS_EXITED: i32 = 3;
pub(crate) const KIND_UTILITY_PROCESS_EXITED: i32 = 4;
pub(crate) const KIND_SANDBOX_HELPER_PROCESS_EXITED: i32 = 5;
pub(crate) const KIND_GPU_PROCESS_EXITED: i32 = 6;
pub(crate) const KIND_PPAPI_PLUGIN_PROCESS_EXITED: i32 = 7;
pub(crate) const KIND_PPAPI_BROKER_PROCESS_EXITED: i32 = 8;
pub(crate) const KIND_UNKNOWN_PROCESS_EXITED: i32 = 9;

// WebView2 COREWEBVIEW2_PROCESS_FAILED_REASON integer values
pub(crate) const REASON_UNEXPECTED: i32 = 0;
pub(crate) const REASON_UNRESPONSIVE: i32 = 1;
pub(crate) const REASON_TERMINATED: i32 = 2;
pub(crate) const REASON_CRASHED: i32 = 3;
pub(crate) const REASON_LAUNCH_FAILED: i32 = 4;
pub(crate) const REASON_OUT_OF_MEMORY: i32 = 5;
pub(crate) const REASON_PROFILE_DELETED: i32 = 6;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RecoveryAction {
    /// Emit diagnostic event and log only.
    NotifyOnly,
    /// Re-bind compositor bounds after a transient GPU process restart without losing DOM state.
    RefreshSurface,
    /// Reload the webview document.
    Reload,
    /// Destroy the closed `"main"` WebViewWindow and rebuild it from `tauri.conf.json`.
    RecreateMainWindow,
    /// Recovery suppressed because too many heavy recoveries occurred in `STORM_WINDOW`.
    CircuitBroken,
}

impl RecoveryAction {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::NotifyOnly => "notify_only",
            Self::RefreshSurface => "refresh_surface",
            Self::Reload => "reload",
            Self::RecreateMainWindow => "recreate_main_window",
            Self::CircuitBroken => "circuit_broken",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WebviewProcessFailedPayload {
    pub label: String,
    pub kind: String,
    pub kind_code: i32,
    pub reason: String,
    pub reason_code: i32,
    pub exit_code: i32,
    pub process_description: String,
    pub recovery_action: String,
}

pub(crate) fn kind_name(code: i32) -> &'static str {
    match code {
        KIND_BROWSER_PROCESS_EXITED => "browser_process_exited",
        KIND_RENDER_PROCESS_EXITED => "render_process_exited",
        KIND_RENDER_PROCESS_UNRESPONSIVE => "render_process_unresponsive",
        KIND_FRAME_RENDER_PROCESS_EXITED => "frame_render_process_exited",
        KIND_UTILITY_PROCESS_EXITED => "utility_process_exited",
        KIND_SANDBOX_HELPER_PROCESS_EXITED => "sandbox_helper_process_exited",
        KIND_GPU_PROCESS_EXITED => "gpu_process_exited",
        KIND_PPAPI_PLUGIN_PROCESS_EXITED => "ppapi_plugin_process_exited",
        KIND_PPAPI_BROKER_PROCESS_EXITED => "ppapi_broker_process_exited",
        KIND_UNKNOWN_PROCESS_EXITED => "unknown_process_exited",
        _ => "unrecognized_process_failed_kind",
    }
}

pub(crate) fn reason_name(code: i32) -> &'static str {
    match code {
        REASON_UNEXPECTED => "unexpected",
        REASON_UNRESPONSIVE => "unresponsive",
        REASON_TERMINATED => "terminated",
        REASON_CRASHED => "crashed",
        REASON_LAUNCH_FAILED => "launch_failed",
        REASON_OUT_OF_MEMORY => "out_of_memory",
        REASON_PROFILE_DELETED => "profile_deleted",
        -1 => "unavailable",
        _ => "unrecognized_reason",
    }
}

pub(crate) fn format_webview_crash_record(
    label: &str,
    kind_code: i32,
    reason_code: i32,
    exit_code: i32,
    process_description: &str,
    action: RecoveryAction,
) -> (String, String) {
    let kind_str = kind_name(kind_code);
    let reason_str = reason_name(reason_code);
    let exit_desc = crate::desktop_log::format_exit_code(exit_code);
    let summary = format!(
        "WebView2 子进程异常 ({label}): {kind_str} / {reason_str} -> {}",
        action.as_str()
    );
    let detail = format!(
        "label={label}\nkind={kind_str} ({kind_code})\nreason={reason_str} ({reason_code})\nexit_code={exit_desc}\nprocess_description={process_description}\nrecovery_action={}",
        action.as_str()
    );
    (summary, detail)
}

#[derive(Default)]
struct LabelHistory {
    heavy_recoveries: VecDeque<Instant>,
    gpu_failures: VecDeque<Instant>,
    unresponsive_events: VecDeque<Instant>,
}

#[derive(Default)]
pub(crate) struct RecoveryTracker {
    by_label: HashMap<String, LabelHistory>,
}

impl RecoveryTracker {
    pub(crate) fn decide(
        &mut self,
        label: &str,
        kind_code: i32,
        reason_code: i32,
        now: Instant,
    ) -> RecoveryAction {
        let history = self.by_label.entry(label.to_string()).or_default();
        prune_older_than(&mut history.heavy_recoveries, now, STORM_WINDOW);
        prune_older_than(&mut history.gpu_failures, now, ESCALATION_WINDOW);
        prune_older_than(&mut history.unresponsive_events, now, ESCALATION_WINDOW);

        let desired = match kind_code {
            KIND_BROWSER_PROCESS_EXITED => {
                if label == "main" {
                    RecoveryAction::RecreateMainWindow
                } else {
                    RecoveryAction::NotifyOnly
                }
            }
            KIND_RENDER_PROCESS_EXITED => RecoveryAction::Reload,
            KIND_RENDER_PROCESS_UNRESPONSIVE => {
                history.unresponsive_events.push_back(now);
                if history.unresponsive_events.len() >= 2 {
                    history.unresponsive_events.clear();
                    RecoveryAction::Reload
                } else {
                    RecoveryAction::NotifyOnly
                }
            }
            KIND_FRAME_RENDER_PROCESS_EXITED => RecoveryAction::NotifyOnly,
            KIND_GPU_PROCESS_EXITED => {
                history.gpu_failures.push_back(now);
                let severe_reason = matches!(
                    reason_code,
                    REASON_LAUNCH_FAILED | REASON_OUT_OF_MEMORY | REASON_PROFILE_DELETED
                );
                if severe_reason || history.gpu_failures.len() >= 2 {
                    history.gpu_failures.clear();
                    RecoveryAction::Reload
                } else {
                    RecoveryAction::RefreshSurface
                }
            }
            _ => RecoveryAction::NotifyOnly,
        };

        if matches!(
            desired,
            RecoveryAction::Reload | RecoveryAction::RecreateMainWindow
        ) {
            if history.heavy_recoveries.len() >= MAX_HEAVY_RECOVERIES_PER_WINDOW {
                return RecoveryAction::CircuitBroken;
            }
            history.heavy_recoveries.push_back(now);
        }

        desired
    }
}

fn prune_older_than(queue: &mut VecDeque<Instant>, now: Instant, window: Duration) {
    while let Some(&front) = queue.front() {
        if now.saturating_duration_since(front) > window {
            queue.pop_front();
        } else {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reloads_on_renderer_exit_and_trips_storm_circuit_breaker() {
        let mut tracker = RecoveryTracker::default();
        let t0 = Instant::now();

        for i in 0..MAX_HEAVY_RECOVERIES_PER_WINDOW {
            assert_eq!(
                tracker.decide(
                    "main",
                    KIND_RENDER_PROCESS_EXITED,
                    REASON_CRASHED,
                    t0 + Duration::from_secs(i as u64 * 5)
                ),
                RecoveryAction::Reload
            );
        }

        // 5th crash within 60s trips the circuit breaker
        assert_eq!(
            tracker.decide(
                "main",
                KIND_RENDER_PROCESS_EXITED,
                REASON_CRASHED,
                t0 + Duration::from_secs(25)
            ),
            RecoveryAction::CircuitBroken
        );

        // After the 60s storm window elapses, self-healing resumes
        assert_eq!(
            tracker.decide(
                "main",
                KIND_RENDER_PROCESS_EXITED,
                REASON_CRASHED,
                t0 + Duration::from_secs(90)
            ),
            RecoveryAction::Reload
        );
    }

    #[test]
    fn refreshes_surface_on_transient_gpu_exit_and_reloads_on_repeated_or_fatal_gpu_failure() {
        let mut tracker = RecoveryTracker::default();
        let t0 = Instant::now();

        assert_eq!(
            tracker.decide("main", KIND_GPU_PROCESS_EXITED, REASON_CRASHED, t0),
            RecoveryAction::RefreshSurface
        );
        // Second GPU crash within 30s escalates to full reload
        assert_eq!(
            tracker.decide(
                "main",
                KIND_GPU_PROCESS_EXITED,
                REASON_CRASHED,
                t0 + Duration::from_secs(10)
            ),
            RecoveryAction::Reload
        );

        // Fatal GPU OOM / LaunchFailed reloads immediately on first event
        assert_eq!(
            tracker.decide(
                "main",
                KIND_GPU_PROCESS_EXITED,
                REASON_OUT_OF_MEMORY,
                t0 + Duration::from_secs(120)
            ),
            RecoveryAction::Reload
        );
    }

    #[test]
    fn recreates_main_window_on_browser_process_exit_and_isolates_subframes() {
        let mut tracker = RecoveryTracker::default();
        let t0 = Instant::now();

        assert_eq!(
            tracker.decide("main", KIND_BROWSER_PROCESS_EXITED, REASON_UNEXPECTED, t0),
            RecoveryAction::RecreateMainWindow
        );
        assert_eq!(
            tracker.decide(
                "secondary",
                KIND_BROWSER_PROCESS_EXITED,
                REASON_UNEXPECTED,
                t0
            ),
            RecoveryAction::NotifyOnly
        );

        // Subframe crashes inside any window's iframe do not reload the host window
        assert_eq!(
            tracker.decide("main", KIND_FRAME_RENDER_PROCESS_EXITED, REASON_CRASHED, t0),
            RecoveryAction::NotifyOnly
        );
        assert_eq!(
            tracker.decide(
                "secondary",
                KIND_FRAME_RENDER_PROCESS_EXITED,
                REASON_CRASHED,
                t0
            ),
            RecoveryAction::NotifyOnly
        );

        // Unresponsive renderer only reloads if repeated consecutively within 30s
        assert_eq!(
            tracker.decide(
                "main",
                KIND_RENDER_PROCESS_UNRESPONSIVE,
                REASON_UNRESPONSIVE,
                t0
            ),
            RecoveryAction::NotifyOnly
        );
        assert_eq!(
            tracker.decide(
                "main",
                KIND_RENDER_PROCESS_UNRESPONSIVE,
                REASON_UNRESPONSIVE,
                t0 + Duration::from_secs(12)
            ),
            RecoveryAction::Reload
        );
    }

    #[test]
    fn formats_webview_crash_record_with_ntstatus_decode() {
        let (summary, detail) = format_webview_crash_record(
            "main",
            KIND_RENDER_PROCESS_EXITED,
            REASON_CRASHED,
            0xC000_0005u32 as i32,
            "renderer",
            RecoveryAction::Reload,
        );
        assert!(summary.contains("WebView2 子进程异常 (main)"));
        assert!(summary.contains("render_process_exited"));
        assert!(detail.contains("0xC0000005 Access Violation"));
        assert!(detail.contains("recovery_action=reload"));
    }
}
