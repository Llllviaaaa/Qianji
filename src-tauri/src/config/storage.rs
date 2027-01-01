//! Persisted settings, project list, legacy directory migration, and encrypted MCP secrets.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::{
    AppSettings, McpSecrets, McpServerSecrets, CODEX_CODE_FONT, CODEX_UI_FONT, LEGACY_CODE_FONT,
    LEGACY_UI_FONT,
};
use crate::error::AppError;
use crate::secret_store;

pub(crate) const MCP_SECRET_PLACEHOLDER: &str = "••••••••";

pub(crate) fn copy_dir_recursive(source: &Path, target: &Path) -> std::io::Result<()> {
    fs::create_dir_all(target)?;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let dest = target.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&entry.path(), &dest)?;
        } else if file_type.is_file() && !dest.exists() {
            let _ = fs::copy(entry.path(), dest);
        }
    }
    Ok(())
}

pub(crate) fn migrate_legacy_dir_if_needed(legacy: &Path, target: &Path) {
    if !target.exists() && legacy.is_dir() {
        let _ = copy_dir_recursive(legacy, target);
    }
}

pub(crate) fn app_config_dir() -> PathBuf {
    static APP_CONFIG_DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
    APP_CONFIG_DIR
        .get_or_init(|| {
            let base = dirs::config_dir().unwrap_or_else(|| PathBuf::from("."));
            let target = base.join("qianji");
            let legacy = base.join("pid-desktop");
            migrate_legacy_dir_if_needed(&legacy, &target);
            target
        })
        .clone()
}

pub(crate) fn settings_path() -> PathBuf {
    app_config_dir().join("settings.json")
}

pub(crate) fn mcp_secrets_path() -> PathBuf {
    app_config_dir().join("mcp-secrets.dat")
}

pub(crate) fn projects_path() -> PathBuf {
    app_config_dir().join("projects.json")
}

pub(crate) fn normalize_path_key(path: &str) -> String {
    path.trim()
        .trim_end_matches(['\\', '/'])
        .replace('\\', "/")
        .to_lowercase()
}

pub(crate) fn load_json_list<T: for<'de> Deserialize<'de>>(path: &Path) -> Vec<T> {
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub(crate) fn save_json_list<T: Serialize>(path: &Path, values: &[T]) -> Result<(), AppError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| AppError::Io(format!("failed to create data directory: {err}")))?;
    }
    let raw = serde_json::to_string_pretty(values)
        .map_err(|err| AppError::Other(format!("failed to serialize data: {err}")))?;
    fs::write(path, raw).map_err(|err| AppError::Io(format!("failed to write data: {err}")))
}

pub(crate) fn collect_mcp_secrets(settings: &AppSettings) -> McpSecrets {
    settings
        .mcp_servers
        .iter()
        .filter(|server| !server.env.is_empty() || !server.headers.is_empty())
        .map(|server| {
            (
                server.id.clone(),
                McpServerSecrets {
                    env: server.env.clone(),
                    headers: server.headers.clone(),
                },
            )
        })
        .collect()
}

pub(crate) fn without_mcp_secrets(settings: &AppSettings) -> AppSettings {
    let mut public = settings.clone();
    for server in &mut public.mcp_servers {
        server.env.clear();
        server.headers.clear();
    }
    public
}

pub(crate) fn apply_mcp_secrets(settings: &mut AppSettings, secrets: &McpSecrets) {
    for server in &mut settings.mcp_servers {
        if let Some(saved) = secrets.get(&server.id) {
            server.env.clone_from(&saved.env);
            server.headers.clone_from(&saved.headers);
        }
    }
}

pub(crate) fn merge_mcp_secret_sets(target: &mut McpSecrets, source: McpSecrets) {
    for (id, source) in source {
        let entry = target.entry(id).or_default();
        entry.env.extend(source.env);
        entry.headers.extend(source.headers);
    }
}

pub(crate) fn redact_mcp_secrets(settings: &AppSettings) -> AppSettings {
    let mut redacted = settings.clone();
    for server in &mut redacted.mcp_servers {
        server
            .env
            .values_mut()
            .for_each(|value| *value = MCP_SECRET_PLACEHOLDER.to_string());
        server
            .headers
            .values_mut()
            .for_each(|value| *value = MCP_SECRET_PLACEHOLDER.to_string());
    }
    redacted
}

