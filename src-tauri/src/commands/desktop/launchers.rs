//! OS default-app opener, file manager reveal/open, and external terminal app launchers.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;

use crate::commands::workspace::validate_workspace_directory;
use crate::error::AppError;
use crate::platform::strip_windows_prefix;
#[cfg(windows)]
use crate::platform::{hidden_command, resolve_windows_executable};

const BLOCKED_DEFAULT_OPEN_EXTENSIONS: &[&str] = &[
    "app", "bash", "bat", "cmd", "com", "command", "cpl", "dll", "exe", "hta", "inf", "jar", "js",
    "jse", "lnk", "msc", "msi", "msp", "msu", "pif", "ps1", "psd1", "psm1", "reg", "scr", "sh",
    "sys", "vbe", "vbs", "wsf", "wsh", "zsh",
];

pub(crate) fn is_blocked_default_open_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|value| value.to_str())
        .is_some_and(|ext| {
            BLOCKED_DEFAULT_OPEN_EXTENSIONS
                .iter()
                .any(|blocked| ext.eq_ignore_ascii_case(blocked))
        })
}

pub(crate) fn normalize_existing_local_path(raw: &str) -> Result<PathBuf, AppError> {
    let trimmed = raw.trim();
    let target = PathBuf::from(trimmed);
    if trimmed.is_empty() || !target.is_absolute() {
        return Err(AppError::InvalidInput(
            "file path must be absolute".to_string(),
        ));
    }
    if !target.exists() {
        return Err(AppError::NotFound(format!(
            "{} does not exist",
            target.display()
        )));
    }
    Ok(strip_windows_prefix(
        fs::canonicalize(&target).unwrap_or(target),
    ))
}

/// Opens a local file with the OS default application (blocking direct execution of executables/scripts).
#[tauri::command(async)]
pub(crate) fn open_file_in_default_app(path: String) -> Result<(), AppError> {
    let target = normalize_existing_local_path(&path)?;
    if target.is_dir() {
        return open_workspace_in_file_manager(target.to_string_lossy().to_string());
    }
    if is_blocked_default_open_extension(&target) {
        return Err(AppError::InvalidInput(
            "出于安全考虑，不能直接运行可执行或脚本文件，请改用编辑器打开或在资源管理器中查看"
                .to_string(),
        ));
    }
    match tauri_plugin_opener::open_path(&target, None::<&str>) {
        Ok(()) => Ok(()),
        #[cfg(windows)]
        Err(tauri_plugin_opener::Error::Io(ref err)) if err.raw_os_error() == Some(1223) => Ok(()),
        #[cfg(windows)]
        Err(tauri_plugin_opener::Error::Io(ref err)) if err.raw_os_error() == Some(1155) => {
            use std::os::windows::process::CommandExt;
            // OpenAs_RunDLL parses the remaining command line verbatim as a file path (do not quote).
            hidden_command("rundll32.exe")
                .raw_arg(format!("shell32.dll,OpenAs_RunDLL {}", target.display()))
                .spawn()
                .map(|_| ())
                .map_err(|spawn_err| {
                    AppError::Process(format!("failed to open file picker: {spawn_err}"))
                })
        }
        Err(err) => Err(AppError::Process(format!(
            "failed to open file in default app: {err}"
        ))),
    }
}

#[tauri::command(async)]
pub(crate) fn open_workspace_in_file_manager(path: String) -> Result<(), AppError> {
    let workspace = validate_workspace_directory(&path)?;
    let workspace = strip_windows_prefix(fs::canonicalize(&workspace).unwrap_or(workspace));

    #[cfg(windows)]
    {
        hidden_command("explorer.exe")
            .arg(&workspace)
            .spawn()
            .map(|_| ())
            .map_err(|err| AppError::Process(format!("failed to open File Explorer: {err}")))
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&workspace)
            .spawn()
            .map(|_| ())
            .map_err(|err| AppError::Process(format!("failed to open Finder: {err}")))
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&workspace)
            .spawn()
            .map(|_| ())
            .map_err(|err| AppError::Process(format!("failed to open file manager: {err}")))
    }
}

/// Shows a file selected in its folder, the way "Reveal in File Explorer" does.
#[tauri::command(async)]
pub(crate) fn reveal_path_in_file_manager(path: String) -> Result<(), AppError> {
    let target = normalize_existing_local_path(&path)?;

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Explorer parses its own command line: `/select,` must precede the quoted path.
        hidden_command("explorer.exe")
            .raw_arg(format!("/select,\"{}\"", target.display()))
            .spawn()
            .map(|_| ())
            .map_err(|err| AppError::Process(format!("failed to open File Explorer: {err}")))
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg("-R")
            .arg(&target)
            .spawn()
            .map(|_| ())
            .map_err(|err| AppError::Process(format!("failed to open Finder: {err}")))
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let folder = if target.is_dir() {
            target.clone()
        } else {
            target
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or(target.clone())
        };
        Command::new("xdg-open")
            .arg(&folder)
            .spawn()
            .map(|_| ())
            .map_err(|err| AppError::Process(format!("failed to open file manager: {err}")))
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TerminalAppInfo {
    pub(crate) id: String,
    pub(crate) name: String,
}

#[cfg(windows)]
fn windows_terminal_executable() -> Option<PathBuf> {
    resolve_windows_executable("wt").or_else(|| {
        std::env::var_os("LOCALAPPDATA")
            .map(|local| {
                PathBuf::from(local)
                    .join("Microsoft")
                    .join("WindowsApps")
                    .join("wt.exe")
            })
            .filter(|candidate| candidate.exists())
    })
}

#[cfg(windows)]
fn git_bash_launcher() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(git) = resolve_windows_executable("git") {
        for ancestor in git.ancestors().skip(1).take(3) {
            candidates.push(ancestor.join("git-bash.exe"));
        }
    }
    for variable in ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"] {
        if let Some(root) = std::env::var_os(variable) {
            candidates.push(PathBuf::from(root).join("Git").join("git-bash.exe"));
        }
    }
    candidates.into_iter().find(|candidate| candidate.is_file())
}

