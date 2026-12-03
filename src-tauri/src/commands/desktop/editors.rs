//! External code editor discovery and launch commands.

use std::fs;
use std::path::{Path, PathBuf};

use super::editor_catalog::{
    editor_launch_args, workspace_editor_spec, EditorLineStyle, WorkspaceEditorInfo,
    WorkspaceEditorSpec, WORKSPACE_EDITOR_SPECS,
};
use super::launchers::normalize_existing_local_path;
use crate::commands::workspace::validate_workspace_directory;
use crate::error::AppError;
#[cfg(windows)]
use crate::platform::resolve_windows_executable;
use crate::platform::{hidden_command, strip_windows_prefix};

#[tauri::command(async)]
pub(crate) fn list_workspace_editors() -> Vec<WorkspaceEditorInfo> {
    WORKSPACE_EDITOR_SPECS
        .iter()
        .filter(|editor| resolve_workspace_editor(editor).is_some())
        .map(|editor| WorkspaceEditorInfo {
            id: editor.id.to_string(),
            name: editor.name.to_string(),
            supports_line: editor.line_style != EditorLineStyle::VisualStudio,
        })
        .collect()
}

fn launch_editor(
    editor_id: &str,
    workspace: Option<&Path>,
    file: Option<&Path>,
    line: Option<u32>,
    column: Option<u32>,
) -> Result<(), AppError> {
    let editor = workspace_editor_spec(editor_id).ok_or_else(|| {
        AppError::InvalidInput(format!("unsupported workspace editor: {editor_id}"))
    })?;
    let executable = resolve_workspace_editor(editor).ok_or_else(|| {
        AppError::NotFound(format!(
            "{} is not installed or cannot be found",
            editor.name
        ))
    })?;
    let mut command = hidden_command(&executable);
    command.args(editor_launch_args(editor, workspace, file, line, column));
    if let Some(directory) = workspace.or_else(|| file.and_then(Path::parent)) {
        command.current_dir(directory);
    }
    command
        .spawn()
        .map(|_| ())
        .map_err(|err| AppError::Process(format!("failed to open {}: {err}", editor.name)))
}

#[tauri::command(async)]
pub(crate) fn open_workspace_in_editor(path: String, editor_id: String) -> Result<(), AppError> {
    let workspace = strip_windows_prefix(
        fs::canonicalize(validate_workspace_directory(&path)?)
            .unwrap_or_else(|_| PathBuf::from(path.trim())),
    );
    launch_editor(&editor_id, Some(&workspace), None, None, None)
}

/// Opens one file, optionally at a line, in the chosen editor.
#[tauri::command(async)]
pub(crate) fn open_file_in_editor(
    path: String,
    editor_id: String,
    line: Option<u32>,
    column: Option<u32>,
    workspace: Option<String>,
) -> Result<(), AppError> {
    let file = normalize_existing_local_path(&path)?;
    let workspace = workspace
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .filter(|value| value.is_dir())
        .map(|value| strip_windows_prefix(fs::canonicalize(&value).unwrap_or(value)));
    if file.is_dir() {
        return launch_editor(&editor_id, Some(&file), None, None, None);
    }
    launch_editor(&editor_id, workspace.as_deref(), Some(&file), line, column)
}

#[cfg(windows)]
pub(crate) fn prefer_native_editor_executable(
    path: PathBuf,
    spec: &WorkspaceEditorSpec,
) -> PathBuf {
    if path
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("exe"))
    {
        return path;
    }
    for ancestor in path.ancestors().take(6) {
        for executable_name in spec.executable_names {
            let candidate = ancestor.join(executable_name);
            if candidate.is_file() {
                return candidate;
            }
        }
    }
    path
}