pub(crate) fn resolve_mcp_secret_placeholders(
    incoming: &mut AppSettings,
    current: &AppSettings,
) -> Result<(), AppError> {
    for server in &mut incoming.mcp_servers {
        let existing = current.mcp_servers.iter().find(|item| item.id == server.id);
        for (key, value) in &mut server.env {
            if value == MCP_SECRET_PLACEHOLDER {
                *value = existing
                    .and_then(|item| item.env.get(key))
                    .cloned()
                    .ok_or_else(|| {
                        format!(
                            "MCP server {} credential {key} must be re-entered",
                            server.id
                        )
                    })?;
            }
        }
        for (key, value) in &mut server.headers {
            if value == MCP_SECRET_PLACEHOLDER {
                *value = existing
                    .and_then(|item| item.headers.get(key))
                    .cloned()
                    .ok_or_else(|| {
                        format!("MCP server {} header {key} must be re-entered", server.id)
                    })?;
            }
        }
    }
    Ok(())
}

pub(crate) fn load_mcp_secrets() -> Result<McpSecrets, AppError> {
    let path = mcp_secrets_path();
    if !path.exists() {
        return Ok(McpSecrets::new());
    }
    let protected = fs::read(&path)
        .map_err(|err| AppError::Io(format!("failed to read encrypted MCP credentials: {err}")))?;
    let mut plaintext = secret_store::unprotect(&protected)?;
    let parsed = serde_json::from_slice(&plaintext)
        .map_err(|err| AppError::Other(format!("encrypted MCP credentials are invalid: {err}")));
    plaintext.fill(0);
    parsed
}

pub(crate) fn save_mcp_secrets(secrets: &McpSecrets) -> Result<(), AppError> {
    let path = mcp_secrets_path();
    if secrets.is_empty() {
        if path.exists() {
            fs::remove_file(path).map_err(|err| {
                AppError::Io(format!("failed to remove encrypted MCP credentials: {err}"))
            })?;
        }
        return Ok(());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| AppError::Io(format!("failed to create settings directory: {err}")))?;
    }
    let mut plaintext = serde_json::to_vec(secrets)
        .map_err(|err| AppError::Other(format!("failed to serialize MCP credentials: {err}")))?;
    let protected = secret_store::protect(&plaintext);
    plaintext.fill(0);
    fs::write(&path, protected?)
        .map_err(|err| AppError::Io(format!("failed to write encrypted MCP credentials: {err}")))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).map_err(|err| {
            AppError::Io(format!(
                "failed to restrict MCP credential permissions: {err}"
            ))
        })?;
    }
    Ok(())
}

pub(crate) fn write_public_settings(settings: &AppSettings) -> Result<(), AppError> {
    let path = settings_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| AppError::Io(format!("failed to create settings directory: {err}")))?;
    }
    let raw = serde_json::to_string_pretty(&without_mcp_secrets(settings))
        .map_err(|err| AppError::Other(format!("failed to serialize settings: {err}")))?;
    fs::write(path, raw).map_err(|err| AppError::Io(format!("failed to write settings: {err}")))
}

// Earlier releases used one preference for both successful and interrupted tasks.
// Only inherit it when the user has never chosen a separate interruption setting.
fn decode_saved_settings(raw: &str) -> serde_json::Result<AppSettings> {
    let mut value: serde_json::Value = serde_json::from_str(raw)?;
    if let Some(fields) = value.as_object_mut() {
        if let Some(enabled) = fields.get("notifyOnCompletion").and_then(|v| v.as_bool()) {
            fields
                .entry("notifyOnInterrupt")
                .or_insert(serde_json::Value::Bool(enabled));
        }
    }
    serde_json::from_value(value)
}

pub(crate) fn load_settings() -> AppSettings {
    let mut settings: AppSettings = fs::read_to_string(settings_path())
        .ok()
        .and_then(|raw| decode_saved_settings(&raw).ok())
        .unwrap_or_default();
    let legacy_secrets = collect_mcp_secrets(&settings);
    let mut secrets = match load_mcp_secrets() {
        Ok(secrets) => secrets,
        Err(err) => {
            log_line!("Qianji could not load protected MCP credentials: {err}");
            McpSecrets::new()
        }
    };
    merge_mcp_secret_sets(&mut secrets, legacy_secrets.clone());
    settings = without_mcp_secrets(&settings);
    apply_mcp_secrets(&mut settings, &secrets);

    let mut typography_migrated = false;
    if settings.ui_font.trim() == LEGACY_UI_FONT {
        settings.ui_font = CODEX_UI_FONT.to_string();
        typography_migrated = true;
    }
    if settings.code_font.trim() == LEGACY_CODE_FONT {
        settings.code_font = CODEX_CODE_FONT.to_string();
        typography_migrated = true;
    }

    if !legacy_secrets.is_empty() {
        match save_mcp_secrets(&secrets) {
            Ok(()) => {
                if let Err(err) = write_public_settings(&settings) {
                    log_line!(
                        "Qianji could not remove migrated MCP credentials from settings: {err}"
                    );
                }
            }
            Err(err) => log_line!("Qianji could not migrate MCP credentials: {err}"),
        }
    }
    if typography_migrated {
        if let Err(err) = write_public_settings(&settings) {
            log_line!("Qianji could not migrate Codex typography defaults: {err}");
        }
    }
    let _ = fs::remove_file(app_config_dir().join("mcp-servers.json"));
    settings
}

