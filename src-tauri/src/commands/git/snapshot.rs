//! Working-tree snapshots, branch switching, branch comparisons, and commit history queries.

use std::path::PathBuf;

use super::{
    parse_branch_header, parse_git_status, run_git, GitBranchInfo, GitCommitInfo, GitFileChange,
    GitSnapshot,
};
use crate::error::AppError;

#[tauri::command(async)]
pub(crate) fn git_list_branches(cwd: String) -> Result<Vec<GitBranchInfo>, AppError> {
    let root = PathBuf::from(&cwd);
    if !root.is_dir() {
        return Err(AppError::NotFound("workspace no longer exists".to_string()));
    }
    let output = run_git(
        &root,
        &[
            "for-each-ref",
            "--format=%(refname:short)\t%(HEAD)",
            "refs/heads",
        ],
    )?;
    let mut branches: Vec<GitBranchInfo> = output
        .lines()
        .filter_map(|line| {
            let mut parts = line.splitn(2, '\t');
            let name = parts.next()?.trim();
            if name.is_empty() {
                return None;
            }
            let head = parts.next().unwrap_or("").trim();
            Some(GitBranchInfo {
                name: name.to_string(),
                current: head == "*",
            })
        })
        .collect();
    branches.sort_by(|a, b| match (a.current, b.current) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.cmp(&b.name),
    });
    Ok(branches)
}

#[tauri::command(async)]
pub(crate) fn git_checkout_branch(cwd: String, branch: String) -> Result<(), AppError> {
    let root = PathBuf::from(&cwd);
    if !root.is_dir() {
        return Err(AppError::NotFound("workspace no longer exists".to_string()));
    }
    let name = branch.trim();
    if name.is_empty() {
        return Err(AppError::InvalidInput("branch name required".to_string()));
    }
    run_git(&root, &["checkout", name])?;
    Ok(())
}

#[tauri::command(async)]
pub(crate) fn git_compare(cwd: String, base: String) -> Result<GitSnapshot, AppError> {
    let root = PathBuf::from(&cwd);
    if !root.is_dir() {
        return Err(AppError::NotFound("workspace no longer exists".to_string()));
    }
    let base = base.trim();
    if base.is_empty() {
        return Err(AppError::InvalidInput("base branch required".to_string()));
    }
    let branch = run_git(&root, &["rev-parse", "--abbrev-ref", "HEAD"])
        .ok()
        .map(|value| value.trim().to_string());
    let revision = format!("{base}^{{commit}}");
    let resolved = run_git(
        &root,
        &["rev-parse", "--verify", "--end-of-options", &revision],
    )?;
    let range = format!("{}...HEAD", resolved.trim());
    let name_status = run_git(&root, &["diff", "--name-status", &range, "--"])?;
    let files = name_status
        .lines()
        .filter_map(|line| {
            let parts: Vec<&str> = line.split('\t').collect();
            if parts.len() < 2 {
                return None;
            }
            let status = parts[0]
                .chars()
                .next()
                .map(|ch| ch.to_string())
                .unwrap_or_else(|| "?".to_string());
            let path = parts[parts.len() - 1].trim();
            if path.is_empty() {
                return None;
            }
            Some(GitFileChange {
                status,
                path: path.to_string(),
                index_status: String::new(),
                worktree_status: String::new(),
                staged: false,
                unstaged: false,
                untracked: false,
            })
        })
        .collect();
    let diff = run_git(
        &root,
        &[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--unified=3",
            &range,
            "--",
        ],
    )?;
    Ok(GitSnapshot {
        is_repository: true,
        branch,
        files,
        diff,
        sync: None,
    })
}