/// External terminal apps the "open in" menu can hand the workspace to.
#[tauri::command(async)]
pub(crate) fn list_terminal_apps() -> Vec<TerminalAppInfo> {
    let mut apps = Vec::new();
    let mut add = |id: &str, name: &str| {
        apps.push(TerminalAppInfo {
            id: id.to_string(),
            name: name.to_string(),
        })
    };
    #[cfg(windows)]
    {
        if windows_terminal_executable().is_some() {
            add("windows-terminal", "Windows Terminal");
        }
        add("powershell", "PowerShell");
        if resolve_windows_executable("pwsh").is_some() {
            add("pwsh", "PowerShell 7");
        }
        add("cmd", "命令提示符");
        if git_bash_launcher().is_some() {
            add("git-bash", "Git Bash");
        }
    }
    #[cfg(target_os = "macos")]
    {
        add("terminal", "终端");
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        add("terminal", "终端");
    }
    apps
}

#[tauri::command(async)]
pub(crate) fn open_workspace_in_terminal_app(path: String, app_id: String) -> Result<(), AppError> {
    let workspace = validate_workspace_directory(&path)?;
    let failed = |err: std::io::Error| AppError::Process(format!("failed to open terminal: {err}"));

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
        match app_id.as_str() {
            "windows-terminal" => {
                let executable = windows_terminal_executable().ok_or_else(|| {
                    AppError::NotFound("Windows Terminal is not installed".to_string())
                })?;
                Command::new(executable)
                    .arg("-d")
                    .arg(&workspace)
                    .spawn()
                    .map(|_| ())
                    .map_err(failed)
            }
            "powershell" | "pwsh" => Command::new(if app_id == "pwsh" {
                "pwsh.exe"
            } else {
                "powershell.exe"
            })
            .arg("-NoExit")
            .arg("-NoLogo")
            .current_dir(&workspace)
            .creation_flags(CREATE_NEW_CONSOLE)
            .spawn()
            .map(|_| ())
            .map_err(failed),
            "cmd" => Command::new("cmd.exe")
                .current_dir(&workspace)
                .creation_flags(CREATE_NEW_CONSOLE)
                .spawn()
                .map(|_| ())
                .map_err(failed),
            "git-bash" => {
                let executable = git_bash_launcher()
                    .ok_or_else(|| AppError::NotFound("Git Bash is not installed".to_string()))?;
                let mut target = std::ffi::OsString::from("--cd=");
                target.push(workspace.as_os_str());
                Command::new(executable)
                    .arg(target)
                    .current_dir(&workspace)
                    .spawn()
                    .map(|_| ())
                    .map_err(failed)
            }
            _ => Err(AppError::InvalidInput(format!(
                "unsupported terminal app: {app_id}"
            ))),
        }
    }

    #[cfg(target_os = "macos")]
    {
        let _ = app_id;
        Command::new("open")
            .arg("-a")
            .arg("Terminal")
            .arg(&workspace)
            .spawn()
            .map(|_| ())
            .map_err(failed)
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = app_id;
        Command::new("x-terminal-emulator")
            .current_dir(&workspace)
            .spawn()
            .map(|_| ())
            .map_err(failed)
    }
}

#[cfg(test)]
mod tests {
    use std::time::{SystemTime, UNIX_EPOCH};

    use super::*;

    #[test]
    fn default_open_allows_documents_and_blocks_executables() {
        for allowed in [
            "report.docx",
            "spec.pdf",
            "README.md",
            "notes.txt",
            "sheet.xlsx",
            "slides.pptx",
            "chart.png",
            "index.html",
            "diagram.svg",
            "config.json",
            "app.ts",
            "main.rs",
            "archive.zip",
            "no_extension",
        ] {
            assert!(
                !is_blocked_default_open_extension(Path::new(allowed)),
                "{allowed} should be allowed to open in default app"
            );
        }
        for blocked in [
            "setup.exe",
            "installer.MSI",
            "run.bat",
            "script.cmd",
            "deploy.ps1",
            "macro.vbs",
            "shortcut.lnk",
            "run.sh",
            "payload.js",
        ] {
            assert!(
                is_blocked_default_open_extension(Path::new(blocked)),
                "{blocked} should be blocked from direct default-app execution"
            );
        }
    }

    #[test]
    fn normalizes_existing_local_paths_and_rejects_invalid_ones() {
        assert!(normalize_existing_local_path("").is_err());
        assert!(normalize_existing_local_path("relative/file.md").is_err());

        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after Unix epoch")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "pid-desktop-open-default-{}-{stamp}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).expect("temp dir should be created");
        let file = dir.join("sample.md");
        fs::write(&file, "# hello").expect("sample file should be written");

        let forward_slash = file.to_string_lossy().replace('\\', "/");
        let normalized = normalize_existing_local_path(&forward_slash)
            .expect("existing forward-slash absolute path should normalize");
        assert!(normalized.is_file());
        #[cfg(windows)]
        {
            let text = normalized.to_string_lossy();
            assert!(!text.starts_with(r"\\?\"));
            assert!(!text.contains('/'));
        }

        let missing = dir.join("missing.pdf");
        assert!(normalize_existing_local_path(&missing.to_string_lossy()).is_err());
        fs::remove_dir_all(dir).expect("temp dir should be removed");
    }
}
