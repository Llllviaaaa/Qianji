//! Staging, unstaging, restoring files, and applying hunk patches to the index or worktree.

use std::io::Write;
use std::path::Path;
use std::process::Stdio;

use super::{repository_toplevel, run_git_path_command, validate_git_paths};
use crate::error::AppError;
use crate::platform::hidden_command;

#[tauri::command(async)]
pub(crate) fn git_restore_files(cwd: String, paths: Vec<String>) -> Result<(), AppError> {
    let root = repository_toplevel(&validate_git_paths(&cwd, &paths)?)?;
    // Even a literal directory pathspec would restore all descendants.
    let listed = hidden_command("git")
        .args(["--literal-pathspecs", "ls-files", "-z", "--"])
        .args(&paths)
        .current_dir(&root)
        .output()
        .map_err(|err| AppError::Process(format!("failed to list paths: {err}")))?;
    let tracked: std::collections::HashSet<_> = listed
        .stdout
        .split(|byte| *byte == 0)
        .filter(|path| !path.is_empty())
        .collect();
    if !listed.status.success()
        || tracked.len() != paths.len()
        || !paths.iter().all(|path| tracked.contains(path.as_bytes()))
    {
        return Err(AppError::InvalidInput(
            "select exact tracked file paths relative to the repository".to_string(),
        ));
    }
    run_git_path_command(&root, &["restore", "--worktree"], &paths)
}

#[tauri::command(async)]
pub(crate) fn git_stage_files(cwd: String, paths: Vec<String>) -> Result<(), AppError> {
    let root = repository_toplevel(&validate_git_paths(&cwd, &paths)?)?;
    run_git_path_command(&root, &["add"], &paths)
}

#[tauri::command(async)]
pub(crate) fn git_unstage_files(cwd: String, paths: Vec<String>) -> Result<(), AppError> {
    let root = repository_toplevel(&validate_git_paths(&cwd, &paths)?)?;
    match run_git_path_command(&root, &["restore", "--staged"], &paths) {
        Ok(()) => Ok(()),
        Err(first_error) => run_git_path_command(&root, &["reset", "HEAD"], &paths)
            .map_err(|second_error| AppError::Git(format!("{first_error}\n{second_error}"))),
    }
}

