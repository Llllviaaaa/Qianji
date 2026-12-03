//! Drafting the commit-message prompt from staged or selected changes.

use std::fs;
use std::path::Path;

use tauri::State;

use super::workspace_root;
use crate::commands::git::run_git;
use crate::error::AppError;
use crate::AppState;

/// Enough of the diff to summarize it without sending a whole refactor.
const MESSAGE_DIFF_LIMIT: usize = 48 * 1024;
const UNTRACKED_PREVIEW_LIMIT: usize = 4 * 1024;

/// The prompt for drafting a commit message for what `git_commit` would commit
/// with the same arguments: the rules, the recent subjects and the diff. The
/// frontend sends it to the Harness Host's `llm.complete` (P6a).
#[tauri::command(async)]
pub(crate) fn git_commit_message_prompt(
    state: State<'_, AppState>,
    cwd: String,
    paths: Option<Vec<String>>,
) -> Result<String, AppError> {
    let root = workspace_root(&cwd)?;
    let changes = describe_changes(&root, paths.as_deref())?;
    if changes.trim().is_empty() {
        return Err(AppError::InvalidInput("没有可以描述的改动".to_string()));
    }
    let recent = run_git(&root, &["log", "-8", "--format=%s"]).unwrap_or_default();
    // Settings → Git 与工程 → 提交消息: the user's own rules for the message.
    let instructions = state
        .settings
        .lock()
        .map_err(|_| AppError::Locked("state lock poisoned".to_string()))?
        .commit_message_instructions
        .trim()
        .to_string();
    Ok(commit_message_input(&recent, &changes, &instructions))
}

/// The diff (and new files' contents) of what the commit would contain.
fn describe_changes(root: &Path, paths: Option<&[String]>) -> Result<String, AppError> {
    let mut text = String::new();
    match paths {
        None => {
            text.push_str(&run_git(
                root,
                &["diff", "--cached", "--no-ext-diff", "--stat"],
            )?);
            text.push('\n');
            text.push_str(&run_git(
                root,
                &["diff", "--cached", "--no-ext-diff", "--unified=2"],
            )?);
        }
        Some(paths) => {
            let with_paths = |leading: &[&str]| {
                let mut args = leading.to_vec();
                args.push("--");
                args.extend(paths.iter().map(String::as_str));
                run_git(root, &args)
            };
            text.push_str(&with_paths(&["diff", "--no-ext-diff", "--stat"])?);
            text.push('\n');
            text.push_str(&with_paths(&["diff", "--no-ext-diff", "--unified=2"])?);
            let untracked = with_paths(&["ls-files", "--others", "--exclude-standard"])?;
            for path in untracked.lines().filter(|line| !line.trim().is_empty()) {
                text.push_str(&format!("\n新文件 {path}\n"));
                text.push_str(&preview_new_file(&root.join(path)));
            }
        }
    }
    Ok(truncate_for_prompt(text, MESSAGE_DIFF_LIMIT))
}

fn preview_new_file(path: &Path) -> String {
    let Ok(bytes) = fs::read(path) else {
        return "（无法读取）\n".to_string();
    };
    if bytes.iter().take(8 * 1024).any(|byte| *byte == 0) {
        return "（二进制文件）\n".to_string();
    }
    let text = String::from_utf8_lossy(&bytes);
    let mut preview = truncate_for_prompt(text.into_owned(), UNTRACKED_PREVIEW_LIMIT);
    if !preview.ends_with('\n') {
        preview.push('\n');
    }
    preview
}

fn truncate_for_prompt(mut text: String, limit: usize) -> String {
    if text.len() <= limit {
        return text;
    }
    let mut cut = limit;
    while !text.is_char_boundary(cut) {
        cut -= 1;
    }
    text.truncate(cut);
    text.push_str("\n…（后面的内容过长，已省略）\n");
    text
}

fn commit_message_input(recent_subjects: &str, changes: &str, instructions: &str) -> String {
    let recent = recent_subjects
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(|line| format!("  {line}"))
        .collect::<Vec<_>>();
    let style = if recent.is_empty() {
        "- 这个仓库还没有提交历史：使用 Conventional Commits 格式，例如 \"fix: …\"。".to_string()
    } else {
        format!(
            "- 沿用这个仓库最近提交的语言和格式：\n{}",
            recent.join("\n")
        )
    };
    // The user's instructions follow the defaults, so where the two differ theirs read last and win.
    let extra = if instructions.is_empty() {
        String::new()
    } else {
        format!("\n## 用户的额外要求\n\n{instructions}\n")
    };
    format!(
        "为下面的 Git 改动写一条提交说明。\n\
         - 第一行是摘要，不超过 72 个字符，说清楚改了什么。\n\
         - 改动不止一处时，空一行后用几行正文说明改了什么、为什么改。\n\
         - 只输出提交说明本身：不要解释，不要加引号或代码块。\n\
         {style}\n{extra}\n\
         ## 改动\n\n{changes}\n\n"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adds_the_users_commit_instructions_only_when_set() {
        let plain = commit_message_input("fix: a", "diff", "");
        assert!(!plain.contains("额外要求"));
        let with_rules = commit_message_input("fix: a", "diff", "用英文写，正文引用工单号");
        assert!(with_rules.contains("## 用户的额外要求\n\n用英文写，正文引用工单号"));
        // The changes still close the prompt, after the instructions.
        assert!(with_rules.find("额外要求").unwrap() < with_rules.find("## 改动").unwrap());
    }

    #[test]
    fn keeps_the_prompt_within_its_limit_on_a_char_boundary() {
        let text = truncate_for_prompt("改".repeat(100), 10);
        assert!(text.starts_with("改改改"));
        assert!(text.contains("已省略"));
    }
}