#[cfg(windows)]
pub(crate) fn windows_editor_install_candidates(spec: &WorkspaceEditorSpec) -> Vec<PathBuf> {
    let local_app_data = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let mut roots = Vec::new();
    if let Some(local) = &local_app_data {
        roots.push(local.join("Programs"));
    }
    for variable in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(root) = std::env::var_os(variable) {
            roots.push(PathBuf::from(root));
        }
    }

    let mut candidates = roots
        .iter()
        .flat_map(|root| {
            spec.install_directories.iter().flat_map(move |directory| {
                spec.executable_names
                    .iter()
                    .map(move |name| root.join(directory).join(name))
            })
        })
        .collect::<Vec<_>>();

    // Zed keeps its CLI next to the app; JetBrains IDEs keep theirs under bin/.
    if spec.id == "zed" {
        if let Some(local) = &local_app_data {
            candidates.push(
                local
                    .join("Programs")
                    .join("Zed")
                    .join("bin")
                    .join("zed.exe"),
            );
        }
    }

    if !spec.versioned_prefixes.is_empty() {
        let mut versioned_roots = roots.clone();
        for variable in ["ProgramFiles", "ProgramFiles(x86)"] {
            if let Some(root) = std::env::var_os(variable) {
                versioned_roots.push(PathBuf::from(root).join("JetBrains"));
            }
        }
        let mut found = versioned_roots
            .iter()
            .filter_map(|root| fs::read_dir(root).ok())
            .flat_map(|entries| entries.filter_map(Result::ok))
            .filter(|entry| {
                let name = entry.file_name().to_string_lossy().to_string();
                spec.versioned_prefixes
                    .iter()
                    .any(|prefix| name.starts_with(prefix))
            })
            .flat_map(|entry| {
                spec.executable_names
                    .iter()
                    .map(move |name| entry.path().join("bin").join(name))
            })
            .filter(|candidate| candidate.is_file())
            .collect::<Vec<_>>();
        // `WebStorm 2025.2` sorts after `WebStorm 2024.3`: prefer the newest install.
        found.sort();
        candidates.extend(found.into_iter().rev());
    }

    if !spec.scoop_name.is_empty() {
        if let Some(user_profile) = std::env::var_os("USERPROFILE") {
            let root = PathBuf::from(user_profile)
                .join("scoop")
                .join("apps")
                .join(spec.scoop_name)
                .join("current");
            candidates.extend(spec.executable_names.iter().map(|name| root.join(name)));
        }
    }
    candidates
}

/// Visual Studio installs are found through vswhere, which ships with the installer.
#[cfg(windows)]
fn visual_studio_executable() -> Option<PathBuf> {
    let installer_root = std::env::var_os("ProgramFiles(x86)")
        .or_else(|| std::env::var_os("ProgramFiles"))
        .map(PathBuf::from)?;
    let vswhere = installer_root
        .join("Microsoft Visual Studio")
        .join("Installer")
        .join("vswhere.exe");
    if !vswhere.is_file() {
        return None;
    }
    let output = hidden_command(&vswhere)
        .args(["-latest", "-prerelease", "-property", "productPath"])
        .output()
        .ok()?;
    let path = PathBuf::from(String::from_utf8_lossy(&output.stdout).trim());
    path.is_file().then_some(path)
}

#[cfg(windows)]
pub(crate) fn resolve_workspace_editor(spec: &WorkspaceEditorSpec) -> Option<PathBuf> {
    if spec.id == "visualstudio" {
        return visual_studio_executable();
    }
    if let Some(candidate) = windows_editor_install_candidates(spec)
        .into_iter()
        .find(|candidate| candidate.is_file())
    {
        return Some(candidate);
    }

    spec.commands.iter().find_map(|program| {
        let candidate = resolve_windows_executable(program)?;
        let normalized = candidate.to_string_lossy().to_ascii_lowercase();
        if spec.id == "vscode"
            && (normalized.contains("cursor")
                || normalized.contains("windsurf")
                || normalized.contains("antigravity"))
        {
            return None;
        }
        Some(prefer_native_editor_executable(candidate, spec))
    })
}

#[cfg(not(windows))]
pub(crate) fn resolve_workspace_editor(spec: &WorkspaceEditorSpec) -> Option<PathBuf> {
    let path_entries = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect::<Vec<_>>())
        .unwrap_or_default();
    spec.commands
        .iter()
        .flat_map(|program| path_entries.iter().map(move |entry| entry.join(program)))
        .find(|candidate| candidate.is_file())
}

#[cfg(all(test, windows))]
mod tests {
    use std::time::{SystemTime, UNIX_EPOCH};

    use super::*;

    #[test]
    fn promotes_editor_command_script_to_native_executable() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after Unix epoch")
            .as_nanos();
        let root = std::env::temp_dir().join(format!(
            "pid-desktop-editor-launcher-{}-{stamp}",
            std::process::id()
        ));
        let bin = root.join("resources").join("app").join("bin");
        fs::create_dir_all(&bin).expect("temporary editor bin should exist");
        let script = bin.join("cursor.cmd");
        let executable = root.join("Cursor.exe");
        fs::write(&script, b"").expect("temporary command script should be written");
        fs::write(&executable, b"").expect("temporary editor executable should be written");

        let spec = workspace_editor_spec("cursor").expect("Cursor spec should exist");
        assert_eq!(prefer_native_editor_executable(script, spec), executable);

        fs::remove_dir_all(root).expect("temporary editor directory should be removed");
    }
}
