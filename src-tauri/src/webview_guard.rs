//! WebView2 child-process crash monitoring and self-healing.
//!
//! Attaches `ICoreWebView2::add_ProcessFailed` to Tauri webviews so GPU, renderer,
//! subframe, and browser-manager crashes are logged to `~/.qianji/logs/desktop-*.log`
//! and automatically recovered without leaving a blank/frozen window or silently exiting.

mod policy;

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

#[cfg(windows)]
use tauri::Emitter;
use tauri::{AppHandle, Manager};

#[cfg(windows)]
use policy::{
    format_webview_crash_record, kind_name, reason_name, RecoveryAction, RecoveryTracker,
    WebviewProcessFailedPayload, KIND_BROWSER_PROCESS_EXITED, KIND_UNKNOWN_PROCESS_EXITED,
    REASON_UNEXPECTED,
};

#[cfg(windows)]
fn tracker() -> &'static Mutex<RecoveryTracker> {
    static TRACKER: OnceLock<Mutex<RecoveryTracker>> = OnceLock::new();
    TRACKER.get_or_init(|| Mutex::new(RecoveryTracker::default()))
}

type WebviewIdentity = (usize, usize);

static RECREATING_MAIN: AtomicBool = AtomicBool::new(false);

struct RecreateMainGuard;

impl Drop for RecreateMainGuard {
    fn drop(&mut self) {
        RECREATING_MAIN.store(false, Ordering::Release);
    }
}

fn attached_webviews() -> &'static Mutex<HashMap<String, WebviewIdentity>> {
    static ATTACHED: OnceLock<Mutex<HashMap<String, WebviewIdentity>>> = OnceLock::new();
    ATTACHED.get_or_init(|| Mutex::new(HashMap::new()))
}

#[cfg(any(windows, test))]
fn should_attach_webview(
    map: &mut HashMap<String, WebviewIdentity>,
    label: &str,
    identity: WebviewIdentity,
) -> bool {
    if map.get(label).copied() == Some(identity) {
        return false;
    }
    map.insert(label.to_string(), identity);
    true
}

pub(crate) fn mark_detached(label: &str) {
    let mut map = attached_webviews()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    map.remove(label);
}

/// Spawn `"main"` window recreation on a background thread.
///
/// Must NOT run synchronously on the Win32 main thread or inside `run_on_main_thread`:
/// `existing.destroy()` posts an async event-loop message that needs the main loop to pump
/// before `"main"` is unregistered, and `WebviewWindowBuilder::build()` dispatches back to
/// the event loop over a blocking channel.
pub(crate) fn spawn_recreate_main_window(app: &AppHandle) {
    let handle = app.clone();
    std::thread::spawn(move || {
        let _ = recreate_main_window_blocking(&handle);
    });
}

fn recreate_main_window_blocking(app: &AppHandle) -> bool {
    if RECREATING_MAIN.swap(true, Ordering::AcqRel) {
        return false;
    }
    let _guard = RecreateMainGuard;

    mark_detached("main");
    if let Some(existing) = app.get_webview_window("main") {
        let _ = existing.destroy();
    }

    let teardown_deadline = Instant::now() + Duration::from_secs(3);
    while app.get_webview_window("main").is_some() {
        if Instant::now() >= teardown_deadline {
            log_line!(
                "[webview] timed out waiting for broken main window teardown before recreation"
            );
            return false;
        }
        std::thread::sleep(Duration::from_millis(20));
    }

    let Some(cfg) = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .or_else(|| app.config().app.windows.first())
    else {
        log_line!("[webview] cannot recreate main window: no window config found");
        return false;
    };

    let builder_res = tauri::WebviewWindowBuilder::from_config(app, cfg).map(|builder| {
        if crate::is_safe_mode_enabled() {
            builder.initialization_script(crate::SAFE_MODE_INIT_SCRIPT)
        } else {
            builder
        }
    });
    match builder_res.and_then(|builder| builder.build()) {
        Ok(window) => {
            log_line!("[webview] recreated main window after WebView2 failure");
            #[cfg(all(windows, not(debug_assertions)))]
            crate::disable_window_devtools("main", &window);
            #[cfg(windows)]
            attach_webview_window(app, &window);
            let _ = window.show();
            let _ = window.set_focus();
            true
        }
        Err(err) => {
            log_line!("[webview] failed to recreate main window: {err}");
            false
        }
    }
}

#[cfg(windows)]
pub(crate) fn install_for_all_windows(app: &tauri::App) {
    let handle = app.handle().clone();
    for window in app.webview_windows().values() {
        attach_webview_window(&handle, window);
    }
}

#[cfg(windows)]
pub(crate) fn attach_webview_window(app: &AppHandle, window: &tauri::WebviewWindow) {
    let label = window.label().to_string();
    let app_handle = app.clone();
    let label_for_closure = label.clone();
    let origin = crate::webview_permissions::app_origin(app, window);
    log_line!("[webview] allowing notifications on {label} for {origin:?}");
    let result = window.with_webview(move |platform_webview| {
        if let Err(err) =
            crate::webview_permissions::allow_notifications(&platform_webview.controller(), origin)
        {
            log_line!("[webview] could not allow notifications on {label_for_closure}: {err}");
        }
        if let Err(err) = register_process_failed_handler(
            app_handle,
            label_for_closure.clone(),
            platform_webview.controller(),
        ) {
            mark_detached(&label_for_closure);
            log_line!(
                "[webview] failed to attach ProcessFailed listener on {label_for_closure}: {err}"
            );
        }
    });

    if let Err(err) = result {
        mark_detached(&label);
        log_line!("[webview] could not reach webview {label} to attach crash guard: {err}");
    }
}

