//! Structured JSONL crash records, Windows NTSTATUS decoding, and the process panic hook.

use std::backtrace::Backtrace;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::panic::PanicHookInfo;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Once;

use chrono::Local;
use serde::{Deserialize, Serialize};

use super::redact::redact;
use super::{
    logs_dir, truncate_chars, write_redacted_to_dir, MAX_BACKTRACE_CHARS,
    MAX_FRONTEND_MESSAGE_CHARS,
};

pub(super) const CRASHES_FILE: &str = "desktop-crashes.jsonl";
pub(super) const MAX_CRASH_FILE_BYTES: u64 = 1_048_576;
pub(super) const KEEP_CRASH_LINES: usize = 200;
const MAX_CRASH_SUMMARY_CHARS: usize = 500;

static PANIC_HOOK_INSTALLED: Once = Once::new();
static CRASH_SEQ: AtomicU64 = AtomicU64::new(0);
pub(super) static PANIC_OCCURRED: AtomicBool = AtomicBool::new(false);

/// Shared JSONL crash/incident record persisted to `desktop-crashes.jsonl`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CrashRecord {
    pub v: u8,
    pub id: String,
    pub timestamp: String,
    pub plane: String,
    pub kind: String,
    pub summary: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plugin_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pid: Option<u32>,
}

pub(crate) struct CrashRecordParams<'a> {
    pub plane: &'a str,
    pub kind: &'a str,
    pub summary: &'a str,
    pub detail: Option<&'a str>,
    pub plugin_id: Option<&'a str>,
    pub exit_code: Option<i32>,
    pub pid: Option<u32>,
}

fn panic_payload_message<'a>(info: &'a PanicHookInfo<'_>) -> &'a str {
    if let Some(text) = info.payload().downcast_ref::<&str>() {
        text
    } else if let Some(text) = info.payload().downcast_ref::<String>() {
        text.as_str()
    } else {
        "<non-string panic payload>"
    }
}

pub(super) fn format_panic_report(
    thread_name: &str,
    pid: u32,
    location: Option<(&str, u32, u32)>,
    payload: &str,
    backtrace: &str,
) -> String {
    let where_at = match location {
        Some((file, line, col)) => format!("{file}:{line}:{col}"),
        None => "<unknown>".to_string(),
    };
    let clean_payload = truncate_chars(payload.trim(), MAX_FRONTEND_MESSAGE_CHARS);
    let clean_bt = truncate_chars(backtrace.trim(), MAX_BACKTRACE_CHARS);
    if clean_bt.is_empty() {
        format!("[panic] pid={pid} thread={thread_name} at {where_at}: {clean_payload}")
    } else {
        format!(
            "[panic] pid={pid} thread={thread_name} at {where_at}: {clean_payload}\nBacktrace:\n{clean_bt}"
        )
    }
}

/// Decode common Windows NTSTATUS / SEH / runtime crash exit codes into a human-readable label.
pub(crate) fn decode_exit_code(code: i32) -> Option<&'static str> {
    match code as u32 {
        0xC000_0005 => Some("Access Violation"),
        0xC000_00FD => Some("Stack Overflow"),
        0xC000_0409 => Some("Stack Buffer Overrun"),
        0xC000_013A => Some("Control-C Exit"),
        0xE06D_7363 => Some("C++ Exception"),
        0xC000_0017 | 0xE000_0008 => Some("Out of Memory"),
        0xC000_0142 => Some("DLL Initialization Failed"),
        0xC000_0135 => Some("DLL Not Found"),
        _ => None,
    }
}

/// Format an exit code with its 32-bit hex value and optional NTSTATUS decode.
pub(crate) fn format_exit_code(code: i32) -> String {
    match decode_exit_code(code) {
        Some(desc) => format!("{code} (0x{:08X} {desc})", code as u32),
        None => format!("{code} (0x{:08X})", code as u32),
    }
}

fn single_line_summary(input: &str) -> String {
    let collapsed = input
        .chars()
        .map(|c| if c == '\r' || c == '\n' { ' ' } else { c })
        .collect::<String>();
    truncate_chars(collapsed.trim(), MAX_CRASH_SUMMARY_CHARS)
}

/// Append a redacted JSONL crash record to `<logs_dir>/desktop-crashes.jsonl`.
pub(crate) fn append_crash_record(params: CrashRecordParams<'_>) {
    append_crash_record_to_dir(&logs_dir(), params, MAX_CRASH_FILE_BYTES);
}

