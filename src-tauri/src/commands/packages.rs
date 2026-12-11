//! Listing the installed skills, themes and pets.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::error::AppError;
use crate::harness_host::harness_data_dir;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ResourceItem {
    pub(crate) kind: String,
    pub(crate) name: String,
    pub(crate) path: String,
    pub(crate) scope: String,
    pub(crate) version: Option<String>,
}

#[tauri::command(async)]
pub(crate) fn list_resources(cwd: String) -> Result<Vec<ResourceItem>, AppError> {
    let mut items = Vec::new();
    let user = harness_data_dir();
    collect_resources(&user.join("skills"), "skill", "user", &mut items);
    collect_resources(&user.join("themes"), "theme", "user", &mut items);
    collect_resources(&user.join("pets"), "pet", "user", &mut items);
    let workspace = PathBuf::from(cwd);
    let project_qianji = workspace.join(".qianji");
    let project_legacy = workspace.join(".pid");
    collect_resources(
        &project_qianji.join("skills"),
        "skill",
        "project",
        &mut items,
    );
    collect_resources(
        &project_legacy.join("skills"),
        "skill",
        "project",
        &mut items,
    );
    collect_resources(
        &workspace.join(".agents").join("skills"),
        "skill",
        "project",
        &mut items,
    );
    collect_resources(
        &project_qianji.join("themes"),
        "theme",
        "project",
        &mut items,
    );
    collect_resources(
        &project_legacy.join("themes"),
        "theme",
        "project",
        &mut items,
    );
    collect_resources(&project_qianji.join("pets"), "pet", "project", &mut items);
    collect_resources(&project_legacy.join("pets"), "pet", "project", &mut items);
    items.sort_by(|a, b| a.kind.cmp(&b.kind).then_with(|| a.name.cmp(&b.name)));
    Ok(items)
}

pub(crate) fn collect_resources(
    root: &Path,
    kind: &str,
    scope: &str,
    items: &mut Vec<ResourceItem>,
) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = path
            .file_stem()
            .or_else(|| path.file_name())
            .and_then(|value| value.to_str())
            .unwrap_or("resource")
            .to_string();
        items.push(ResourceItem {
            kind: kind.to_string(),
            name,
            path: path.to_string_lossy().to_string(),
            scope: scope.to_string(),
            version: None,
        });
    }
}