#[tauri::command(async)]
pub(crate) fn git_review_snapshot(cwd: String, filter: String) -> Result<GitSnapshot, AppError> {
    if filter == "uncommitted" {
        return git_snapshot(cwd);
    }
    let root = PathBuf::from(&cwd);
    if !root.is_dir() {
        return Err(AppError::NotFound("workspace no longer exists".to_string()));
    }
    if filter != "staged" && filter != "unstaged" {
        return Err(AppError::InvalidInput(
            "unsupported review filter".to_string(),
        ));
    }
    let branch = run_git(&root, &["rev-parse", "--abbrev-ref", "HEAD"])
        .ok()
        .map(|value| value.trim().to_string());
    let status = run_git(
        &root,
        &["status", "--porcelain=v1", "--untracked-files=all"],
    )?;
    let mut files = parse_git_status(&status);
    if filter == "staged" {
        files.retain(|file| file.staged);
    } else {
        files.retain(|file| file.unstaged);
    }
    let diff = if filter == "staged" {
        run_git(
            &root,
            &[
                "diff",
                "--cached",
                "--no-ext-diff",
                "--no-textconv",
                "--unified=3",
                "--",
            ],
        )?
    } else {
        run_git(
            &root,
            &[
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "--unified=3",
                "--",
            ],
        )?
    };
    Ok(GitSnapshot {
        is_repository: true,
        branch,
        files,
        diff,
        sync: None,
    })
}

#[tauri::command(async)]
pub(crate) fn git_list_commits(
    cwd: String,
    limit: Option<usize>,
) -> Result<Vec<GitCommitInfo>, AppError> {
    let root = PathBuf::from(&cwd);
    if !root.is_dir() {
        return Err(AppError::NotFound("workspace no longer exists".to_string()));
    }
    let count = limit.unwrap_or(50).clamp(1, 200);
    let count_arg = format!("--max-count={count}");
    let output = run_git(
        &root,
        &[
            "log",
            &count_arg,
            "--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%ct",
        ],
    )?;
    Ok(output
        .lines()
        .filter_map(|line| {
            let mut parts = line.split('\x1f');
            let sha = parts.next()?.trim();
            let short_sha = parts.next()?.trim();
            let subject = parts.next()?.trim();
            let author = parts.next()?.trim();
            let timestamp = parts.next()?.trim().parse::<i64>().ok()?;
            if sha.is_empty() || short_sha.is_empty() {
                return None;
            }
            Some(GitCommitInfo {
                sha: sha.to_string(),
                short_sha: short_sha.to_string(),
                subject: subject.to_string(),
                author: author.to_string(),
                timestamp,
            })
        })
        .collect())
}

#[tauri::command(async)]
pub(crate) fn git_commit_snapshot(cwd: String, commit: String) -> Result<GitSnapshot, AppError> {
    let root = PathBuf::from(&cwd);
    if !root.is_dir() {
        return Err(AppError::NotFound("workspace no longer exists".to_string()));
    }
    let commit = commit.trim();
    if !(7..=40).contains(&commit.len()) || !commit.chars().all(|ch| ch.is_ascii_hexdigit()) {
        return Err(AppError::InvalidInput("invalid commit id".to_string()));
    }
    let branch = run_git(&root, &["rev-parse", "--abbrev-ref", "HEAD"])
        .ok()
        .map(|value| value.trim().to_string());
    let name_status = run_git(
        &root,
        &[
            "show",
            "--format=",
            "--name-status",
            "--find-renames",
            commit,
            "--",
        ],
    )?;
    let files = name_status
        .lines()
        .filter_map(|line| {
            let parts: Vec<&str> = line.split('\t').collect();
            if parts.len() < 2 {
                return None;
            }
            let status = parts[0]
                .chars()
                .next()
                .map(|ch| ch.to_string())
                .unwrap_or_else(|| "?".to_string());
            let path = parts[parts.len() - 1].trim();
            if path.is_empty() {
                return None;
            }
            Some(GitFileChange {
                path: path.to_string(),
                status,
                index_status: String::new(),
                worktree_status: String::new(),
                staged: false,
                unstaged: false,
                untracked: false,
            })
        })
        .collect();
    let diff = run_git(
        &root,
        &[
            "show",
            "--format=",
            "--no-ext-diff",
            "--unified=3",
            commit,
            "--",
        ],
    )?;
    Ok(GitSnapshot {
        is_repository: true,
        branch,
        files,
        diff,
        sync: None,
    })
}

