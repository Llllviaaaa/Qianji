//! Git inspection and staging commands.
//!
//! Every command here shells out to `git`, so they all run off the main thread.

pub(crate) mod checkpoints;
pub(crate) mod mutations;
pub(crate) mod snapshot;

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::error::AppError;
use crate::platform::hidden_command;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitFileChange {
    pub(crate) path: String,
    pub(crate) status: String,
    pub(crate) index_status: String,
    pub(crate) worktree_status: String,
    pub(crate) staged: bool,
    pub(crate) unstaged: bool,
    pub(crate) untracked: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitSnapshot {
    pub(crate) is_repository: bool,
    pub(crate) branch: Option<String>,
    pub(crate) files: Vec<GitFileChange>,
    pub(crate) diff: String,
    /// Where the branch stands against its remote; only the working-tree snapshot has it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) sync: Option<GitSyncStatus>,
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitSyncStatus {
    /// `origin/main`; none before the branch is published or after its remote branch was deleted.
    pub(crate) upstream: Option<String>,
    pub(crate) ahead: u32,
    pub(crate) behind: u32,
    pub(crate) has_remote: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitBranchInfo {
    pub(crate) name: String,
    pub(crate) current: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitCommitInfo {
    pub(crate) sha: String,
    pub(crate) short_sha: String,
    pub(crate) subject: String,
    pub(crate) author: String,
    pub(crate) timestamp: i64,
}

/// Reads the first line of `git status --branch`:
/// `## main...origin/main [ahead 1, behind 2]`, `## main` or `## HEAD (no branch)`.
pub(crate) fn parse_branch_header(line: &str) -> GitSyncStatus {
    let mut status = GitSyncStatus::default();
    let Some(rest) = line.strip_prefix("## ") else {
        return status;
    };
    let (refs, counts) = match rest.split_once(" [") {
        Some((refs, counts)) => (refs, counts.trim_end_matches(']')),
        None => (rest, ""),
    };
    status.upstream = refs
        .split_once("...")
        .map(|(_, upstream)| upstream.to_string());
    for part in counts.split(", ") {
        if let Some(count) = part.strip_prefix("ahead ") {
            status.ahead = count.parse().unwrap_or(0);
        } else if let Some(count) = part.strip_prefix("behind ") {
            status.behind = count.parse().unwrap_or(0);
        } else if part == "gone" {
            // The remote branch was deleted: pushing publishes it again.
            status.upstream = None;
        }
    }
    status
}

pub(crate) fn parse_git_status(output: &str) -> Vec<GitFileChange> {
    output
        .lines()
        .filter_map(|line| {
            let bytes = line.as_bytes();
            if bytes.len() < 3 {
                return None;
            }
            let index = bytes[0] as char;
            let worktree = bytes[1] as char;
            let raw_path = line.get(3..)?.trim();
            let path = raw_path
                .rsplit_once(" -> ")
                .map(|(_, renamed)| renamed)
                .unwrap_or(raw_path)
                .trim_matches('"');
            if path.is_empty() {
                return None;
            }
            let untracked = index == '?' && worktree == '?';
            let staged = !untracked && index != ' ' && index != '?';
            let unstaged = untracked || (worktree != ' ' && worktree != '?');
            let status = if untracked {
                "?".to_string()
            } else {
                [index, worktree]
                    .into_iter()
                    .filter(|value| *value != ' ')
                    .collect()
            };
            Some(GitFileChange {
                path: path.to_string(),
                status,
                index_status: if index != ' ' {
                    index.to_string()
                } else {
                    String::new()
                },
                worktree_status: if worktree != ' ' {
                    worktree.to_string()
                } else {
                    String::new()
                },
                staged,
                unstaged,
                untracked,
            })
        })
        .collect()
}

pub(crate) fn run_git_path_command(
    root: &Path,
    args: &[&str],
    paths: &[String],
) -> Result<(), AppError> {
    let output = hidden_command("git")
        .arg("--literal-pathspecs")
        .args(args)
        .arg("--")
        .args(paths)
        .current_dir(root)
        .output()
        .map_err(|err| AppError::Process(format!("failed to run git: {err}")))?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(AppError::Git(if stderr.is_empty() {
        format!("git {} failed", args.join(" "))
    } else {
        stderr
    }))
}

pub(crate) fn validate_git_paths(cwd: &str, paths: &[String]) -> Result<PathBuf, AppError> {
    let root = PathBuf::from(cwd);
    if !root.is_dir() {
        return Err(AppError::NotFound("workspace no longer exists".to_string()));
    }
    if paths.is_empty() {
        return Err(AppError::InvalidInput("no paths selected".to_string()));
    }
    if paths.iter().any(|path| path.trim().is_empty()) {
        return Err(AppError::InvalidInput(
            "empty Git path is not allowed".to_string(),
        ));
    }
    Ok(root)
}

/// The repository's top-level folder; patches and tree writes run from here
/// because Git reports every path relative to it.
pub(super) fn repository_toplevel(cwd: &Path) -> Result<PathBuf, AppError> {
    if !cwd.is_dir() {
        return Err(AppError::NotFound("workspace no longer exists".to_string()));
    }
    let root = run_git(cwd, &["rev-parse", "--show-toplevel"])?;
    let root = root.trim();
    if root.is_empty() {
        return Err(AppError::Git("not a Git repository".to_string()));
    }
    Ok(PathBuf::from(root))
}

#[tauri::command(async)]
pub(crate) fn git_repository_root(cwd: String) -> Result<Option<String>, AppError> {
    let workspace = PathBuf::from(cwd.trim());
    if !workspace.is_dir() {
        return Ok(None);
    }
    match run_git(&workspace, &["rev-parse", "--show-toplevel"]) {
        Ok(root) => {
            let root = root.trim();
            Ok((!root.is_empty()).then(|| root.to_string()))
        }
        Err(_) => Ok(None),
    }
}

/// The same root, spelled like the workspace was opened. Git resolves junctions
/// and 8.3 short names, so its own spelling shares no prefix with tool paths.
/// Use `git_repository_root` to compare with roots the Host reports.
#[tauri::command(async)]
pub(crate) fn git_repository_root_as_opened(cwd: String) -> Result<Option<String>, AppError> {
    let workspace = PathBuf::from(cwd.trim());
    let Some(root) = git_repository_root(cwd)? else {
        return Ok(None);
    };
    let cdup = run_git(&workspace, &["rev-parse", "--show-cdup"])?;
    Ok(Some(root_as_opened(&workspace, &root, cdup.trim())))
}

/// Climbs `cdup` from the workspace path. Falls back to Git's spelling when that
/// lands elsewhere, as it does for a junction that points inside a repository.
fn root_as_opened(workspace: &Path, root: &str, cdup: &str) -> String {
    let climbed = cdup
        .split('/')
        .filter(|part| *part == "..")
        .try_fold(workspace, |dir, _| dir.parent());
    let same = |dir: &Path| {
        matches!(
            (std::fs::canonicalize(dir), std::fs::canonicalize(root)),
            (Ok(left), Ok(right)) if left == right
        )
    };
    match climbed {
        Some(dir) if same(dir) => dir.to_string_lossy().into_owned(),
        _ => root.to_string(),
    }
}

/// Every read goes through here. `core.quotePath=false` makes Git print
/// non-ASCII paths (every CJK file name) as UTF-8 instead of octal escapes,
/// so status lines and diff headers name files the way the UI shows them.
pub(crate) fn run_git(cwd: &Path, args: &[&str]) -> Result<String, AppError> {
    let output = hidden_command("git")
        .args(["-c", "core.quotePath=false"])
        .args(args)
        .current_dir(cwd)
        .output()
        .map_err(|err| AppError::Process(format!("failed to run git: {err}")))?;
    if !output.status.success() {
        return Err(AppError::Git(
            String::from_utf8_lossy(&output.stderr).trim().to_string(),
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

#[cfg(test)]
pub(super) fn fixture_repository(name: &str, contents: &str) -> PathBuf {
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock should be after Unix epoch")
        .as_nanos();
    let directory = std::env::temp_dir().join(format!(
        "pid-desktop-git-{name}-{}-{stamp}",
        std::process::id()
    ));
    fs::create_dir_all(&directory).expect("temporary repository should be created");
    run_git(&directory, &["init"]).expect("git repository should initialize");
    run_git(&directory, &["config", "core.autocrlf", "false"]).expect("autocrlf should be set");
    fs::write(directory.join("notes.txt"), contents).expect("fixture file should be written");
    run_git(&directory, &["add", "notes.txt"]).expect("file should stage");
    run_git(
        &directory,
        &[
            "-c",
            "user.email=pid-desktop@example.invalid",
            "-c",
            "user.name=PIDesktop Tests",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "-m",
            "initial",
        ],
    )
    .expect("fixture commit should be created");
    directory
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_git_index_and_worktree_status_separately() {
        let changes = parse_git_status(
            " M src/working.ts\nM  src/staged.ts\nMM src/both.ts\n?? src/new.ts\nR  old.ts -> renamed.ts\n",
        );
        assert_eq!(changes.len(), 5);
        assert!(!changes[0].staged);
        assert!(changes[0].unstaged);
        assert_eq!(changes[0].worktree_status, "M");
        assert!(changes[1].staged);
        assert!(!changes[1].unstaged);
        assert_eq!(changes[1].index_status, "M");
        assert!(changes[2].staged && changes[2].unstaged);
        assert!(changes[3].untracked && changes[3].unstaged);
        assert_eq!(changes[4].path, "renamed.ts");
    }

    #[test]
    fn repository_root_keeps_the_spelling_of_the_opened_workspace() {
        let base = std::env::temp_dir().join(format!("qj-git-root-{}", std::process::id()));
        let real = base.join("real");
        let alias = base.join("alias");
        std::fs::create_dir_all(real.join("sub")).expect("fixture directories");
        run_git(&real, &["init", "-q"]).expect("fixture repository");
        #[cfg(windows)]
        assert!(hidden_command("cmd")
            .args(["/C", "mklink", "/J"])
            .args([&alias, &real])
            .output()
            .expect("mklink should run")
            .status
            .success());
        #[cfg(unix)]
        std::os::unix::fs::symlink(&real, &alias).expect("fixture link");

        for opened in [alias.clone(), alias.join("sub")] {
            let root = git_repository_root_as_opened(opened.to_string_lossy().into_owned())
                .expect("root lookup should succeed")
                .expect("inside a repository");
            assert_eq!(PathBuf::from(root), alias);
        }
        // Remove the link itself first so cleanup never follows it.
        #[cfg(windows)]
        std::fs::remove_dir(&alias).expect("remove junction");
        #[cfg(unix)]
        std::fs::remove_file(&alias).expect("remove link");
        std::fs::remove_dir_all(&base).expect("remove fixture");
    }

    #[test]
    fn reads_upstream_and_counts_from_the_branch_header() {
        let tracked = parse_branch_header("## main...origin/main [ahead 2, behind 1]");
        assert_eq!(tracked.upstream.as_deref(), Some("origin/main"));
        assert_eq!((tracked.ahead, tracked.behind), (2, 1));
        let even = parse_branch_header("## feat/x...origin/feat/x");
        assert_eq!(even.upstream.as_deref(), Some("origin/feat/x"));
        assert_eq!((even.ahead, even.behind), (0, 0));
        assert_eq!(
            parse_branch_header("## feat/local"),
            GitSyncStatus::default()
        );
        assert_eq!(
            parse_branch_header("## feat/x...origin/feat/x [gone]").upstream,
            None
        );
        assert_eq!(
            parse_branch_header("## No commits yet on main").upstream,
            None
        );
    }
}
