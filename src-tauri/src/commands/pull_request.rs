//! GitHub pull requests through `gh`, and managed git worktrees.

mod gh_cli;
pub(crate) mod worktrees;

use std::path::PathBuf;

use tauri::State;

use crate::commands::commit::git_default_branch;
use crate::commands::git::run_git;
use crate::error::AppError;
use crate::AppState;
use gh_cli::{
    build_pull_request_prompt, github_cli_command, parse_created_pr_url,
    parse_pull_request_detail_json, truncate_pr_prompt, PullRequestCollection, PullRequestCreated,
    PullRequestDetail, PullRequestDraftContext, PullRequestInfo, PR_DIFF_LIMIT,
};

#[tauri::command(async)]
pub(crate) fn list_pull_requests(cwd: String) -> Result<PullRequestCollection, AppError> {
    let cwd_path = PathBuf::from(&cwd);
    let repository_root = run_git(&cwd_path, &["rev-parse", "--show-toplevel"])?;
    let repository_root = PathBuf::from(repository_root.trim());
    let repository = repository_root
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("repository")
        .to_string();
    let remote_url = run_git(&repository_root, &["remote", "get-url", "origin"])
        .unwrap_or_default()
        .trim()
        .to_string();
    let output = github_cli_command()
        .args([
            "pr",
            "list",
            "--state",
            "open",
            "--limit",
            "50",
            "--json",
            "number,title,state,isDraft,headRefName,baseRefName,updatedAt,url,author,reviewDecision",
        ])
        .current_dir(&repository_root)
        .output()
        .map_err(|err| AppError::Git(format!("无法启动 GitHub CLI（gh）：{err}")))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(AppError::Git(if stderr.is_empty() {
            "GitHub CLI 未登录或当前仓库没有可访问的远程仓库".to_string()
        } else {
            stderr
        }));
    }
    let raw: serde_json::Value = serde_json::from_slice(&output.stdout)
        .map_err(|err| AppError::Git(format!("failed to parse GitHub pull requests: {err}")))?;
    let items = raw
        .as_array()
        .into_iter()
        .flatten()
        .map(|item| PullRequestInfo {
            number: item
                .get("number")
                .and_then(|value| value.as_u64())
                .unwrap_or(0),
            title: item
                .get("title")
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .to_string(),
            state: item
                .get("state")
                .and_then(|value| value.as_str())
                .unwrap_or("OPEN")
                .to_string(),
            is_draft: item
                .get("isDraft")
                .and_then(|value| value.as_bool())
                .unwrap_or(false),
            head_ref_name: item
                .get("headRefName")
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .to_string(),
            base_ref_name: item
                .get("baseRefName")
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .to_string(),
            updated_at: item
                .get("updatedAt")
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .to_string(),
            url: item
                .get("url")
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .to_string(),
            author: item
                .pointer("/author/login")
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .to_string(),
            review_decision: item
                .get("reviewDecision")
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .to_string(),
        })
        .collect();
    Ok(PullRequestCollection {
        repository,
        remote_url,
        items,
    })
}

#[tauri::command(async)]
pub(crate) fn checkout_pull_request(cwd: String, number: u64) -> Result<(), AppError> {
    let cwd_path = PathBuf::from(cwd);
    let output = github_cli_command()
        .args(["pr", "checkout", &number.to_string()])
        .current_dir(cwd_path)
        .output()
        .map_err(|err| AppError::Git(format!("无法启动 GitHub CLI（gh）：{err}")))?;
    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(if stderr.is_empty() {
            AppError::Git("检出拉取请求失败".to_string())
        } else {
            AppError::Git(stderr)
        })
    }
}

