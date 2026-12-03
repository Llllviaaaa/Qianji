#[macro_use]
mod desktop_log;

mod commands;
#[cfg(windows)]
mod computer;
mod config;
mod error;
mod extensions;
mod harness_host;
mod platform;
mod secret_store;
mod terminal;
mod webview_guard;
mod workspace_files;

pub use desktop_log::install_panic_hook;

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

use crate::config::{load_json_list, load_settings, projects_path, AppSettings, ProjectConfig};

#[cfg(windows)]
pub(crate) static KEEP_AWAKE: AtomicBool = AtomicBool::new(false);
static STREAMING_GUARD_ACTIVE: AtomicBool = AtomicBool::new(false);
static QUIT_CONFIRM_OPEN: AtomicBool = AtomicBool::new(false);
static EXPLICIT_EXIT: AtomicBool = AtomicBool::new(false);
static SAFE_MODE: AtomicBool = AtomicBool::new(false);

pub(crate) const SAFE_MODE_INIT_SCRIPT: &str = "window.__QIANJI_SAFE_MODE__ = true;";

pub(crate) fn detect_safe_mode_flag<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .skip(1)
        .any(|arg| arg.as_ref() == "--safe-mode")
}

pub(crate) fn is_safe_mode_enabled() -> bool {
    SAFE_MODE.load(Ordering::Acquire)
}

#[cfg(windows)]
unsafe extern "system" {
    fn SetThreadExecutionState(es_flags: u32) -> u32;
    fn SetConsoleCtrlHandler(
        handler: Option<unsafe extern "system" fn(u32) -> i32>,
        add: i32,
    ) -> i32;
}

#[cfg(windows)]
unsafe extern "system" fn console_ctrl_handler(ctrl_type: u32) -> i32 {
    let reason = match ctrl_type {
        0 => "ctrl_c",
        1 => "ctrl_break",
        2 => "console_close",
        5 => "windows_logoff",
        6 => "windows_shutdown",
        _ => return 0,
    };
    desktop_log::mark_session_clean_exit(reason);
    0
}

pub(crate) struct AppState {
    pub(crate) settings: Mutex<AppSettings>,
    pub(crate) projects: Mutex<Vec<ProjectConfig>>,
    pub(crate) workspace_searches: Mutex<HashMap<String, Arc<AtomicBool>>>,
    pub(crate) terminal_sessions: terminal::TerminalSessions,
}

impl Drop for AppState {
    fn drop(&mut self) {
        if let Ok(terminals) = self.terminal_sessions.get_mut() {
            terminal::close_all(terminals);
        }
    }
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    } else {
        webview_guard::spawn_recreate_main_window(app);
    }
}

fn exit_app_cleanly(app: &AppHandle) {
    log_line!("[desktop] exiting application on explicit request");
    EXPLICIT_EXIT.store(true, Ordering::SeqCst);
    desktop_log::mark_session_clean_exit("explicit_request");
    app.exit(0);
}

fn request_app_exit(app: AppHandle, already_confirmed: bool) {
    if already_confirmed || !STREAMING_GUARD_ACTIVE.load(Ordering::Acquire) {
        exit_app_cleanly(&app);
        return;
    }
    if QUIT_CONFIRM_OPEN.swap(true, Ordering::AcqRel) {
        return;
    }

    show_main_window(&app);
    let app_for_cb = app.clone();
    let mut dialog = app
        .dialog()
        .message(
            "当前有会话正在执行任务，退出将中断正在运行的流式回复或工具调用。确定仍要退出千机吗？",
        )
        .title("退出千机")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            "仍要退出".to_string(),
            "继续运行".to_string(),
        ));
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.parent(&window);
    }
    dialog.show(move |confirmed| {
        QUIT_CONFIRM_OPEN.store(false, Ordering::Release);
        if confirmed {
            exit_app_cleanly(&app_for_cb);
        }
    });
}

fn initialize_tray(app: &mut tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "tray_show", "打开 千机", true, None::<&str>)?;
    let show_bot = MenuItem::with_id(
        app,
        "tray_show_bot",
        "进入 Bot 分身形态",
        true,
        None::<&str>,
    )?;
    let show_agent = MenuItem::with_id(
        app,
        "tray_show_agent",
        "进入 Agent 工作台",
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "tray_quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &show_bot, &show_agent, &quit])?;

    let mut tray = TrayIconBuilder::with_id("main-tray")
        .tooltip("千机")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray_show" => show_main_window(app),
            "tray_show_bot" => {
                show_main_window(app);
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.eval(
                        "window.dispatchEvent(new CustomEvent('qianji:set-shell-mode', { detail: 'bot' }));",
                    );
                }
            }
            "tray_show_agent" => {
                show_main_window(app);
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.eval(
                        "window.dispatchEvent(new CustomEvent('qianji:set-shell-mode', { detail: 'agent' }));",
                    );
                }
            }
            "tray_quit" => request_app_exit(app.clone(), false),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// Release builds explicitly disable WebView2 DevTools on application windows