pub(crate) fn append_crash_record_to_dir(
    dir: &Path,
    params: CrashRecordParams<'_>,
    max_file_bytes: u64,
) {
    if fs::create_dir_all(dir).is_err() {
        return;
    }
    let now = Local::now();
    let seq = CRASH_SEQ.fetch_add(1, Ordering::Relaxed) + 1;
    let pid_for_id = params.pid.unwrap_or_else(std::process::id);
    let summary = redact(&single_line_summary(params.summary));
    let detail = params
        .detail
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| redact(&truncate_chars(s, MAX_BACKTRACE_CHARS)));
    let record = CrashRecord {
        v: 1,
        id: format!("{}-{}-{}", now.timestamp_millis(), pid_for_id, seq),
        timestamp: now.to_rfc3339(),
        plane: params.plane.to_string(),
        kind: params.kind.to_string(),
        summary,
        detail,
        plugin_id: params.plugin_id.map(str::to_string),
        exit_code: params.exit_code,
        pid: params.pid,
    };
    let Ok(json) = serde_json::to_string(&record) else {
        return;
    };
    let line = format!("{json}\n");
    let crashes_path = dir.join(CRASHES_FILE);

    let exceeds_limit = fs::metadata(&crashes_path)
        .map(|meta| meta.len() > max_file_bytes)
        .unwrap_or(false);
    if exceeds_limit {
        if let Ok(existing) = fs::read_to_string(&crashes_path) {
            let mut kept: Vec<&str> = existing
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .collect();
            let keep_prev = KEEP_CRASH_LINES.saturating_sub(1);
            if kept.len() > keep_prev {
                let drain_count = kept.len() - keep_prev;
                kept.drain(0..drain_count);
            }
            let mut rewritten = String::new();
            for item in kept {
                rewritten.push_str(item);
                rewritten.push('\n');
            }
            rewritten.push_str(&line);
            let tmp_path = dir.join("desktop-crashes.jsonl.tmp");
            if fs::write(&tmp_path, rewritten.as_bytes()).is_ok()
                && fs::rename(&tmp_path, &crashes_path).is_ok()
            {
                return;
            }
            let _ = fs::remove_file(&tmp_path);
            if fs::write(&crashes_path, rewritten.as_bytes()).is_ok() {
                return;
            }
        }
    }

    if let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&crashes_path)
    {
        let _ = file.write_all(line.as_bytes());
        let _ = file.flush();
    }
}

/// Install a process-wide panic hook that persists redacted panic diagnostics + backtrace
/// to `desktop-YYYY-MM-DD.log` and `desktop-crashes.jsonl` before delegating to the default panic hook.
pub fn install_panic_hook() {
    PANIC_HOOK_INSTALLED.call_once(|| {
        let previous = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            let thread = std::thread::current();
            let thread_name = thread.name().unwrap_or("unnamed");
            PANIC_OCCURRED.store(true, Ordering::SeqCst);
            let location = info
                .location()
                .map(|loc| (loc.file(), loc.line(), loc.column()));
            let payload = panic_payload_message(info);
            let backtrace = Backtrace::force_capture().to_string();
            let pid = std::process::id();
            let where_at = match location {
                Some((file, line, col)) => format!("{file}:{line}:{col}"),
                None => "<unknown>".to_string(),
            };
            let report = format_panic_report(thread_name, pid, location, payload, &backtrace);
            let summary = format!(
                "Rust 主进程 panic ({thread_name} @ {where_at}): {}",
                truncate_chars(payload.trim(), 240)
            );
            let dir = logs_dir();
            eprintln!("{}", redact(&report));
            write_redacted_to_dir(&dir, &report, true);
            append_crash_record_to_dir(
                &dir,
                CrashRecordParams {
                    plane: "desktop",
                    kind: "rust_panic",
                    summary: &summary,
                    detail: Some(&report),
                    plugin_id: None,
                    exit_code: None,
                    pid: Some(pid),
                },
                MAX_CRASH_FILE_BYTES,
            );
            previous(info);
        }));
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::desktop_log::file_name;

    #[test]
    fn formats_and_persists_redacted_panic_and_frontend_logs() {
        let dir = std::env::temp_dir().join(format!(
            "pid-desktop-panic-log-{}-{}",
            std::process::id(),
            Local::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let secret = ["sk", "proj", "0123456789abcdefghij"].join("-");
        let report = format_panic_report(
            "worker-1",
            4242,
            Some(("src/lib.rs", 99, 5)),
            &format!("unexpected state with token={secret}"),
            "0: qianji_lib::run\n1: main",
        );
        write_redacted_to_dir(&dir, &report, true);

        let today = Local::now().date_naive();
        let content = fs::read_to_string(dir.join(file_name(today))).unwrap();
        assert!(content.contains("[panic] pid=4242 thread=worker-1 at src/lib.rs:99:5"));
        assert!(content.contains("token=[REDACTED]"));
        assert!(!content.contains(&secret));
        assert!(content.contains("Backtrace:\n0: qianji_lib::run"));

        assert_eq!(
            truncate_chars("千机桌面崩溃日志", 4),
            "千机桌面…[truncated]"
        );
        assert_eq!(truncate_chars("千机", 4), "千机");

        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn decodes_common_ntstatus_exit_codes() {
        assert_eq!(
            format_exit_code(0xC000_0005u32 as i32),
            "-1073741819 (0xC0000005 Access Violation)"
        );
        assert_eq!(
            format_exit_code(0xC000_00FDu32 as i32),
            "-1073741571 (0xC00000FD Stack Overflow)"
        );
        assert_eq!(
            format_exit_code(0xC000_0409u32 as i32),
            "-1073740791 (0xC0000409 Stack Buffer Overrun)"
        );
        assert_eq!(
            format_exit_code(0xC000_013Au32 as i32),
            "-1073741510 (0xC000013A Control-C Exit)"
        );
        assert_eq!(
            format_exit_code(0xE06D_7363u32 as i32),
            "-529697949 (0xE06D7363 C++ Exception)"
        );
        assert_eq!(format_exit_code(1), "1 (0x00000001)");
    }
}
