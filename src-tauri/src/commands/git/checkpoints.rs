//! Turn checkpoint tree diffing (`git_last_turn_snapshot`) using an isolated scratch index.

use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

use super::{repository_toplevel, run_git, GitFileChange, GitSnapshot};
use crate::error::AppError;
use crate::platform::hidden_command;

fn run_git_with_index(root: &Path, index: &Path, args: &[&str]) -> Result<String, AppError> {
    let output = hidden_command("git")
        .args(["-c", "core.quotePath=false"])
        .args(args)
        .env("GIT_INDEX_FILE", index)
        .current_dir(root)
        .output()
        .map_err(|err| AppError::Process(format!("failed to run git: {err}")))?;
    if !output.status.success() {
        return Err(AppError::Git(
            String::from_utf8_lossy(&output.stderr).trim().to_string(),
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

/// Records the whole working tree (tracked and untracked, minus ignored files)
/// as a tree object, without touching the real index or making a commit.
///
/// This mirrors how the Pi guard extension (pidesktop-checkpoints.ts) records
/// a turn's starting point, so the two trees compare like for like. A scratch
/// copy of the real index is merged with HEAD via `read-tree -m`, which keeps
/// Git's stat cache: only files that changed are hashed again.
fn write_worktree_tree(root: &Path) -> Result<String, AppError> {
    let index = run_git(root, &["rev-parse", "--git-path", "index"])?;
    let index = root.join(index.trim());
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_nanos())
        .unwrap_or_default();
    let scratch = std::env::temp_dir().join(format!(
        "qianji-worktree-{}-{stamp}.index",
        std::process::id()
    ));
    let head_tree = run_git(root, &["rev-parse", "--verify", "--quiet", "HEAD^{tree}"])
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let tree = (|| {
        match &head_tree {
            Some(head) => {
                let merged = index.is_file()
                    && fs::copy(&index, &scratch).is_ok()
                    && run_git_with_index(root, &scratch, &["read-tree", "-m", head]).is_ok();
                if !merged {
                    // No index yet, or one with conflicts: start from HEAD without a stat cache.
                    let _ = fs::remove_file(&scratch);
                    run_git_with_index(root, &scratch, &["read-tree", head])?;
                }
            }
            None => {
                run_git_with_index(root, &scratch, &["read-tree", "--empty"])?;
            }
        }
        run_git_with_index(root, &scratch, &["add", "-A", "--", "."])?;
        run_git_with_index(root, &scratch, &["write-tree"])
    })();
    let _ = fs::remove_file(&scratch);
    let tree = tree?.trim().to_string();
    if tree.is_empty() {
        return Err(AppError::Git("git write-tree returned nothing".to_string()));
    }
    Ok(tree)
}

/// A snapshot of what the most recent agent turn changed in this repository.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LastTurnSnapshot {
    #[serde(flatten)]
    pub(crate) snapshot: GitSnapshot,
    /// Unix seconds when the turn started (when its checkpoint was recorded).
    pub(crate) started_at: i64,
}

/// The newest turn checkpoint recorded for this repository.
fn latest_turn_checkpoint(root: &Path) -> Result<Option<(String, i64)>, AppError> {
    let output = run_git(
        root,
        &[
            "for-each-ref",
            "--sort=-creatordate",
            "--count=1",
            "--format=%(objectname) %(creatordate:unix)",
            "refs/qianji/checkpoints",
            "refs/pidesktop/checkpoints",
        ],
    )?;
    let Some((commit, stamp)) = output.trim().split_once(' ') else {
        return Ok(None);
    };
    let tree = run_git(
        root,
        &["rev-parse", "--verify", &format!("{commit}^{{tree}}")],
    )?;
    Ok(Some((
        tree.trim().to_string(),
        stamp.trim().parse().unwrap_or_default(),
    )))
}

fn snapshot_between_trees(root: &Path, from: &str, to: &str) -> Result<GitSnapshot, AppError> {
    let branch = run_git(root, &["rev-parse", "--abbrev-ref", "HEAD"])
        .ok()
        .map(|value| value.trim().to_string());
    let name_status = run_git(root, &["diff", "--no-renames", "--name-status", from, to])?;
    let files = name_status
        .lines()
        .filter_map(|line| {
            let (status, path) = line.split_once('\t')?;
            let path = path.trim();
            if path.is_empty() {
                return None;
            }
            Some(GitFileChange {
                status: status
                    .chars()
                    .next()
                    .map(|ch| ch.to_string())
                    .unwrap_or_default(),
                path: path.to_string(),
                index_status: String::new(),
                worktree_status: String::new(),
                staged: false,
                unstaged: true,
                untracked: false,
            })
        })
        .collect();
    let diff = run_git(
        root,
        &[
            "diff",
            "--no-ext-diff",
            "--no-renames",
            "--unified=3",
            from,
            to,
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

/// Everything the working tree gained since the latest agent turn started.
/// `None` when no turn has run in this repository with checkpoints enabled.
#[tauri::command(async)]
pub(crate) fn git_last_turn_snapshot(cwd: String) -> Result<Option<LastTurnSnapshot>, AppError> {
    let root = repository_toplevel(Path::new(&cwd))?;
    let Some((checkpoint, started_at)) = latest_turn_checkpoint(&root)? else {
        return Ok(None);
    };
    let current = write_worktree_tree(&root)?;
    Ok(Some(LastTurnSnapshot {
        snapshot: snapshot_between_trees(&root, &checkpoint, &current)?,
        started_at,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git::fixture_repository;
    use crate::commands::git::mutations::git_apply_patch;

    /// Records a turn checkpoint the way the checkpoints plugin does.
    fn record_turn_checkpoint(directory: &Path, name: &str) {
        let tree = write_worktree_tree(directory).expect("worktree tree should be written");
        let commit = run_git(
            directory,
            &[
                "-c",
                "user.email=checkpoint@example.invalid",
                "-c",
                "user.name=Qianji",
                "commit-tree",
                &tree,
                "-m",
                "checkpoint",
            ],
        )
        .expect("checkpoint commit should be created");
        run_git(
            directory,
            &[
                "update-ref",
                &format!("refs/qianji/checkpoints/{name}"),
                commit.trim(),
            ],
        )
        .expect("checkpoint ref should be written");
    }

    #[test]
    fn shows_only_what_the_last_turn_changed() {
        let directory = fixture_repository("last-turn", "alpha\n");
        let cwd = directory.to_string_lossy().to_string();
        assert!(git_last_turn_snapshot(cwd.clone())
            .expect("lookup should work")
            .is_none());

        // Work that predates the turn must not show up as the turn's change.
        fs::write(directory.join("notes.txt"), "alpha\nbefore turn\n")
            .expect("file should be edited");
        run_git(&directory, &["add", "notes.txt"]).expect("pre-turn edit should stage");
        let index_before =
            run_git(&directory, &["diff", "--cached", "--name-only"]).expect("index should read");
        record_turn_checkpoint(&directory, "turn-1");

        fs::write(
            directory.join("notes.txt"),
            "alpha\nbefore turn\nduring turn\n",
        )
        .expect("file should be edited");
        fs::write(directory.join("created.txt"), "new file\n").expect("file should be created");

        let last_turn = git_last_turn_snapshot(cwd.clone())
            .expect("last turn should load")
            .expect("a checkpoint should exist");
        assert!(last_turn.started_at > 0);
        let snapshot = last_turn.snapshot;
        let mut paths: Vec<_> = snapshot
            .files
            .iter()
            .map(|file| (file.status.as_str(), file.path.as_str()))
            .collect();
        paths.sort();
        assert_eq!(paths, [("A", "created.txt"), ("M", "notes.txt")]);
        assert!(snapshot.diff.contains("+during turn"));
        assert!(!snapshot.diff.contains("+before turn"));
        // Reading the last turn never changes the real index.
        let index_after =
            run_git(&directory, &["diff", "--cached", "--name-only"]).expect("index should read");
        assert_eq!(index_before, index_after);

        // Reverse-applying the turn's diff restores the pre-turn working tree.
        git_apply_patch(cwd, snapshot.diff, false, true).expect("turn should be undone");
        assert_eq!(
            fs::read_to_string(directory.join("notes.txt")).expect("file should read"),
            "alpha\nbefore turn\n"
        );
        assert!(!directory.join("created.txt").exists());

        fs::remove_dir_all(directory).expect("temporary repository should be removed");
    }
}
