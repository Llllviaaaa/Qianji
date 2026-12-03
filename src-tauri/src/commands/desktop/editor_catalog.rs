//! Static catalog of supported external editors and per-family line/column argument builders.

use std::ffi::OsString;
use std::path::Path;

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceEditorInfo {
    pub(crate) id: String,
    pub(crate) name: String,
    /// Whether the editor can be asked to open a file at a given line.
    pub(crate) supports_line: bool,
}

/// How an editor's command line asks for a file at a line.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum EditorLineStyle {
    /// VS Code and its forks: `-g file:line:column`.
    Goto,
    /// Zed and Sublime Text: `file:line:column`.
    ColonSuffix,
    /// IntelliJ-based IDEs: `--line N --column C file`.
    JetBrains,
    /// Notepad++: `-nN -cC file`.
    NotepadPlusPlus,
    /// Visual Studio: `/Edit file`; it has no line argument.
    VisualStudio,
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct WorkspaceEditorSpec {
    pub(crate) id: &'static str,
    pub(crate) name: &'static str,
    /// Commands looked up on PATH (Toolbox and editor shell scripts live there).
    pub(crate) commands: &'static [&'static str],
    pub(crate) executable_names: &'static [&'static str],
    /// Install folders under %LOCALAPPDATA%\Programs, %ProgramFiles% and %ProgramFiles(x86)%.
    pub(crate) install_directories: &'static [&'static str],
    /// Versioned install folders (`WebStorm 2025.2`) matched by prefix.
    pub(crate) versioned_prefixes: &'static [&'static str],
    pub(crate) scoop_name: &'static str,
    pub(crate) line_style: EditorLineStyle,
}

const fn editor(
    id: &'static str,
    name: &'static str,
    commands: &'static [&'static str],
    executable_names: &'static [&'static str],
    install_directories: &'static [&'static str],
    scoop_name: &'static str,
    line_style: EditorLineStyle,
) -> WorkspaceEditorSpec {
    WorkspaceEditorSpec {
        id,
        name,
        commands,
        executable_names,
        install_directories,
        versioned_prefixes: &[],
        scoop_name,
        line_style,
    }
}

const fn jetbrains(
    id: &'static str,
    name: &'static str,
    commands: &'static [&'static str],
    executable_names: &'static [&'static str],
    versioned_prefixes: &'static [&'static str],
) -> WorkspaceEditorSpec {
    WorkspaceEditorSpec {
        id,
        name,
        commands,
        executable_names,
        install_directories: &[],
        versioned_prefixes,
        scoop_name: "",
        line_style: EditorLineStyle::JetBrains,
    }
}

