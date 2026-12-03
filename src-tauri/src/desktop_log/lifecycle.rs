//! Session lifecycle sentinel (`desktop-lifecycle.json`) and unclean-exit detection.

use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use chrono::{Local, NaiveDate};
use serde::{Deserialize, Serialize};

use super::crash::{
    append_crash_record_to_dir, CrashRecordParams, MAX_CRASH_FILE_BYTES, PANIC_OCCURRED,
};
use super::{log_date, logs_dir, write_redacted_to_dir};

const LIFECYCLE_FILE: &str = "desktop-lifecycle.json";
const UNCLEAN_EXIT_TAIL_LINES: usize = 25;
const MAX_TAIL_READ_BYTES: u64 = 65_536;

static SESSION_CLEAN_EXITED: AtomicBool = AtomicBool::new(false);

fn try_claim_clean_exit(panic_occurred: &AtomicBool, clean_exited: &AtomicBool) -> bool {
    if panic_occurred.load(Ordering::SeqCst) {
        return false;
    }
    !clean_exited.swap(true, Ordering::SeqCst)
}

/// Session sentinel written to `desktop-lifecycle.json` so native SEH faults,
/// GPU driver crashes, OOM kills, or hard-terminations are detected on next boot.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DesktopLifecycle {
    pub session_id: String,
    pub pid: u32,
    pub version: String,
    pub started_at: String,
    pub clean_exit: bool,
    #[serde(default)]
    pub exit_reason: Option<String>,
}

fn read_latest_desktop_log_tail(dir: &Path, max_lines: usize) -> Option<String> {
    let entries = fs::read_dir(dir).ok()?;
    let mut latest: Option<(NaiveDate, PathBuf)> = None;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if let Some(date) = log_date(&name) {
            if latest
                .as_ref()
                .is_none_or(|(best_date, _)| date >= *best_date)
            {
                latest = Some((date, entry.path()));
            }
        }
    }
    let (_, path) = latest?;
    let mut file = File::open(path).ok()?;
    let total_len = file.metadata().ok()?.len();
    let seek_offset = total_len.saturating_sub(MAX_TAIL_READ_BYTES);
    if seek_offset > 0 {
        let _ = file.seek(SeekFrom::Start(seek_offset));
    }
    let mut buf = Vec::new();
    file.read_to_end(&mut buf).ok()?;
    let raw = String::from_utf8_lossy(&buf);
    let text = if seek_offset > 0 {
        match raw.find('\n') {
            Some(idx) => &raw[idx + 1..],
            None => raw.as_ref(),
        }
    } else {
        raw.as_ref()
    };
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    if lines.is_empty() {
        return None;
    }
    let start = lines.len().saturating_sub(max_lines);
    Some(lines[start..].join("\n"))
}

fn write_lifecycle_atomic(dir: &Path, lifecycle: &DesktopLifecycle) {
    if fs::create_dir_all(dir).is_err() {
        return;
    }
    let Ok(mut payload) = serde_json::to_string_pretty(lifecycle) else {
        return;
    };
    payload.push('\n');
    let target = dir.join(LIFECYCLE_FILE);
    let tmp = dir.join("desktop-lifecycle.json.tmp");
    if fs::write(&tmp, payload.as_bytes()).is_ok() && fs::rename(&tmp, &target).is_ok() {
        return;
    }
    let _ = fs::remove_file(&tmp);
    let _ = fs::write(&target, payload.as_bytes());
}

/// Inspect any previous session's `desktop-lifecycle.json` for an unclean exit,
/// persist an `"unclean_desktop_exit"` crash record if found, and arm the new session sentinel.
pub(crate) fn mark_session_start(version: &str) {
    PANIC_OCCURRED.store(false, Ordering::SeqCst);
    SESSION_CLEAN_EXITED.store(false, Ordering::SeqCst);
    mark_session_start_in_dir(&logs_dir(), version, std::process::id(), true);
}

