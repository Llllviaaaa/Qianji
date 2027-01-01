//! Persisted configuration schema and defaults: `AppSettings`, project records,
//! and re-exports of config storage & secret separation helpers.

mod storage;

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

pub(crate) use storage::{
    app_config_dir, load_json_list, load_settings, migrate_legacy_dir_if_needed,
    normalize_path_key, projects_path, redact_mcp_secrets, resolve_mcp_secret_placeholders,
    save_json_list, save_settings, without_mcp_secrets,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct AppSettings {
    pub(crate) provider: String,
    pub(crate) model: String,
    #[serde(alias = "thinking_level")]
    pub(crate) thinking_level: String,
    #[serde(default, alias = "custom_thinking_levels")]
    pub(crate) custom_thinking_levels: Vec<String>,
    #[serde(default, alias = "model_thinking_levels")]
    pub(crate) model_thinking_levels: HashMap<String, String>,
    #[serde(default, alias = "model_custom_thinking_levels")]
    pub(crate) model_custom_thinking_levels: HashMap<String, Vec<String>>,
    /// `provider/model` keys the user hid from the composer model picker.
    pub(crate) hidden_models: Vec<String>,
    /// Settings presentation mode: "page" (full-window page) or "modal" (floating dialog).
    #[serde(
        alias = "settings_display_mode",
        default = "default_settings_display_mode"
    )]
    pub(crate) settings_display_mode: String,
    pub(crate) agent_mode: String,
    #[serde(alias = "permission_mode")]
    pub(crate) permission_mode: String,
    /// When true, shell/bash/exec always requires confirmation (unless full-access).
    pub(crate) always_confirm_shell: bool,
    /// When true, writes outside the workspace root are blocked without a confirm dialog.
    pub(crate) block_write_outside_workspace: bool,
    /// Newline- or comma-separated command prefixes that skip shell confirmation under ask/workspace-write.
    pub(crate) shell_allow_prefixes: String,
    #[serde(default)]
    pub(crate) sandbox_enabled: bool,
    pub(crate) tool_rules: Vec<ToolPermissionRule>,
    /// Default new-task environment: "local" or "worktree".
    pub(crate) default_task_environment: String,
    /// Optional custom default workspace directory; falls back to `<appConfigDir>/quick-chat` when empty.
    #[serde(default, alias = "default_workspace")]
    pub(crate) default_workspace: String,
    #[serde(alias = "show_thinking")]
    pub(crate) show_thinking: bool,
    #[serde(alias = "transcript_density", default = "default_transcript_density")]
    pub(crate) transcript_density: String,
    #[serde(alias = "auto_connect")]
    pub(crate) auto_connect: bool,
    pub(crate) follow_up_behavior: String,
    pub(crate) require_ctrl_enter: bool,
    #[serde(default = "default_desktop_update_mode")]
    pub(crate) desktop_update_mode: String,
    pub(crate) prevent_sleep: bool,
    pub(crate) language: String,
    pub(crate) default_file_opener: String,
    pub(crate) terminal_shell: String,
    #[serde(default)]
    pub(crate) terminal_shell_args: String,
    pub(crate) terminal_output: String,
    pub(crate) notifications_enabled: bool,
    pub(crate) notify_on_completion: bool,
    pub(crate) notify_on_approval: bool,
    pub(crate) notify_only_when_unfocused: bool,
    #[serde(default)]
    pub(crate) notify_show_task_name: bool,
    #[serde(default)]
    pub(crate) notify_approval_sound: bool,
    #[serde(default = "default_true")]
    pub(crate) notify_on_interrupt: bool,
    #[serde(default = "default_true")]
    pub(crate) show_context_usage: bool,
    #[serde(default)]
    pub(crate) quick_task_model: String,
    pub(crate) theme: String,
    pub(crate) pet_enabled: bool,
    pub(crate) pet_character: String,
    pub(crate) pet_size: u16,
    pub(crate) accent_color: String,
    pub(crate) background_color: String,
    pub(crate) foreground_color: String,
    pub(crate) ui_font: String,
    pub(crate) code_font: String,
    pub(crate) ui_scale: u16,
    /// Transcript body size in px (DSH's content font size); rows and line heights follow it.
    pub(crate) message_font_size: u16,
    pub(crate) personality: String,
    pub(crate) custom_instructions: String,
    pub(crate) suggested_prompts: bool,
    pub(crate) memory_enabled: bool,
    #[serde(default = "default_true")]
    pub(crate) project_memory_enabled: bool,
    pub(crate) plan_tracking_enabled: bool,
    #[serde(default = "default_true", alias = "intelligent_ui_enabled")]
    pub(crate) intelligent_ui_enabled: bool,
    pub(crate) hooks_enabled: bool,
    pub(crate) hooks_inherit_environment: bool,
    pub(crate) hooks: Vec<DesktopHookConfig>,
    pub(crate) subagents_enabled: bool,
    pub(crate) subagent_max_concurrency: u8,
    pub(crate) browser_enabled: bool,
    pub(crate) browser_headless: bool,
    pub(crate) browser_profile_mode: String,
    pub(crate) browser_confirm_actions: bool,
    pub(crate) browser_executable: String,
    pub(crate) computer_enabled: bool,
    pub(crate) computer_confirm_actions: bool,
    #[serde(default)]
    pub(crate) computer_allow_physical_input: bool,
    pub(crate) mcp_enabled: bool,
    pub(crate) mcp_confirm_tools: bool,
    pub(crate) mcp_servers: Vec<McpServerConfig>,
    pub(crate) review_delivery: String,
    pub(crate) branch_prefix: String,
    pub(crate) allow_force_push: bool,
    pub(crate) commit_message_instructions: String,
    pub(crate) pull_request_instructions: String,
    pub(crate) log_level: String,
    pub(crate) shortcut_new_chat: String,
    pub(crate) shortcut_settings: String,
    pub(crate) shortcut_terminal: String,
    pub(crate) shortcut_changes: String,
    pub(crate) shortcut_toggle_sidebar: String,
    pub(crate) shortcut_toggle_shell_mode: String,
    pub(crate) ui_shell_mode: String,
    pub(crate) bot_display_name: String,
    pub(crate) bot_avatar_preset: String,
    pub(crate) bot_right_panel_open: bool,
    pub(crate) bot_heartbeat_enabled: bool,
    pub(crate) bot_heartbeat_interval_minutes: u16,
    pub(crate) bot_server_mode: String,
    pub(crate) bot_local_cpu_cores: u8,
    pub(crate) bot_local_memory_gb: u16,
    pub(crate) bot_local_disk_gb: u16,
    pub(crate) bot_auto_sleep_idle: bool,
    pub(crate) bot_remote_host: String,
    pub(crate) bot_remote_port: u16,
    pub(crate) bot_remote_user: String,
    pub(crate) bot_remote_work_dir: String,
    #[serde(default)]
    pub(crate) bot_workspace_dir: String,
    #[serde(default)]
    pub(crate) default_bot_id: String,
    #[serde(default = "default_true")]
    pub(crate) show_bot_name: bool,
    #[serde(default)]
    pub(crate) bot_storage_dir: String,
    pub(crate) close_to_tray_in_bot_mode: bool,
    pub(crate) archived_sessions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct McpServerConfig {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) enabled: bool,
    pub(crate) transport: String,
    pub(crate) command: String,
    pub(crate) args: Vec<String>,
    pub(crate) cwd: String,
    pub(crate) env: HashMap<String, String>,
    pub(crate) inherit_environment: bool,
    pub(crate) url: String,
    pub(crate) headers: HashMap<String, String>,
    pub(crate) trusted_read_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct DesktopHookConfig {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) enabled: bool,
    pub(crate) event: String,
    pub(crate) command: String,
    pub(crate) timeout_seconds: u16,
    pub(crate) blocking: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct ToolPermissionRule {
    pub(crate) id: String,
    pub(crate) enabled: bool,
    pub(crate) tool_pattern: String,
    pub(crate) action: String,
    pub(crate) command_prefix: String,
    pub(crate) path_prefix: String,
}