pub(crate) const WORKSPACE_EDITOR_SPECS: &[WorkspaceEditorSpec] = &[
    editor(
        "cursor",
        "Cursor",
        &["cursor"],
        &["Cursor.exe"],
        &["Cursor", "cursor"],
        "cursor",
        EditorLineStyle::Goto,
    ),
    editor(
        "vscode",
        "Visual Studio Code",
        &["code", "code-insiders"],
        &["Code.exe", "Code - Insiders.exe"],
        &["Microsoft VS Code", "Microsoft VS Code Insiders"],
        "vscode",
        EditorLineStyle::Goto,
    ),
    editor(
        "windsurf",
        "Windsurf",
        &["windsurf"],
        &["Windsurf.exe"],
        &["Windsurf"],
        "windsurf",
        EditorLineStyle::Goto,
    ),
    editor(
        "antigravity",
        "Antigravity",
        &["antigravity"],
        &["Antigravity.exe"],
        &["Antigravity", "antigravity"],
        "antigravity",
        EditorLineStyle::Goto,
    ),
    editor(
        "zed",
        "Zed",
        &["zed"],
        &["Zed.exe"],
        &["Zed"],
        "zed",
        EditorLineStyle::ColonSuffix,
    ),
    editor(
        "sublime",
        "Sublime Text",
        &["subl"],
        &["subl.exe", "sublime_text.exe"],
        &["Sublime Text", "Sublime Text 4", "Sublime Text 3"],
        "sublime-text",
        EditorLineStyle::ColonSuffix,
    ),
    editor(
        "notepadpp",
        "Notepad++",
        &["notepad++"],
        &["notepad++.exe"],
        &["Notepad++"],
        "notepadplusplus",
        EditorLineStyle::NotepadPlusPlus,
    ),
    jetbrains(
        "idea",
        "IntelliJ IDEA",
        &["idea", "idea64"],
        &["idea64.exe"],
        &["IntelliJ IDEA"],
    ),
    jetbrains(
        "webstorm",
        "WebStorm",
        &["webstorm", "webstorm64"],
        &["webstorm64.exe"],
        &["WebStorm"],
    ),
    jetbrains(
        "pycharm",
        "PyCharm",
        &["pycharm", "pycharm64"],
        &["pycharm64.exe"],
        &["PyCharm"],
    ),
    jetbrains(
        "rider",
        "Rider",
        &["rider", "rider64"],
        &["rider64.exe"],
        &["JetBrains Rider", "Rider"],
    ),
    jetbrains(
        "goland",
        "GoLand",
        &["goland", "goland64"],
        &["goland64.exe"],
        &["GoLand"],
    ),
    jetbrains(
        "clion",
        "CLion",
        &["clion", "clion64"],
        &["clion64.exe"],
        &["CLion"],
    ),
    jetbrains(
        "rustrover",
        "RustRover",
        &["rustrover", "rustrover64"],
        &["rustrover64.exe"],
        &["RustRover"],
    ),
    editor(
        "visualstudio",
        "Visual Studio",
        &[],
        &["devenv.exe"],
        &[],
        "",
        EditorLineStyle::VisualStudio,
    ),
];

pub(crate) fn workspace_editor_spec(editor_id: &str) -> Option<&'static WorkspaceEditorSpec> {
    WORKSPACE_EDITOR_SPECS
        .iter()
        .find(|editor| editor.id.eq_ignore_ascii_case(editor_id.trim()))
}