#[cfg(windows)]
fn register_process_failed_handler(
    app: AppHandle,
    label: String,
    controller: webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller,
) -> windows_core::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2ProcessFailedEventArgs2, COREWEBVIEW2_PROCESS_FAILED_KIND,
        COREWEBVIEW2_PROCESS_FAILED_REASON,
    };
    use webview2_com::{take_pwstr, ProcessFailedEventHandler};
    use windows_core::{Interface, PWSTR};

    let core = unsafe { controller.CoreWebView2() }?;
    let identity = (controller.as_raw() as usize, core.as_raw() as usize);
    {
        let mut map = attached_webviews()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if !should_attach_webview(&mut map, &label, identity) {
            return Ok(());
        }
    }

    let label_on_err = label.clone();
    let handler = ProcessFailedEventHandler::create(Box::new(move |_sender, args| {
        let mut kind_raw = COREWEBVIEW2_PROCESS_FAILED_KIND(KIND_UNKNOWN_PROCESS_EXITED);
        let mut reason_code: i32 = -1;
        let mut exit_code: i32 = 0;
        let mut process_description = String::new();

        if let Some(args_ref) = args.as_ref() {
            let _ = unsafe { args_ref.ProcessFailedKind(&mut kind_raw) };
            if let Ok(args2) = args_ref.cast::<ICoreWebView2ProcessFailedEventArgs2>() {
                let mut reason_raw = COREWEBVIEW2_PROCESS_FAILED_REASON(REASON_UNEXPECTED);
                if unsafe { args2.Reason(&mut reason_raw) }.is_ok() {
                    reason_code = reason_raw.0;
                }
                let _ = unsafe { args2.ExitCode(&mut exit_code) };
                let mut desc_pwstr = PWSTR::null();
                if unsafe { args2.ProcessDescription(&mut desc_pwstr) }.is_ok()
                    && !desc_pwstr.is_null()
                {
                    process_description = take_pwstr(desc_pwstr);
                }
            }
        }

        let kind_code = kind_raw.0;
        let action = {
            let mut guard = tracker()
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            guard.decide(&label, kind_code, reason_code, Instant::now())
        };

        let exit_desc = crate::desktop_log::format_exit_code(exit_code);
        log_line!(
            "[webview] ProcessFailed label={label} kind={}({kind_code}) reason={}({reason_code}) exit_code={exit_desc} desc={:?} action={}",
            kind_name(kind_code),
            reason_name(reason_code),
            process_description,
            action.as_str()
        );
        let (crash_summary, crash_detail) = format_webview_crash_record(
            &label,
            kind_code,
            reason_code,
            exit_code,
            &process_description,
            action,
        );
        crate::desktop_log::append_crash_record(crate::desktop_log::CrashRecordParams {
            plane: "webview",
            kind: "webview_process_failed",
            summary: &crash_summary,
            detail: Some(&crash_detail),
            plugin_id: None,
            exit_code: Some(exit_code),
            pid: Some(std::process::id()),
        });

        let payload = WebviewProcessFailedPayload {
            label: label.clone(),
            kind: kind_name(kind_code).to_string(),
            kind_code,
            reason: reason_name(reason_code).to_string(),
            reason_code,
            exit_code,
            process_description,
            recovery_action: action.as_str().to_string(),
        };
        let _ = app.emit("webview-process-failed", payload);

        if kind_code == KIND_BROWSER_PROCESS_EXITED {
            mark_detached(&label);
        }

        schedule_recovery(app.clone(), label.clone(), action);
        Ok(())
    }));

    let mut token: i64 = 0;
    let res = unsafe { core.add_ProcessFailed(&handler, &mut token) };
    if res.is_err() {
        mark_detached(&label_on_err);
    }
    res
}

#[cfg(windows)]
fn schedule_recovery(app: AppHandle, label: String, action: RecoveryAction) {
    if matches!(
        action,
        RecoveryAction::NotifyOnly | RecoveryAction::CircuitBroken
    ) {
        if action == RecoveryAction::CircuitBroken {
            log_line!(
                "[webview] recovery circuit breaker open for {label}; skipping automatic reload to avoid crash loop"
            );
        }
        return;
    }

    // Dispatch outside the COM callback after a brief settle delay so WebView2
    // finishes unwinding its ProcessFailed event before we reload or recreate.
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(150));
        if action == RecoveryAction::RecreateMainWindow {
            let _ = recreate_main_window_blocking(&app);
            return;
        }

        let app_for_main = app.clone();
        let _ = app.run_on_main_thread(move || match action {
            RecoveryAction::RefreshSurface => {
                if let Some(window) = app_for_main.get_webview_window(&label) {
                    let _ = window.with_webview(|wv| unsafe {
                        let _ = wv.controller().NotifyParentWindowPositionChanged();
                    });
                }
            }
            RecoveryAction::Reload => {
                if let Some(window) = app_for_main.get_webview_window(&label) {
                    if let Err(err) = window.reload() {
                        log_line!("[webview] reload failed for window {label}: {err}");
                    } else {
                        log_line!("[webview] reloaded window {label} after child-process failure");
                    }
                }
            }
            RecoveryAction::RecreateMainWindow
            | RecoveryAction::NotifyOnly
            | RecoveryAction::CircuitBroken => {}
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reattaches_when_same_label_recreated_with_new_com_identity() {
        let mut map = HashMap::new();
        assert!(should_attach_webview(&mut map, "main", (0x1000, 0x2000)));
        // Duplicate attach on identical COM pointers is skipped
        assert!(!should_attach_webview(&mut map, "main", (0x1000, 0x2000)));
        // Recreated webview with same label and new COM pointers re-attaches
        assert!(should_attach_webview(&mut map, "main", (0x3000, 0x4000)));
    }
}