fn mark_session_start_in_dir(dir: &Path, version: &str, pid: u32, emit_stderr: bool) {
    let lifecycle_path = dir.join(LIFECYCLE_FILE);
    if let Ok(raw) = fs::read_to_string(&lifecycle_path) {
        if let Ok(prev) = serde_json::from_str::<DesktopLifecycle>(&raw) {
            if !prev.clean_exit && prev.pid != pid {
                let tail = read_latest_desktop_log_tail(dir, UNCLEAN_EXIT_TAIL_LINES);
                let detail = match tail {
                    Some(lines) => format!(
                        "previous_session_id={} pid={} version={} started_at={}\n--- Last desktop log lines ---\n{lines}",
                        prev.session_id, prev.pid, prev.version, prev.started_at
                    ),
                    None => format!(
                        "previous_session_id={} pid={} version={} started_at={}",
                        prev.session_id, prev.pid, prev.version, prev.started_at
                    ),
                };
                append_crash_record_to_dir(
                    dir,
                    CrashRecordParams {
                        plane: "desktop",
                        kind: "unclean_desktop_exit",
                        summary: "上次桌面进程异常终止（原生闪退、驱动崩溃或被系统强制结束）",
                        detail: Some(&detail),
                        plugin_id: None,
                        exit_code: None,
                        pid: Some(prev.pid),
                    },
                    MAX_CRASH_FILE_BYTES,
                );
                let msg = format!(
                    "[desktop] previous session (pid={}) exited uncleanly",
                    prev.pid
                );
                if emit_stderr {
                    eprintln!("{msg}");
                }
                write_redacted_to_dir(dir, &msg, !emit_stderr);
            }
        }
    }

    let now = Local::now();
    let lifecycle = DesktopLifecycle {
        session_id: format!("{}-{}", now.timestamp_millis(), pid),
        pid,
        version: version.to_string(),
        started_at: now.to_rfc3339(),
        clean_exit: false,
        exit_reason: None,
    };
    write_lifecycle_atomic(dir, &lifecycle);

    let start_msg = format!("[desktop] session_start version={version} pid={pid}");
    if emit_stderr {
        eprintln!("{start_msg}");
    }
    write_redacted_to_dir(dir, &start_msg, !emit_stderr);
}

/// Mark the current desktop session as cleanly exited so the next boot knows no crash occurred.
pub(crate) fn mark_session_clean_exit(reason: &str) {
    if !try_claim_clean_exit(&PANIC_OCCURRED, &SESSION_CLEAN_EXITED) {
        return;
    }
    mark_session_clean_exit_in_dir(&logs_dir(), reason, std::process::id(), true);
}