/// Applies a patch the review pane built from one hunk (or one file).
///
/// `cached` targets the index (stage or unstage a hunk); without it the patch
/// lands in the working tree (discard a hunk). `reverse` undoes the patch.
#[tauri::command(async)]
pub(crate) fn git_apply_patch(
    cwd: String,
    patch: String,
    cached: bool,
    reverse: bool,
) -> Result<(), AppError> {
    if patch.trim().is_empty() {
        return Err(AppError::InvalidInput("patch is empty".to_string()));
    }
    let root = repository_toplevel(Path::new(&cwd))?;
    let mut command = hidden_command("git");
    command.arg("apply").arg("--whitespace=nowarn");
    if cached {
        command.arg("--cached");
    }
    if reverse {
        command.arg("--reverse");
    }
    let mut child = command
        .arg("-")
        .current_dir(&root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| AppError::Process(format!("failed to run git apply: {err}")))?;
    let mut body = patch;
    if !body.ends_with('\n') {
        body.push('\n');
    }
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(body.as_bytes())
            .map_err(|err| AppError::Io(format!("failed to send patch to git: {err}")))?;
    }
    let output = child
        .wait_with_output()
        .map_err(|err| AppError::Process(format!("failed to run git apply: {err}")))?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(AppError::Git(if stderr.is_empty() {
        "git apply failed".to_string()
    } else {
        stderr
    }))
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    use super::*;
    use crate::commands::git::snapshot::{
        git_commit_snapshot, git_list_commits, git_review_snapshot, git_snapshot,
    };
    use crate::commands::git::{fixture_repository, run_git};

    #[test]
    fn restore_is_root_relative_and_never_expands_directory_or_glob() {
        let repo = fixture_repository("restore", "original\n");
        let nested = repo.join("docs");
        fs::create_dir(&nested).unwrap();
        let cwd = nested.to_string_lossy().to_string();
        fs::write(nested.join("notes.txt"), "initial\n").unwrap();
        git_stage_files(cwd.clone(), vec!["docs/notes.txt".into()]).unwrap();
        fs::write(repo.join("notes.txt"), "mine\n").unwrap();
        fs::write(nested.join("notes.txt"), "changed\n").unwrap();
        for path in ["docs", ".", "*.txt", ":(glob)**", "docs/../notes.txt"] {
            assert!(git_restore_files(cwd.clone(), vec![path.into()]).is_err());
        }
        assert_eq!(fs::read(nested.join("notes.txt")).unwrap(), b"changed\n");
        git_restore_files(cwd, vec!["docs/notes.txt".into()]).unwrap();
        assert_eq!(fs::read(nested.join("notes.txt")).unwrap(), b"initial\n");
        assert_eq!(fs::read(repo.join("notes.txt")).unwrap(), b"mine\n");
        fs::remove_dir_all(repo).unwrap();
    }

    #[test]
    fn stages_and_unstages_selected_files() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after Unix epoch")
            .as_nanos();
        let directory = std::env::temp_dir().join(format!(
            "pid-desktop-git-index-{}-{stamp}",
            std::process::id()
        ));
        fs::create_dir_all(&directory).expect("temporary repository should be created");
        run_git(&directory, &["init"]).expect("git repository should initialize");
        fs::write(directory.join("tracked.txt"), "first\n")
            .expect("tracked file should be written");
        run_git(&directory, &["add", "tracked.txt"]).expect("file should stage");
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
        fs::write(directory.join("tracked.txt"), "second\n")
            .expect("tracked file should be modified");

        let cwd = directory.to_string_lossy().to_string();
        let paths = vec!["tracked.txt".to_string()];
        let working = git_snapshot(cwd.clone()).expect("working snapshot should load");
        assert!(working.files[0].unstaged);
        let unstaged_review = git_review_snapshot(cwd.clone(), "unstaged".to_string())
            .expect("unstaged review should load");
        assert_eq!(unstaged_review.files.len(), 1);
        assert!(unstaged_review.diff.contains("-first"));
        git_stage_files(cwd.clone(), paths.clone()).expect("file should stage");
        let staged = git_snapshot(cwd.clone()).expect("staged snapshot should load");
        assert!(staged.files[0].staged);
        assert!(!staged.files[0].unstaged);
        let staged_review = git_review_snapshot(cwd.clone(), "staged".to_string())
            .expect("staged review should load");
        assert_eq!(staged_review.files.len(), 1);
        assert!(staged_review.diff.contains("+second"));
        let commits = git_list_commits(cwd.clone(), Some(5)).expect("commits should load");
        assert_eq!(commits.len(), 1);
        let commit_review = git_commit_snapshot(cwd.clone(), commits[0].sha.clone())
            .expect("commit review should load");
        assert_eq!(commit_review.files.len(), 1);
        assert!(commit_review.diff.contains("+first"));
        git_unstage_files(cwd.clone(), paths).expect("file should unstage");
        let unstaged = git_snapshot(cwd).expect("unstaged snapshot should load");
        assert!(!unstaged.files[0].staged);
        assert!(unstaged.files[0].unstaged);

        fs::remove_dir_all(directory).expect("temporary repository should be removed");
    }

    /// The first hunk of a single-file diff, as the review pane builds it.
    fn first_hunk_patch(diff: &str) -> String {
        let mut header = Vec::new();
        let mut hunk = Vec::new();
        for line in diff.lines() {
            if line.starts_with("@@") {
                if !hunk.is_empty() {
                    break;
                }
                hunk.push(line);
            } else if hunk.is_empty() {
                header.push(line);
            } else {
                hunk.push(line);
            }
        }
        format!("{}\n{}\n", header.join("\n"), hunk.join("\n"))
    }

    #[test]
    fn stages_and_discards_a_single_hunk() {
        let original: String = (1..=30).map(|n| format!("line {n}\n")).collect();
        let directory = fixture_repository("hunk", &original);
        let edited = original
            .replace("line 2\n", "line two\n")
            .replace("line 28\n", "line twenty-eight\n");
        fs::write(directory.join("notes.txt"), &edited).expect("file should be edited");
        let cwd = directory.to_string_lossy().to_string();

        let diff = run_git(&directory, &["diff", "--no-ext-diff", "--unified=3", "--"])
            .expect("diff should load");
        assert_eq!(
            diff.lines().filter(|line| line.starts_with("@@")).count(),
            2
        );
        let patch = first_hunk_patch(&diff);

        git_apply_patch(cwd.clone(), patch.clone(), true, false).expect("hunk should stage");
        let staged =
            run_git(&directory, &["diff", "--cached", "--"]).expect("staged diff should load");
        assert!(staged.contains("+line two"));
        assert!(!staged.contains("twenty-eight"));

        git_apply_patch(cwd.clone(), patch.clone(), true, true).expect("hunk should unstage");
        let staged =
            run_git(&directory, &["diff", "--cached", "--"]).expect("staged diff should load");
        assert!(staged.trim().is_empty());

        git_apply_patch(cwd, patch, false, true).expect("hunk should be discarded");
        let contents = fs::read_to_string(directory.join("notes.txt")).expect("file should read");
        assert!(contents.contains("line 2\n"));
        assert!(contents.contains("line twenty-eight\n"));

        fs::remove_dir_all(directory).expect("temporary repository should be removed");
    }
}