impl Default for ToolPermissionRule {
    fn default() -> Self {
        Self {
            id: String::new(),
            enabled: true,
            tool_pattern: "*".to_string(),
            action: "confirm".to_string(),
            command_prefix: String::new(),
            path_prefix: String::new(),
        }
    }
}

impl Default for DesktopHookConfig {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            enabled: true,
            event: "agent_settled".to_string(),
            command: String::new(),
            timeout_seconds: 30,
            blocking: false,
        }
    }
}

pub(crate) const CODEX_UI_FONT: &str =
    "-apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif";

pub(crate) const CODEX_CODE_FONT: &str =
    "ui-monospace, \"SFMono-Regular\", \"SF Mono\", Menlo, Consolas, \"Liberation Mono\", monospace";

pub(crate) const LEGACY_UI_FONT: &str = "Inter, Segoe UI, system-ui, sans-serif";

pub(crate) const LEGACY_CODE_FONT: &str = "JetBrains Mono, Consolas, monospace";

impl Default for McpServerConfig {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            enabled: true,
            transport: "stdio".to_string(),
            command: String::new(),
            args: Vec::new(),
            cwd: String::new(),
            env: HashMap::new(),
            inherit_environment: false,
            url: String::new(),
            headers: HashMap::new(),
            trusted_read_only: false,
        }
    }
}

fn default_desktop_update_mode() -> String {
    "auto".to_owned()
}

pub(crate) fn default_transcript_density() -> String {
    "normal".to_string()
}

pub(crate) fn default_settings_display_mode() -> String {
    "page".to_string()
}