fn mark_session_clean_exit_in_dir(dir: &Path, reason: &str, pid: u32, emit_stderr: bool) {
    let lifecycle_path = dir.join(LIFECYCLE_FILE);
    let updated = fs::read_to_string(&lifecycle_path)
        .ok()
        .and_then(|raw| serde_json::from_str::<DesktopLifecycle>(&raw).ok())
        .map(|mut prev| {
            prev.clean_exit = true;
            prev.exit_reason = Some(reason.to_string());
            prev
        })
        .unwrap_or_else(|| {
            let now = Local::now();
            DesktopLifecycle {
                session_id: format!("{}-{}", now.timestamp_millis(), pid),
                pid,
                version: env!("CARGO_PKG_VERSION").to_string(),
                started_at: now.to_rfc3339(),
                clean_exit: true,
                exit_reason: Some(reason.to_string()),
            }
        });
    write_lifecycle_atomic(dir, &updated);

    let exit_msg = format!("[desktop] session_exit reason={reason} pid={pid}");
    if emit_stderr {
        eprintln!("{exit_msg}");
    }
    write_redacted_to_dir(dir, &exit_msg, true);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::desktop_log::crash::{CrashRecord, CRASHES_FILE, KEEP_CRASH_LINES};

    #[test]
    fn detects_unclean_desktop_exit_and_prunes_crash_jsonl() {
        let dir = std::env::temp_dir().join(format!(
            "pid-desktop-lifecycle-{}-{}",
            std::process::id(),
            Local::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        fs::create_dir_all(&dir).unwrap();

        let secret = ["sk", "ant", "abcdefghijklmnopqrstuvwxyz012345"].join("-");
        write_redacted_to_dir(
            &dir,
            &format!("[desktop] working with Bearer {secret}"),
            true,
        );

        // Session 1 starts (pid=1111) and dies abruptly without calling mark_session_clean_exit
        mark_session_start_in_dir(&dir, "0.3.0", 1111, false);
        let sentinel_1: DesktopLifecycle =
            serde_json::from_str(&fs::read_to_string(dir.join(LIFECYCLE_FILE)).unwrap()).unwrap();
        assert!(!sentinel_1.clean_exit);
        assert_eq!(sentinel_1.pid, 1111);

        // Session 2 starts (pid=2222) -> detects unclean exit of pid=1111 and records CrashRecord!
        mark_session_start_in_dir(&dir, "0.3.0", 2222, false);
        let crashes_raw = fs::read_to_string(dir.join(CRASHES_FILE)).unwrap();
        let crash_lines: Vec<&str> = crashes_raw.lines().collect();
        assert_eq!(crash_lines.len(), 1);
        let record: CrashRecord = serde_json::from_str(crash_lines[0]).unwrap();
        assert_eq!(record.v, 1);
        assert_eq!(record.plane, "desktop");
        assert_eq!(record.kind, "unclean_desktop_exit");
        assert_eq!(record.pid, Some(1111));
        assert!(record.summary.contains("上次桌面进程异常终止"));
        let detail = record.detail.expect("tail detail");
        assert!(detail.contains("[REDACTED]"));
        assert!(!detail.contains(&secret));

        // Session 2 exits cleanly -> Session 3 (pid=3333) does NOT record another crash
        mark_session_clean_exit_in_dir(&dir, "explicit_request", 2222, false);
        let sentinel_2: DesktopLifecycle =
            serde_json::from_str(&fs::read_to_string(dir.join(LIFECYCLE_FILE)).unwrap()).unwrap();
        assert!(sentinel_2.clean_exit);
        assert_eq!(sentinel_2.exit_reason.as_deref(), Some("explicit_request"));

        mark_session_start_in_dir(&dir, "0.3.0", 3333, false);
        let crashes_after_clean = fs::read_to_string(dir.join(CRASHES_FILE)).unwrap();
        assert_eq!(crashes_after_clean.lines().count(), 1);

        // Verify JSONL pruning when file exceeds byte threshold
        for idx in 0..215 {
            append_crash_record_to_dir(
                &dir,
                CrashRecordParams {
                    plane: "desktop",
                    kind: "harness_unexpected_exit",
                    summary: &format!("crash #{idx} token={secret}"),
                    detail: Some("stack"),
                    plugin_id: None,
                    exit_code: Some(1),
                    pid: Some(5000 + idx),
                },
                512,
            );
        }
        let pruned_raw = fs::read_to_string(dir.join(CRASHES_FILE)).unwrap();
        let pruned_lines: Vec<&str> = pruned_raw.lines().collect();
        assert_eq!(pruned_lines.len(), KEEP_CRASH_LINES);
        assert!(!pruned_raw.contains(&secret));
        let last: CrashRecord = serde_json::from_str(pruned_lines.last().unwrap()).unwrap();
        assert_eq!(last.pid, Some(5214));

        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn panic_flag_blocks_clean_exit_claim() {
        let panic_occurred = AtomicBool::new(false);
        let clean_exited = AtomicBool::new(false);
        assert!(try_claim_clean_exit(&panic_occurred, &clean_exited));
        assert!(!try_claim_clean_exit(&panic_occurred, &clean_exited));

        let panic_occurred_after = AtomicBool::new(true);
        let clean_exited_after = AtomicBool::new(false);
        assert!(!try_claim_clean_exit(
            &panic_occurred_after,
            &clean_exited_after
        ));
        assert!(!clean_exited_after.load(Ordering::SeqCst));
    }
}