#[tauri::command(async)]
pub(crate) fn pull_request_draft_prompt(
    state: State<'_, AppState>,
    cwd: String,
    base: Option<String>,
) -> Result<PullRequestDraftContext, AppError> {
    let cwd_path = PathBuf::from(&cwd);
    let repository_root =
        PathBuf::from(run_git(&cwd_path, &["rev-parse", "--show-toplevel"])?.trim());
    let head_branch = run_git(&repository_root, &["rev-parse", "--abbrev-ref", "HEAD"])?
        .trim()
        .to_string();
    if head_branch == "HEAD" {
        return Err(AppError::InvalidInput(
            "当前不在任何分支上（分离的 HEAD）。先切换到一个分支再起草拉取请求。".to_string(),
        ));
    }
    let repo_cwd = repository_root.to_string_lossy().to_string();
    let base_branch = base
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .or_else(|| git_default_branch(repo_cwd).ok().flatten())
        .unwrap_or_else(|| "main".to_string());

    let origin_ref = format!("origin/{base_branch}");
    let compare_ref = if run_git(
        &repository_root,
        &["rev-parse", "--verify", "--quiet", &origin_ref],
    )
    .is_ok()
    {
        Some(origin_ref)
    } else if run_git(
        &repository_root,
        &["rev-parse", "--verify", "--quiet", &base_branch],
    )
    .is_ok()
    {
        Some(base_branch.clone())
    } else {
        None
    };

    let (commits_log, commit_count, raw_diff) = if let Some(target_ref) = compare_ref {
        let range = format!("{target_ref}..HEAD");
        let log_out = run_git(
            &repository_root,
            &["log", "--reverse", "--format=- %s (%h)", &range],
        )
        .unwrap_or_default();
        let count = log_out
            .lines()
            .filter(|line| !line.trim().is_empty())
            .count();
        let stat = run_git(
            &repository_root,
            &[
                "diff",
                "--no-ext-diff",
                "--stat",
                &format!("{target_ref}...HEAD"),
            ],
        )
        .unwrap_or_default();
        let patch = run_git(
            &repository_root,
            &[
                "diff",
                "--no-ext-diff",
                "--unified=2",
                &format!("{target_ref}...HEAD"),
            ],
        )
        .unwrap_or_default();
        let combined = if patch.trim().is_empty() {
            // Fall back to working tree / HEAD~1 when on same commit as base
            let wt_stat = run_git(
                &repository_root,
                &["diff", "--no-ext-diff", "--stat", "HEAD"],
            )
            .unwrap_or_default();
            let wt_patch = run_git(
                &repository_root,
                &["diff", "--no-ext-diff", "--unified=2", "HEAD"],
            )
            .unwrap_or_default();
            format!("{wt_stat}\n{wt_patch}")
        } else {
            format!("{stat}\n{patch}")
        };
        (log_out, count, combined)
    } else {
        let log_out = run_git(
            &repository_root,
            &["log", "-5", "--reverse", "--format=- %s (%h)"],
        )
        .unwrap_or_default();
        let count = log_out
            .lines()
            .filter(|line| !line.trim().is_empty())
            .count();
        let patch = run_git(&repository_root, &["show", "--stat", "--unified=2", "HEAD"])
            .unwrap_or_default();
        (log_out, count, patch)
    };

    let diff_text = truncate_pr_prompt(raw_diff, PR_DIFF_LIMIT);
    let instructions = state
        .settings
        .lock()
        .map_err(|_| AppError::Locked("state lock poisoned".to_string()))?
        .pull_request_instructions
        .clone();

    let prompt = build_pull_request_prompt(
        &head_branch,
        &base_branch,
        &commits_log,
        &diff_text,
        &instructions,
    );
    Ok(PullRequestDraftContext {
        head_branch,
        base_branch,
        commit_count,
        prompt,
    })
}

#[tauri::command(async)]
pub(crate) fn create_pull_request(
    cwd: String,
    title: String,
    body: String,
    base: Option<String>,
    draft: bool,
) -> Result<PullRequestCreated, AppError> {
    let trimmed_title = title.trim();
    if trimmed_title.is_empty() {
        return Err(AppError::InvalidInput("拉取请求标题不能为空".to_string()));
    }
    let cwd_path = PathBuf::from(&cwd);
    let repository_root =
        PathBuf::from(run_git(&cwd_path, &["rev-parse", "--show-toplevel"])?.trim());
    let head_ref_name = run_git(&repository_root, &["rev-parse", "--abbrev-ref", "HEAD"])?
        .trim()
        .to_string();
    if head_ref_name == "HEAD" {
        return Err(AppError::InvalidInput(
            "当前不在任何分支上（分离的 HEAD）。先切换到一个分支再创建拉取请求。".to_string(),
        ));
    }
    let repo_cwd = repository_root.to_string_lossy().to_string();
    let base_ref_name = base
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .or_else(|| git_default_branch(repo_cwd).ok().flatten())
        .unwrap_or_else(|| "main".to_string());

    let mut command = github_cli_command();
    command.args([
        "pr",
        "create",
        "--title",
        trimmed_title,
        "--body",
        body.trim(),
        "--base",
        &base_ref_name,
    ]);
    if draft {
        command.arg("--draft");
    }
    let output = command
        .current_dir(&repository_root)
        .output()
        .map_err(|err| AppError::Git(format!("无法启动 GitHub CLI（gh）：{err}")))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(AppError::Git(if detail.is_empty() {
            "创建拉取请求失败，请确认当前分支已推送且 GitHub CLI 已登录".to_string()
        } else {
            detail
        }));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let (url, number) = parse_created_pr_url(&stdout);
    Ok(PullRequestCreated {
        url,
        number,
        head_ref_name,
        base_ref_name,
        is_draft: draft,
    })
}

#[tauri::command(async)]
pub(crate) fn get_pull_request_detail(
    cwd: String,
    number: u64,
) -> Result<PullRequestDetail, AppError> {
    let cwd_path = PathBuf::from(&cwd);
    let repository_root =
        PathBuf::from(run_git(&cwd_path, &["rev-parse", "--show-toplevel"])?.trim());
    let output = github_cli_command()
        .args([
            "pr",
            "view",
            &number.to_string(),
            "--json",
            "number,title,body,url,state,isDraft,baseRefName,headRefName,author,reviewDecision,comments,reviews,statusCheckRollup",
        ])
        .current_dir(&repository_root)
        .output()
        .map_err(|err| AppError::Git(format!("无法启动 GitHub CLI（gh）：{err}")))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(AppError::Git(if stderr.is_empty() {
            format!("无法读取拉取请求 #{number} 的详情")
        } else {
            stderr
        }));
    }
    parse_pull_request_detail_json(&output.stdout)
}