pub(crate) fn default_true() -> bool {
    true
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            provider: String::new(),
            model: String::new(),
            thinking_level: "medium".to_string(),
            custom_thinking_levels: Vec::new(),
            model_thinking_levels: HashMap::new(),
            model_custom_thinking_levels: HashMap::new(),
            hidden_models: Vec::new(),
            settings_display_mode: "page".to_string(),
            agent_mode: "agent".to_string(),
            permission_mode: "ask".to_string(),
            always_confirm_shell: true,
            block_write_outside_workspace: true,
            shell_allow_prefixes: String::new(),
            sandbox_enabled: false,
            tool_rules: Vec::new(),
            default_task_environment: "local".to_string(),
            default_workspace: String::new(),
            show_thinking: true,
            transcript_density: "normal".to_string(),
            auto_connect: false,
            follow_up_behavior: "steer".to_string(),
            require_ctrl_enter: false,
            desktop_update_mode: default_desktop_update_mode(),
            prevent_sleep: true,
            language: "zh-CN".to_string(),
            default_file_opener: "system".to_string(),
            terminal_shell: "PowerShell".to_string(),
            terminal_shell_args: String::new(),
            terminal_output: "summary".to_string(),
            notifications_enabled: true,
            notify_on_completion: true,
            notify_on_approval: true,
            notify_only_when_unfocused: true,
            notify_show_task_name: false,
            notify_approval_sound: false,
            notify_on_interrupt: true,
            show_context_usage: true,
            quick_task_model: String::new(),
            theme: "light".to_string(),
            pet_enabled: false,
            pet_character: "cat".to_string(),
            pet_size: 96,
            accent_color: "#006ee4".to_string(),
            background_color: "#fcfcfc".to_string(),
            foreground_color: "#111112".to_string(),
            ui_font: CODEX_UI_FONT.to_string(),
            code_font: CODEX_CODE_FONT.to_string(),
            ui_scale: 100,
            message_font_size: 15,
            personality: "pragmatic".to_string(),
            custom_instructions: String::new(),
            suggested_prompts: false,
            memory_enabled: true,
            project_memory_enabled: true,
            plan_tracking_enabled: true,
            intelligent_ui_enabled: true,
            hooks_enabled: false,
            hooks_inherit_environment: false,
            hooks: Vec::new(),
            subagents_enabled: true,
            subagent_max_concurrency: 3,
            browser_enabled: true,
            browser_headless: true,
            browser_profile_mode: "temporary".to_string(),
            browser_confirm_actions: true,
            browser_executable: String::new(),
            computer_enabled: true,
            computer_confirm_actions: true,
            computer_allow_physical_input: false,
            mcp_enabled: true,
            mcp_confirm_tools: true,
            mcp_servers: Vec::new(),
            review_delivery: "inline".to_string(),
            branch_prefix: "qianji/".to_string(),
            allow_force_push: false,
            commit_message_instructions: String::new(),
            pull_request_instructions: String::new(),
            log_level: "info".to_string(),
            shortcut_new_chat: "Ctrl+Shift+N".to_string(),
            shortcut_settings: "Ctrl+,".to_string(),
            shortcut_terminal: "Ctrl+Shift+T".to_string(),
            shortcut_changes: "Ctrl+Shift+G".to_string(),
            shortcut_toggle_sidebar: "Ctrl+B".to_string(),
            shortcut_toggle_shell_mode: "Ctrl+Shift+M".to_string(),
            ui_shell_mode: "agent".to_string(),
            bot_display_name: "千机".to_string(),
            bot_avatar_preset: "comet".to_string(),
            bot_right_panel_open: true,
            bot_heartbeat_enabled: true,
            bot_heartbeat_interval_minutes: 30,
            bot_server_mode: "local".to_string(),
            bot_local_cpu_cores: 2,
            bot_local_memory_gb: 4,
            bot_local_disk_gb: 32,
            bot_auto_sleep_idle: true,
            bot_remote_host: String::new(),
            bot_remote_port: 22,
            bot_remote_user: String::new(),
            bot_remote_work_dir: "~/.qianji-vm".to_string(),
            bot_workspace_dir: String::new(),
            default_bot_id: String::new(),
            show_bot_name: true,
            bot_storage_dir: String::new(),
            close_to_tray_in_bot_mode: true,
            archived_sessions: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct McpServerSecrets {
    pub(crate) env: HashMap<String, String>,
    pub(crate) headers: HashMap<String, String>,
}

pub(crate) type McpSecrets = HashMap<String, McpServerSecrets>;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct ProjectConfig {
    pub(crate) path: String,
    pub(crate) name: String,
    pub(crate) pinned: bool,
    pub(crate) hidden: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn physical_input_is_opt_in_for_legacy_settings() {
        let mut settings: AppSettings =
            serde_json::from_str(r#"{"computerConfirmActions":false}"#).unwrap();
        assert!(!settings.computer_allow_physical_input);
        assert!(settings.browser_headless);
        settings.computer_allow_physical_input = true;
        let saved = serde_json::to_value(settings).unwrap();
        assert_eq!(saved["computerAllowPhysicalInput"], true);
        let loaded: AppSettings = serde_json::from_value(saved).unwrap();
        assert!(loaded.computer_allow_physical_input);
    }

    #[test]
    fn permission_rule_env_flags_roundtrip_defaults() {
        let settings = AppSettings::default();
        assert!(settings.always_confirm_shell);
        assert!(settings.block_write_outside_workspace);
        assert!(settings.shell_allow_prefixes.is_empty());
        assert_eq!(settings.default_task_environment, "local");
        assert_eq!(settings.browser_profile_mode, "temporary");
    }
}
