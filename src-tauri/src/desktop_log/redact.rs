//! Credential and secret redaction for desktop log lines and crash reports.

use std::sync::OnceLock;

use regex::Regex;

struct Patterns {
    known: Regex,
    bearer: Regex,
    quoted: Regex,
    assigned: Regex,
}

/// The rules of `redactSensitiveText` (packages/protocol/src/redact.ts).
fn patterns() -> &'static Patterns {
    static PATTERNS: OnceLock<Patterns> = OnceLock::new();
    PATTERNS.get_or_init(|| Patterns {
        known: Regex::new(concat!(
            r"(?i)(?:sk-(?:proj-|svcacct-|ant-|or-v1-)?[a-z0-9_-]{16,}|gsk_[a-z0-9]{16,}",
            r"|github_pat_[a-z0-9_]{30,}|gh[pousr]_[a-z0-9]{20,}|aiza[0-9a-z_-]{30,}",
            r"|(?:akia|asia)[a-z0-9]{16}|xox[baprs]-[a-z0-9-]{10,}|hf_[a-z0-9]{20,}",
            r"|npm_[a-z0-9]{20,}|pypi-[a-z0-9_-]{20,}|sg\.[a-z0-9_-]{10,}\.[a-z0-9_-]{20,})",
        ))
        .expect("credential pattern"),
        bearer: Regex::new(r"(?i)\b(bearer\s+)[a-z0-9._~+/=-]{8,}").expect("bearer pattern"),
        quoted: Regex::new(concat!(
            r#"(?i)(["'](?:api[-_]?key|access[-_]?token|auth(?:orization)?|client[-_]?secret"#,
            r#"|credential|cookie|password|private[-_]?key|secret|token)["']\s*:\s*["'])"#,
            r#"[^"']*(["'])"#,
        ))
        .expect("quoted secret pattern"),
        assigned: Regex::new(concat!(
            r"(?i)\b(api[-_]?key|access[-_]?token|auth(?:orization)?|client[-_]?secret",
            r"|credential|cookie|password|private[-_]?key|secret|token)\b(\s*[:=]\s*)([^\s,;]+)",
        ))
        .expect("assigned secret pattern"),
    })
}

/// Replace credentials and secrets in `text`.
pub(super) fn redact(text: &str) -> String {
    let patterns = patterns();
    let text = patterns.known.replace_all(text, "[REDACTED]");
    let text = patterns.bearer.replace_all(&text, "${1}[REDACTED]");
    let text = patterns.quoted.replace_all(&text, "${1}[REDACTED]${2}");
    let text = patterns.assigned.replace_all(&text, "${1}${2}[REDACTED]");
    text.into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_like_the_frontend() {
        // Built here, so the repository's secret scan does not take it for a key.
        let key = ["sk", "ant", "abcdefghijklmnopqrstuvwxyz"].join("-");
        let line = format!("key {key}, Bearer abcdefghijk token=hunter2");
        let redacted = redact(&line);
        assert_eq!(
            redacted,
            "key [REDACTED], Bearer [REDACTED] token=[REDACTED]"
        );
        assert_eq!(
            redact(r#"{"password": "pa55"}"#),
            r#"{"password": "[REDACTED]"}"#
        );
    }
}
