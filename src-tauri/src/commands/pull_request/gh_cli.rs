//! GitHub CLI (`gh`) command builder, PR payload models, JSON parsers, and prompt builder.

#[cfg(windows)]
use std::path::PathBuf;
use std::process::Command;

use serde::Serialize;

use crate::error::AppError;
use crate::platform::hidden_command;
#[cfg(windows)]
use crate::platform::resolve_windows_executable;

pub(super) const PR_DIFF_LIMIT: usize = 48 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PullRequestInfo {
    pub(crate) number: u64,
    pub(crate) title: String,
    pub(crate) state: String,
    pub(crate) is_draft: bool,
    pub(crate) head_ref_name: String,
    pub(crate) base_ref_name: String,
    pub(crate) updated_at: String,
    pub(crate) url: String,
    pub(crate) author: String,
    pub(crate) review_decision: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PullRequestCollection {
    pub(crate) repository: String,
    pub(crate) remote_url: String,
    pub(crate) items: Vec<PullRequestInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PullRequestDraftContext {
    pub(crate) head_branch: String,
    pub(crate) base_branch: String,
    pub(crate) commit_count: usize,
    pub(crate) prompt: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PullRequestCreated {
    pub(crate) url: String,
    pub(crate) number: Option<u64>,
    pub(crate) head_ref_name: String,
    pub(crate) base_ref_name: String,
    pub(crate) is_draft: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PullRequestComment {
    pub(crate) id: String,
    pub(crate) author: String,
    pub(crate) body: String,
    pub(crate) created_at: String,
    pub(crate) kind: String,
    pub(crate) review_state: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PullRequestCheck {
    pub(crate) name: String,
    pub(crate) status: String,
    pub(crate) conclusion: String,
    pub(crate) details_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PullRequestDetail {
    pub(crate) number: u64,
    pub(crate) title: String,
    pub(crate) body: String,
    pub(crate) url: String,
    pub(crate) state: String,
    pub(crate) is_draft: bool,
    pub(crate) base_ref_name: String,
    pub(crate) head_ref_name: String,
    pub(crate) author: String,
    pub(crate) review_decision: String,
    pub(crate) comments: Vec<PullRequestComment>,
    pub(crate) checks: Vec<PullRequestCheck>,
}

pub(super) fn truncate_pr_prompt(mut text: String, limit: usize) -> String {
    if text.len() <= limit {
        return text;
    }
    let mut cut = limit;
    while !text.is_char_boundary(cut) {
        cut -= 1;
    }
    text.truncate(cut);
    text.push_str("\n…（后面的差异过长，已省略）\n");
    text
}

pub(crate) fn build_pull_request_prompt(
    head_branch: &str,
    base_branch: &str,
    commits_log: &str,
    diff_text: &str,
    instructions: &str,
) -> String {
    let commits_section = if commits_log.trim().is_empty() {
        "（当前分支尚无相对基线分支的独立提交，以下为工作区/最近改动）".to_string()
    } else {
        commits_log.trim().to_string()
    };
    let instructions_trimmed = instructions.trim();
    let extra = if instructions_trimmed.is_empty() {
        String::new()
    } else {
        format!("\n## 用户的额外要求\n\n{instructions_trimmed}\n")
    };
    format!(
        "请根据下面的分支提交与代码差异，起草一份 GitHub Pull Request 的标题与正文描述。\n\
         - 源分支：`{head_branch}` → 目标分支：`{base_branch}`\n\
         - 请严格只输出一个 JSON 对象，格式为 `{{\"title\": \"...\", \"body\": \"...\"}}`，不要加代码块包裹或额外解释。\n\
         - `title` 控制在 72 个字符以内，清晰概括本次改动。\n\
         - `body` 使用 Markdown（包含「改动摘要」与「验证方式」小节）。\n\
         {extra}\n\
         ## 提交记录\n\n{commits_section}\n\n\
         ## 差异摘要与内容\n\n{diff_text}\n"
    )
}

pub(crate) fn parse_created_pr_url(stdout: &str) -> (String, Option<u64>) {
    let url = stdout
        .lines()
        .map(str::trim)
        .rfind(|line| line.starts_with("https://") || line.starts_with("http://"))
        .unwrap_or_else(|| stdout.trim())
        .to_string();
    let number = url
        .trim_end_matches('/')
        .rsplit_once("/pull/")
        .and_then(|(_, num)| num.parse::<u64>().ok());
    (url, number)
}

pub(crate) fn parse_pull_request_detail_json(
    raw_bytes: &[u8],
) -> Result<PullRequestDetail, AppError> {
    let raw: serde_json::Value = serde_json::from_slice(raw_bytes)
        .map_err(|err| AppError::Git(format!("failed to parse pull request detail: {err}")))?;
    let mut comments = Vec::new();
    if let Some(items) = raw.get("comments").and_then(|v| v.as_array()) {
        for (idx, item) in items.iter().enumerate() {
            let body = item
                .get("body")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if body.is_empty() {
                continue;
            }
            comments.push(PullRequestComment {
                id: item
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(str::to_string)
                    .unwrap_or_else(|| format!("comment-{idx}")),
                author: item
                    .pointer("/author/login")
                    .and_then(|v| v.as_str())
                    .unwrap_or("unknown")
                    .to_string(),
                body,
                created_at: item
                    .get("createdAt")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                kind: "comment".to_string(),
                review_state: None,
            });
        }
    }
    if let Some(reviews) = raw.get("reviews").and_then(|v| v.as_array()) {
        for (idx, item) in reviews.iter().enumerate() {
            let body = item
                .get("body")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let state = item
                .get("state")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if body.is_empty() && (state.is_empty() || state == "COMMENTED") {
                continue;
            }
            comments.push(PullRequestComment {
                id: item
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(str::to_string)
                    .unwrap_or_else(|| format!("review-{idx}")),
                author: item
                    .pointer("/author/login")
                    .and_then(|v| v.as_str())
                    .unwrap_or("unknown")
                    .to_string(),
                body,
                created_at: item
                    .get("submittedAt")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                kind: "review".to_string(),
                review_state: if state.is_empty() { None } else { Some(state) },
            });
        }
    }

    let mut checks = Vec::new();
    if let Some(rollup) = raw.get("statusCheckRollup").and_then(|v| v.as_array()) {
        for item in rollup {
            let name = item
                .get("name")
                .and_then(|v| v.as_str())
                .or_else(|| item.get("context").and_then(|v| v.as_str()))
                .unwrap_or("check")
                .to_string();
            let status = item
                .get("status")
                .and_then(|v| v.as_str())
                .or_else(|| item.get("state").and_then(|v| v.as_str()))
                .unwrap_or("")
                .to_string();
            let conclusion = item
                .get("conclusion")
                .and_then(|v| v.as_str())
                .or_else(|| item.get("state").and_then(|v| v.as_str()))
                .unwrap_or("")
                .to_string();
            let details_url = item
                .get("detailsUrl")
                .and_then(|v| v.as_str())
                .or_else(|| item.get("targetUrl").and_then(|v| v.as_str()))
                .unwrap_or("")
                .to_string();
            checks.push(PullRequestCheck {
                name,
                status,
                conclusion,
                details_url,
            });
        }
    }

    Ok(PullRequestDetail {
        number: raw.get("number").and_then(|v| v.as_u64()).unwrap_or(0),
        title: raw
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        body: raw
            .get("body")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        url: raw
            .get("url")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        state: raw
            .get("state")
            .and_then(|v| v.as_str())
            .unwrap_or("OPEN")
            .to_string(),
        is_draft: raw
            .get("isDraft")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        base_ref_name: raw
            .get("baseRefName")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        head_ref_name: raw
            .get("headRefName")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        author: raw
            .pointer("/author/login")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        review_decision: raw
            .get("reviewDecision")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        comments,
        checks,
    })
}

pub(crate) fn github_cli_command() -> Command {
    #[cfg(windows)]
    {
        hidden_command(resolve_windows_executable("gh").unwrap_or_else(|| PathBuf::from("gh")))
    }
    #[cfg(not(windows))]
    {
        hidden_command("gh")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_pull_request_prompt_with_custom_instructions() {
        let without =
            build_pull_request_prompt("feat/pr", "main", "- feat: add pr (abc1234)", "+line", "");
        assert!(!without.contains("用户的额外要求"));
        assert!(without.contains("`feat/pr` → 目标分支：`main`"));

        let with_rules = build_pull_request_prompt(
            "feat/pr",
            "main",
            "- feat: add pr (abc1234)",
            "+line",
            "请附带关联 Issue 编号并用中文撰写风险评估",
        );
        assert!(
            with_rules.contains("## 用户的额外要求\n\n请附带关联 Issue 编号并用中文撰写风险评估")
        );
    }

    #[test]
    fn parses_created_pr_url_and_detail_json() {
        let (url, number) = parse_created_pr_url(
            "Creating pull request for feat/x into main\nhttps://github.com/org/repo/pull/42\n",
        );
        assert_eq!(url, "https://github.com/org/repo/pull/42");
        assert_eq!(number, Some(42));

        let payload = br###"{
            "number": 42,
            "title": "feat: close PR loop",
            "body": "## Summary\nAll good",
            "url": "https://github.com/org/repo/pull/42",
            "state": "OPEN",
            "isDraft": false,
            "baseRefName": "main",
            "headRefName": "feat/pr",
            "author": { "login": "alice" },
            "reviewDecision": "CHANGES_REQUESTED",
            "comments": [
                { "id": "IC_1", "author": { "login": "bob" }, "body": "Please fix edge case", "createdAt": "2026-11-04T00:00:00Z" }
            ],
            "reviews": [
                { "id": "PRR_1", "author": { "login": "carol" }, "body": "Needs unit test", "state": "CHANGES_REQUESTED", "submittedAt": "2026-11-04T01:00:00Z" }
            ],
            "statusCheckRollup": [
                { "name": "ci / test", "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://github.com/org/repo/actions/runs/1" },
                { "context": "lint", "state": "SUCCESS", "targetUrl": "https://github.com/org/repo/actions/runs/2" }
            ]
        }"###;
        let detail = parse_pull_request_detail_json(payload).expect("detail JSON should parse");
        assert_eq!(detail.number, 42);
        assert_eq!(detail.comments.len(), 2);
        assert_eq!(detail.comments[0].author, "bob");
        assert_eq!(detail.comments[1].kind, "review");
        assert_eq!(
            detail.comments[1].review_state.as_deref(),
            Some("CHANGES_REQUESTED")
        );
        assert_eq!(detail.checks.len(), 2);
        assert_eq!(detail.checks[0].conclusion, "FAILURE");
        assert_eq!(detail.checks[1].name, "lint");
    }
}