#[tauri::command(async)]
pub(crate) fn git_snapshot(cwd: String) -> Result<GitSnapshot, AppError> {
    let root = PathBuf::from(&cwd);
    if !root.is_dir() {
        return Err(AppError::NotFound("workspace no longer exists".to_string()));
    }

    // A new repository may have staged and untracked changes before its first commit.
    let branch = match run_git(&root, &["branch", "--show-current"]) {
        Ok(name) if name.trim().is_empty() => "HEAD".to_string(),
        Ok(name) => name,
        Err(AppError::Git(message)) if message.contains("not a git repository") => {
            return Ok(GitSnapshot {
                is_repository: false,
                branch: None,
                files: Vec::new(),
                diff: String::new(),
                sync: None,
            });
        }
        Err(error) => return Err(error),
    };

    let (status, working, staged, remotes) = std::thread::scope(|scope| {
        let status = scope.spawn(|| {
            run_git(
                &root,
                &[
                    "status",
                    "--porcelain=v1",
                    "--branch",
                    "--untracked-files=all",
                ],
            )
        });
        let remotes = scope.spawn(|| run_git(&root, &["remote"]).unwrap_or_default());
        let working = scope.spawn(|| {
            run_git(
                &root,
                &[
                    "diff",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--unified=3",
                    "--",
                ],
            )
        });
        let staged = scope.spawn(|| {
            run_git(
                &root,
                &[
                    "diff",
                    "--cached",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--unified=3",
                    "--",
                ],
            )
        });
        let failed = |_| AppError::Process("Git snapshot worker stopped".to_string());
        Ok::<_, AppError>((
            status.join().map_err(failed)??,
            working.join().map_err(failed)??,
            staged.join().map_err(failed)??,
            remotes.join().unwrap_or_default(),
        ))
    })?;
    let (header, entries) = match status.split_once('\n') {
        Some((first, rest)) if first.starts_with("## ") => (first, rest),
        _ if status.starts_with("## ") => (status.as_str(), ""),
        _ => ("", status.as_str()),
    };
    let mut sync = parse_branch_header(header);
    sync.has_remote = remotes.lines().any(|line| !line.trim().is_empty());
    let files = parse_git_status(entries);
    let diff = match (staged.is_empty(), working.is_empty()) {
        (true, _) => working,
        (_, true) => staged,
        (false, false) => format!("# Staged changes\n{staged}\n# Working tree changes\n{working}"),
    };

    Ok(GitSnapshot {
        is_repository: true,
        branch: Some(branch.trim().to_string()),
        files,
        diff,
        sync: Some(sync),
    })
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::commands::git::fixture_repository;

    #[test]
    fn comparison_and_staging_errors_are_not_empty_snapshots() {
        let root = fixture_repository("review-errors", "alpha\n");
        let cwd = root.to_string_lossy().to_string();
        assert!(git_compare(cwd.clone(), "missing-ref".into()).is_err());
        assert!(git_compare(cwd.clone(), "HEAD".into())
            .unwrap()
            .files
            .is_empty());
        fs::write(root.join(".git/index"), b"invalid index").unwrap();
        assert!(git_review_snapshot(cwd.clone(), "staged".into()).is_err());
        assert!(git_snapshot(cwd).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn lists_changes_before_the_first_commit() {
        let root = fixture_repository("review-unborn", "alpha\n");
        run_git(&root, &["checkout", "--orphan", "review-empty"]).unwrap();
        let snapshot = git_snapshot(root.to_string_lossy().to_string()).unwrap();
        assert!(snapshot.is_repository);
        assert_eq!(snapshot.branch.as_deref(), Some("review-empty"));
        assert!(snapshot
            .files
            .iter()
            .any(|item| item.staged && item.path == "notes.txt"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn reports_non_ascii_paths_as_utf8() {
        let directory = fixture_repository("unicode", "alpha\n");
        fs::write(directory.join("书签.txt"), "新内容\n").expect("CJK file should be written");
        run_git(&directory, &["add", "书签.txt"]).expect("CJK file should stage");
        let snapshot =
            git_snapshot(directory.to_string_lossy().to_string()).expect("snapshot should load");
        assert!(
            snapshot.files.iter().any(|file| file.path == "书签.txt"),
            "{:?}",
            snapshot.files
        );
        assert!(snapshot.diff.contains("b/书签.txt"));

        fs::remove_dir_all(directory).expect("temporary repository should be removed");
    }
}
