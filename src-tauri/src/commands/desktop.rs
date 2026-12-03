//! Attachments, the quick-chat directory, and handing a workspace to an editor,
//! terminal app, or file manager.

pub(crate) mod editor_catalog;
pub(crate) mod editors;
pub(crate) mod launchers;

use std::fs;
use std::path::PathBuf;

use base64::Engine;
use serde::Serialize;
use tauri::State;

use crate::config::app_config_dir;
use crate::error::AppError;
use crate::AppState;

pub(crate) use launchers::open_workspace_in_file_manager;

#[tauri::command(async)]
pub(crate) fn quick_chat_dir(state: State<'_, AppState>) -> Result<String, AppError> {
    let configured = state
        .settings
        .lock()
        .ok()
        .map(|guard| guard.default_workspace.trim().to_string())
        .unwrap_or_default();
    let path = if configured.is_empty() {
        app_config_dir().join("quick-chat")
    } else {
        PathBuf::from(configured)
    };
    fs::create_dir_all(&path)
        .map_err(|err| AppError::Io(format!("failed to create quick chat directory: {err}")))?;
    Ok(path.to_string_lossy().to_string())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AttachmentPayload {
    pub(crate) path: String,
    pub(crate) file_name: String,
    pub(crate) mime_type: String,
    pub(crate) size: u64,
    pub(crate) kind: String,
    pub(crate) data: Option<String>,
    pub(crate) text: Option<String>,
}

#[tauri::command(async)]
pub(crate) fn read_attachment(file: String) -> Result<AttachmentPayload, AppError> {
    let path = fs::canonicalize(&file)
        .map_err(|err| AppError::Io(format!("failed to open attachment: {err}")))?;
    let metadata = fs::metadata(&path)
        .map_err(|err| AppError::Io(format!("failed to inspect attachment: {err}")))?;
    if !metadata.is_file() {
        return Err(AppError::InvalidInput(
            "attachment must be a file".to_string(),
        ));
    }

    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let mime_type = mime_for_extension(&extension).to_string();
    let file_name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("attachment")
        .to_string();

    if mime_type.starts_with("image/") {
        if metadata.len() > 12 * 1024 * 1024 {
            return Err(AppError::Io("images are limited to 12 MB".to_string()));
        }
        let bytes =
            fs::read(&path).map_err(|err| AppError::Io(format!("failed to read image: {err}")))?;
        return Ok(AttachmentPayload {
            path: path.to_string_lossy().to_string(),
            file_name,
            mime_type,
            size: metadata.len(),
            kind: "image".to_string(),
            data: Some(base64::engine::general_purpose::STANDARD.encode(bytes)),
            text: None,
        });
    }

    if metadata.len() > 2 * 1024 * 1024 {
        return Ok(AttachmentPayload {
            path: path.to_string_lossy().to_string(),
            file_name,
            mime_type,
            size: metadata.len(),
            kind: "file".to_string(),
            data: None,
            text: None,
        });
    }

    let bytes =
        fs::read(&path).map_err(|err| AppError::Io(format!("failed to read attachment: {err}")))?;
    let text = String::from_utf8(bytes).ok();
    Ok(AttachmentPayload {
        path: path.to_string_lossy().to_string(),
        file_name,
        mime_type,
        size: metadata.len(),
        kind: if text.is_some() { "text" } else { "file" }.to_string(),
        data: None,
        text,
    })
}

pub(crate) fn mime_for_extension(extension: &str) -> &'static str {
    match extension {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "md" | "txt" | "log" => "text/plain",
        "json" => "application/json",
        "html" | "htm" => "text/html",
        "css" => "text/css",
        "js" | "mjs" | "cjs" => "text/javascript",
        "ts" | "tsx" => "text/typescript",
        "rs" => "text/rust",
        "py" => "text/python",
        _ => "application/octet-stream",
    }
}