pub(crate) fn save_settings(settings: &AppSettings) -> Result<(), AppError> {
    save_mcp_secrets(&collect_mcp_secrets(settings))?;
    write_public_settings(settings)?;
    let _ = fs::remove_file(app_config_dir().join("mcp-servers.json"));
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::time::{SystemTime, UNIX_EPOCH};

    use super::*;
    use crate::config::McpServerConfig;

    #[test]
    fn mcp_credentials_are_separated_redacted_and_restored() {
        let mut settings = AppSettings::default();
        settings.mcp_servers.push(McpServerConfig {
            id: "private-server".to_string(),
            env: HashMap::from([("API_TOKEN".to_string(), "env-secret".to_string())]),
            headers: HashMap::from([(
                "Authorization".to_string(),
                "Bearer header-secret".to_string(),
            )]),
            ..Default::default()
        });

        let secrets = collect_mcp_secrets(&settings);
        let public = without_mcp_secrets(&settings);
        assert!(public.mcp_servers[0].env.is_empty());
        assert!(public.mcp_servers[0].headers.is_empty());

        let redacted = redact_mcp_secrets(&settings);
        assert_eq!(
            redacted.mcp_servers[0].env["API_TOKEN"],
            MCP_SECRET_PLACEHOLDER
        );
        assert_eq!(
            redacted.mcp_servers[0].headers["Authorization"],
            MCP_SECRET_PLACEHOLDER
        );

        let mut restored = public;
        apply_mcp_secrets(&mut restored, &secrets);
        assert_eq!(restored.mcp_servers[0].env["API_TOKEN"], "env-secret");
        assert_eq!(
            restored.mcp_servers[0].headers["Authorization"],
            "Bearer header-secret"
        );
    }

    #[test]
    fn mcp_secret_placeholders_keep_existing_values() {
        let mut current = AppSettings::default();
        current.mcp_servers.push(McpServerConfig {
            id: "server".to_string(),
            env: HashMap::from([("TOKEN".to_string(), "existing-secret".to_string())]),
            ..Default::default()
        });
        let mut incoming = redact_mcp_secrets(&current);
        resolve_mcp_secret_placeholders(&mut incoming, &current)
            .expect("placeholder should resolve from current settings");
        assert_eq!(incoming.mcp_servers[0].env["TOKEN"], "existing-secret");
    }

    #[test]
    fn migrates_legacy_directory_once_without_deleting_source() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let root = std::env::temp_dir().join(format!(
            "qianji-migrate-test-{}-{stamp}",
            std::process::id()
        ));
        let legacy = root.join(".pid");
        let target = root.join(".qianji");
        fs::create_dir_all(legacy.join("sessions/2026-11")).expect("create legacy tree");
        fs::write(legacy.join("providers.json"), r#"{"providers":[]}"#).expect("write providers");
        fs::write(legacy.join("sessions/2026-11/s1.jsonl"), "{}\n").expect("write session");

        migrate_legacy_dir_if_needed(&legacy, &target);
        assert!(target.join("providers.json").is_file());
        assert!(target.join("sessions/2026-11/s1.jsonl").is_file());
        assert!(legacy.join("providers.json").is_file());

        fs::write(legacy.join("providers.json"), "changed").expect("modify legacy");
        migrate_legacy_dir_if_needed(&legacy, &target);
        assert_eq!(
            fs::read_to_string(target.join("providers.json")).expect("read target"),
            r#"{"providers":[]}"#
        );

        fs::remove_dir_all(root).expect("cleanup temp dir");
    }
}

#[cfg(test)]
mod notification_preferences {
    use super::decode_saved_settings;

    #[test]
    fn respects_legacy_opt_out_and_explicit_overrides() {
        for (raw, expected) in [
            ("{}", true),
            (r#"{"notifyOnCompletion":false}"#, false),
            (r#"{"notifyOnCompletion":true}"#, true),
            (
                r#"{"notifyOnCompletion":false,"notifyOnInterrupt":true}"#,
                true,
            ),
            (
                r#"{"notifyOnCompletion":true,"notifyOnInterrupt":false}"#,
                false,
            ),
        ] {
            let loaded = decode_saved_settings(raw).unwrap();
            assert_eq!(loaded.notify_on_interrupt, expected);
            let saved = serde_json::to_string(&loaded).unwrap();
            let again = decode_saved_settings(&saved).unwrap();
            assert_eq!(again.notify_on_interrupt, expected);
        }
    }
}