/// Builds the arguments that open a folder, a file, or a file at a line.
///
/// When both a workspace and a file are given, editors that understand
/// folders receive the workspace too, so the file opens in that project's
/// window instead of a stray one.
pub(crate) fn editor_launch_args(
    spec: &WorkspaceEditorSpec,
    workspace: Option<&Path>,
    file: Option<&Path>,
    line: Option<u32>,
    column: Option<u32>,
) -> Vec<OsString> {
    let line = line.filter(|value| *value > 0);
    let column = column.filter(|value| *value > 0).filter(|_| line.is_some());
    let located = |path: &Path| -> OsString {
        let mut value = path.as_os_str().to_os_string();
        if let Some(line) = line {
            value.push(format!(":{line}"));
            if let Some(column) = column {
                value.push(format!(":{column}"));
            }
        }
        value
    };
    let mut args: Vec<OsString> = Vec::new();
    match spec.line_style {
        EditorLineStyle::Goto => {
            if let Some(workspace) = workspace {
                args.push(workspace.as_os_str().to_os_string());
            }
            if let Some(file) = file {
                if line.is_some() {
                    args.push("-g".into());
                    args.push(located(file));
                } else {
                    args.push(file.as_os_str().to_os_string());
                }
            }
        }
        EditorLineStyle::ColonSuffix => {
            if let Some(workspace) = workspace {
                args.push(workspace.as_os_str().to_os_string());
            }
            if let Some(file) = file {
                args.push(located(file));
            }
        }
        EditorLineStyle::JetBrains => {
            if let Some(workspace) = workspace {
                args.push(workspace.as_os_str().to_os_string());
            }
            if let Some(file) = file {
                if let Some(line) = line {
                    args.push("--line".into());
                    args.push(line.to_string().into());
                    if let Some(column) = column {
                        args.push("--column".into());
                        args.push(column.to_string().into());
                    }
                }
                args.push(file.as_os_str().to_os_string());
            }
        }
        EditorLineStyle::NotepadPlusPlus => match file {
            Some(file) => {
                if let Some(line) = line {
                    args.push(format!("-n{line}").into());
                    if let Some(column) = column {
                        args.push(format!("-c{column}").into());
                    }
                }
                args.push(file.as_os_str().to_os_string());
            }
            None => {
                if let Some(workspace) = workspace {
                    args.push("-openFoldersAsWorkspace".into());
                    args.push(workspace.as_os_str().to_os_string());
                }
            }
        },
        EditorLineStyle::VisualStudio => match file {
            Some(file) => {
                args.push("/Edit".into());
                args.push(file.as_os_str().to_os_string());
            }
            None => {
                if let Some(workspace) = workspace {
                    args.push(workspace.as_os_str().to_os_string());
                }
            }
        },
    }
    args
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    #[test]
    fn workspace_editor_catalog_has_stable_unique_ids() {
        let ids = WORKSPACE_EDITOR_SPECS
            .iter()
            .map(|editor| editor.id)
            .collect::<HashSet<_>>();
        assert_eq!(ids.len(), WORKSPACE_EDITOR_SPECS.len());
        assert_eq!(
            workspace_editor_spec("cursor").map(|item| item.name),
            Some("Cursor")
        );
        assert_eq!(
            workspace_editor_spec("VSCODE").map(|item| item.name),
            Some("Visual Studio Code")
        );
        assert_eq!(
            workspace_editor_spec("antigravity").map(|item| item.name),
            Some("Antigravity")
        );
        assert_eq!(
            workspace_editor_spec("webstorm").map(|item| item.line_style),
            Some(EditorLineStyle::JetBrains)
        );
        assert!(workspace_editor_spec("unknown").is_none());
    }

    fn strings(args: Vec<OsString>) -> Vec<String> {
        args.into_iter()
            .map(|arg| arg.to_string_lossy().to_string())
            .collect()
    }

    #[test]
    fn builds_line_arguments_per_editor_family() {
        let workspace = Path::new("/repo");
        let file = Path::new("/repo/src/app.ts");
        let spec = |id: &str| workspace_editor_spec(id).expect("editor spec should exist");

        assert_eq!(
            strings(editor_launch_args(
                spec("vscode"),
                Some(workspace),
                Some(file),
                Some(12),
                Some(4)
            )),
            ["/repo", "-g", "/repo/src/app.ts:12:4"]
        );
        assert_eq!(
            strings(editor_launch_args(
                spec("cursor"),
                None,
                Some(file),
                None,
                Some(4)
            )),
            ["/repo/src/app.ts"]
        );
        assert_eq!(
            strings(editor_launch_args(
                spec("zed"),
                Some(workspace),
                Some(file),
                Some(7),
                None
            )),
            ["/repo", "/repo/src/app.ts:7"]
        );
        assert_eq!(
            strings(editor_launch_args(
                spec("webstorm"),
                Some(workspace),
                Some(file),
                Some(3),
                Some(9)
            )),
            ["/repo", "--line", "3", "--column", "9", "/repo/src/app.ts"]
        );
        assert_eq!(
            strings(editor_launch_args(
                spec("notepadpp"),
                Some(workspace),
                Some(file),
                Some(40),
                None
            )),
            ["-n40", "/repo/src/app.ts"]
        );
        assert_eq!(
            strings(editor_launch_args(
                spec("notepadpp"),
                Some(workspace),
                None,
                None,
                None
            )),
            ["-openFoldersAsWorkspace", "/repo"]
        );
        assert_eq!(
            strings(editor_launch_args(
                spec("visualstudio"),
                Some(workspace),
                Some(file),
                Some(40),
                None
            )),
            ["/Edit", "/repo/src/app.ts"]
        );
        // Line 0 means "no line"; so does a column without a line.
        assert_eq!(
            strings(editor_launch_args(
                spec("vscode"),
                None,
                Some(file),
                Some(0),
                Some(3)
            )),
            ["/repo/src/app.ts"]
        );
    }
}
