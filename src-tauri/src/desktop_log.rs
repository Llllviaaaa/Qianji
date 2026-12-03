//! The desktop's log on disk (docs/archive/REFACTOR_V2_P7.md, 3.3): its own messages
//! and the Harness Host's stderr, one file a day beside the Host's in
//! `~/.qianji/logs`, kept for a week and redacted line by line. Every line also
//! still goes to stderr.

mod crash;
mod lifecycle;
mod redact;

use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, TryLockError};

use chrono::{Days, Local, NaiveDate};

use crate::harness_host::harness_data_dir;

pub use crash::install_panic_hook;
pub(crate) use crash::{append_crash_record, format_exit_code, CrashRecordParams};
pub(crate) use lifecycle::{mark_session_clean_exit, mark_session_start};

/// `eprintln!` that also writes the line to the desktop's log file.
macro_rules! log_line {
    ($($arg:tt)*) => {
        $crate::desktop_log::log(&format!($($arg)*))
    };
}

const PREFIX: &str = "desktop";
const KEEP_DAYS: u64 = 7;
const MAX_FRONTEND_SOURCE_CHARS: usize = 120;
pub(super) const MAX_FRONTEND_MESSAGE_CHARS: usize = 4_000;
const MAX_FRONTEND_STACK_CHARS: usize = 12_000;
pub(super) const MAX_BACKTRACE_CHARS: usize = 16_000;

struct Today {
    date: NaiveDate,
    file: File,
}

static LOG: Mutex<Option<Today>> = Mutex::new(None);

/// Where the desktop and the Host keep their logs.
pub(crate) fn logs_dir() -> PathBuf {
    harness_data_dir().join("logs")
}

/// Write `line` to stderr and, redacted, to today's file.
pub(crate) fn log(line: &str) {
    eprintln!("{line}");
    write_redacted_to_dir(&logs_dir(), line, false);
}

pub(super) fn write_redacted_to_dir(dir: &Path, line: &str, use_direct_append: bool) {
    let now = Local::now();
    let date = now.date_naive();
    let entry = format!("{} {}\n", now.to_rfc3339(), redact::redact(line));

    if !use_direct_append {
        match LOG.try_lock() {
            Ok(mut state) => {
                write_with_cached_handle(&mut state, dir, date, &entry);
                return;
            }
            Err(TryLockError::Poisoned(poisoned)) => {
                let mut state = poisoned.into_inner();
                write_with_cached_handle(&mut state, dir, date, &entry);
                return;
            }
            Err(TryLockError::WouldBlock) => {
                // Fall through to direct append so re-entrant panic logging never deadlocks.
            }
        }
    }

    append_direct(dir, date, &entry);
}

fn write_with_cached_handle(state: &mut Option<Today>, dir: &Path, date: NaiveDate, entry: &str) {
    if state.as_ref().map(|today| today.date) != Some(date) {
        *state = open(dir, date);
    }
    if let Some(today) = state.as_mut() {
        let _ = today.file.write_all(entry.as_bytes());
        let _ = today.file.flush();
    }
}

fn append_direct(dir: &Path, date: NaiveDate, entry: &str) {
    if fs::create_dir_all(dir).is_err() {
        return;
    }
    if let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join(file_name(date)))
    {
        let _ = file.write_all(entry.as_bytes());
        let _ = file.flush();
    }
}

pub(super) fn truncate_chars(input: &str, max_chars: usize) -> String {
    let mut chars = input.chars();
    let truncated: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{truncated}…[truncated]")
    } else {
        truncated
    }
}

/// Tauri command used by the React ErrorBoundary and global `onerror`/`unhandledrejection`
/// handlers so renderer crashes leave a trail on disk even if the WebView reloads right after.
#[tauri::command]
pub(crate) fn log_frontend_error(
    level: Option<String>,
    source: String,
    message: String,
    stack: Option<String>,
) {
    let normalized_level = match level.as_deref().map(str::trim) {
        Some("warn" | "WARN") => "warn",
        _ => "error",
    };
    let clean_source = truncate_chars(source.trim(), MAX_FRONTEND_SOURCE_CHARS);
    let clean_message = truncate_chars(message.trim(), MAX_FRONTEND_MESSAGE_CHARS);
    let source_label = if clean_source.is_empty() {
        "renderer"
    } else {
        clean_source.as_str()
    };
    match stack.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw_stack) => {
            let clean_stack = truncate_chars(raw_stack, MAX_FRONTEND_STACK_CHARS);
            log(&format!(
                "[renderer:{normalized_level}] ({source_label}) {clean_message}\n{clean_stack}"
            ));
        }
        None => {
            log(&format!(
                "[renderer:{normalized_level}] ({source_label}) {clean_message}"
            ));
        }
    }
}

fn open(dir: &Path, date: NaiveDate) -> Option<Today> {
    fs::create_dir_all(dir).ok()?;
    prune(dir, date);
    let file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join(file_name(date)))
        .ok()?;
    Some(Today { date, file })
}

pub(super) fn file_name(date: NaiveDate) -> String {
    format!("{PREFIX}-{}.log", date.format("%Y-%m-%d"))
}

pub(super) fn log_date(name: &str) -> Option<NaiveDate> {
    let date = name.strip_prefix(PREFIX)?.strip_prefix('-')?;
    NaiveDate::parse_from_str(date.strip_suffix(".log")?, "%Y-%m-%d").ok()
}

/// Remove this log's files from before the last `KEEP_DAYS` days.
fn prune(dir: &Path, today: NaiveDate) -> Vec<String> {
    let mut removed = Vec::new();
    let Some(oldest) = today.checked_sub_days(Days::new(KEEP_DAYS - 1)) else {
        return removed;
    };
    let Ok(entries) = fs::read_dir(dir) else {
        return removed;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let old = log_date(&name).is_some_and(|date| date < oldest);
        if old && fs::remove_file(entry.path()).is_ok() {
            removed.push(name);
        }
    }
    removed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_a_week_of_files() {
        let name = format!("pid-desktop-log-{}", std::process::id());
        let dir = std::env::temp_dir().join(name);
        fs::create_dir_all(&dir).unwrap();
        for name in [
            "desktop-2026-10-23.log",
            "desktop-2026-10-24.log",
            "host-2026-10-01.log",
            "notes.txt",
        ] {
            fs::write(dir.join(name), "").unwrap();
        }
        let today = NaiveDate::from_ymd_opt(2026, 10, 30).unwrap();
        assert_eq!(prune(&dir, today), vec!["desktop-2026-10-23.log"]);
        assert!(dir.join("desktop-2026-10-24.log").is_file());
        assert!(dir.join("host-2026-10-01.log").is_file());
        assert_eq!(file_name(today), "desktop-2026-10-30.log");
        fs::remove_dir_all(&dir).unwrap();
    }
}