/// (F12 and the default context-menu inspector) while keeping them enabled in debug builds.
#[cfg(all(windows, not(debug_assertions)))]
pub(crate) fn disable_window_devtools(label: &str, window: &tauri::WebviewWindow) {
    let owned_label = label.to_string();
    let result = window.with_webview(move |webview| {
        let disabled = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|core| core.Settings())
                .and_then(|settings| settings.SetAreDevToolsEnabled(false))
        };
        if let Err(err) = disabled {
            log_line!("[desktop] could not turn off DevTools for {owned_label}: {err}");
        }
    });
    if let Err(err) = result {
        log_line!(
            "[desktop] could not reach the {} webview: {err}",
            window.label()
        );
    }
}

#[cfg(all(windows, not(debug_assertions)))]
fn disable_app_devtools(app: &tauri::App) {
    for (label, window) in app.webview_windows() {
        disable_window_devtools(&label, &window);
    }
}

#[tauri::command]
fn set_streaming_guard(active: bool) {
    STREAMING_GUARD_ACTIVE.store(active, Ordering::Release);
}

#[tauri::command]
fn is_safe_mode() -> bool {
    is_safe_mode_enabled()
}

#[tauri::command]
fn quit_app(app: AppHandle, confirmed: Option<bool>) {
    request_app_exit(app, confirmed.unwrap_or(false));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    desktop_log::install_panic_hook();

    let safe_mode = detect_safe_mode_flag(std::env::args());
    SAFE_MODE.store(safe_mode, Ordering::Release);
    if safe_mode {
        log_line!("[desktop] starting in Safe Mode (--safe-mode)");
    }

    #[cfg(windows)]
    std::thread::spawn(|| loop {
        const ES_CONTINUOUS: u32 = 0x8000_0000;
        const ES_SYSTEM_REQUIRED: u32 = 0x0000_0001;
        const ES_AWAYMODE_REQUIRED: u32 = 0x0000_0040;
        let flags = if KEEP_AWAKE.load(Ordering::Relaxed) {
            ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_AWAYMODE_REQUIRED
        } else {
            ES_CONTINUOUS
        };
        unsafe {
            SetThreadExecutionState(flags);
        }
        std::thread::sleep(std::time::Duration::from_secs(30));
    });

    let settings = load_settings();
    #[cfg(windows)]
    KEEP_AWAKE.store(settings.prevent_sleep, Ordering::Relaxed);

    let mut builder = tauri::Builder::default()
        // Must be registered first: a second launch hands off here and exits before
        // it can start its own window, tray icon or Harness Host.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if detect_safe_mode_flag(&args) {
                SAFE_MODE.store(true, Ordering::Release);
                log_line!(
                    "[desktop] second launch requested --safe-mode; enabling Safe Mode and reloading main window"
                );
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.eval(
                        "window.__QIANJI_SAFE_MODE__ = true; try { sessionStorage.setItem('qianji:safe-mode', '1'); } catch {} window.location.reload();",
                    );
                }
            }
            show_main_window(app);
        }));

    if safe_mode {
        builder = builder.plugin(
            tauri::plugin::Builder::<tauri::Wry, ()>::new("qianji-safe-mode")
                .js_init_script(SAFE_MODE_INIT_SCRIPT.to_string())
                .build(),
        );
    }

    let app = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            settings: Mutex::new(settings),
            projects: Mutex::new(load_json_list(&projects_path())),
            workspace_searches: Mutex::new(HashMap::new()),
            terminal_sessions: Mutex::new(HashMap::new()),
        })
        .manage(harness_host::HarnessHost::default())
        .setup(|app| {
            // Recorded inside `.setup` (after `tauri_plugin_single_instance`) so a second
            // launch that hands off focus and exits never overwrites `desktop-lifecycle.json`.
            desktop_log::mark_session_start(env!("CARGO_PKG_VERSION"));
            #[cfg(windows)]
            // SAFETY: `console_ctrl_handler` is a static `extern "system"` function using lock-free/safe logging.
            unsafe {
                let _ = SetConsoleCtrlHandler(Some(console_ctrl_handler), 1);
            }
            initialize_tray(app)?;
            #[cfg(all(windows, not(debug_assertions)))]
            disable_app_devtools(app);
            #[cfg(windows)]
            webview_guard::install_for_all_windows(app);
            Ok(())
        })
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
                api.prevent_close();
                let hide_to_tray = window
                    .app_handle()
                    .try_state::<AppState>()
                    .and_then(|st| {
                        st.settings
                            .lock()
                            .ok()
                            .map(|s| s.ui_shell_mode != "bot" || s.close_to_tray_in_bot_mode)
                    })
                    .unwrap_or(true);
                if hide_to_tray {
                    let _ = window.hide();
                } else {
                    request_app_exit(window.app_handle().clone(), false);
                }
            }
            tauri::WindowEvent::Destroyed => {
                webview_guard::mark_detached(window.label());
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            quit_app,
            set_streaming_guard,
            is_safe_mode,
            desktop_log::log_frontend_error,
            commands::desktop::quick_chat_dir,
            commands::project::list_projects_cmd,
            commands::project::register_project_cmd,
            commands::project::save_project_cmd,
            commands::project::remove_local_project_cmd,
            commands::settings::get_settings,
            commands::settings::set_settings,
            commands::memory::get_local_memory,
            commands::memory::set_local_memory,
            commands::memory::export_local_memory,
            commands::memory::delete_local_memory,
            commands::desktop::read_attachment,
            commands::git::snapshot::git_snapshot,
            commands::git::git_repository_root,
            commands::git::mutations::git_restore_files,
            commands::git::mutations::git_stage_files,
            commands::git::mutations::git_unstage_files,
            commands::git::mutations::git_apply_patch,
            commands::git::checkpoints::git_last_turn_snapshot,
            commands::git::snapshot::git_list_branches,
            commands::git::snapshot::git_checkout_branch,
            commands::git::snapshot::git_compare,
            commands::git::snapshot::git_review_snapshot,
            commands::git::snapshot::git_list_commits,
            commands::git::snapshot::git_commit_snapshot,
            commands::commit::git_default_branch,
            commands::commit::git_commit,
            commands::commit::git_push,
            commands::commit::prompt::git_commit_message_prompt,
            commands::packages::list_resources,
            commands::packages::open_appearance_directory,
            commands::packages::install_appearance_extension,
            commands::workspace::list_workspace_dir,
            commands::workspace::search_workspace_files,
            commands::workspace::cancel_workspace_search,
            commands::workspace::read_workspace_file,
            commands::workspace::write_workspace_file,
            commands::desktop::launchers::open_workspace_in_file_manager,
            commands::desktop::editors::list_workspace_editors,
            commands::desktop::editors::open_workspace_in_editor,
            commands::desktop::editors::open_file_in_editor,
            commands::desktop::launchers::open_file_in_default_app,
            commands::desktop::launchers::reveal_path_in_file_manager,
            commands::desktop::launchers::list_terminal_apps,
            commands::desktop::launchers::open_workspace_in_terminal_app,
            terminal::terminal_shells,
            terminal::terminal_create,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_close,
            harness_host::harness_endpoint,
            harness_host::restart_harness_host,
            commands::pull_request::list_pull_requests,
            commands::pull_request::checkout_pull_request,
            commands::pull_request::pull_request_draft_prompt,
            commands::pull_request::create_pull_request,
            commands::pull_request::get_pull_request_detail,
            commands::pull_request::worktrees::list_worktrees,
            commands::pull_request::worktrees::create_worktree
        ])
        .build(tauri::generate_context!())
        .expect("error while building Qianji");

    app.run(|_app_handle, event| match event {
        tauri::RunEvent::ExitRequested { code, api, .. } => {
            if code.is_none() && !EXPLICIT_EXIT.load(Ordering::SeqCst) {
                api.prevent_exit();
                log_line!(
                    "[desktop] prevented implicit event-loop exit while tray or WebView recovery is active"
                );
            }
        }
        tauri::RunEvent::Exit => {
            let reason = if EXPLICIT_EXIT.load(Ordering::SeqCst) {
                "event_loop_exit"
            } else {
                "os_event_loop_exit"
            };
            desktop_log::mark_session_clean_exit(reason);
        }
        _ => {}
    });
}

pub fn run_computer_helper() -> i32 {
    #[cfg(windows)]
    {
        computer::run()
    }
    #[cfg(not(windows))]
    {
        println!(r#"{{"ok":false,"error":"Computer Use currently supports Windows only"}}"#);
        1
    }
}

#[cfg(test)]
mod safe_mode_tests {
    use super::*;

    #[test]
    fn detects_safe_mode_cli_flag() {
        assert!(!detect_safe_mode_flag(["qianji.exe"]));
        assert!(!detect_safe_mode_flag(["qianji.exe", "--other-flag"]));
        assert!(!detect_safe_mode_flag(["--safe-mode"]));
        assert!(detect_safe_mode_flag(["qianji.exe", "--safe-mode"]));
        assert!(detect_safe_mode_flag([
            "qianji.exe",
            "--foo",
            "--safe-mode",
            "--bar"
        ]));
    }
}
