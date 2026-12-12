//! Read back the same live UIA pattern after a single dispatch. Never replay
//! input or include the text of an edit in the response.
use serde::Serialize;
use std::time::{Duration, Instant};
use uiautomation::types::ToggleState;

pub(super) fn toggle_name(state: ToggleState) -> &'static str {
    match state {
        ToggleState::Off => "off",
        ToggleState::On => "on",
        ToggleState::Indeterminate => "indeterminate",
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Readback {
    verification: &'static str,
    // None means a postcondition was unavailable, not that the action failed.
    verified: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    toggle_state: Option<&'static str>,
}

impl Readback {
    pub(super) const DISPATCH_ONLY: Self = Self {
        verification: "dispatch_only",
        verified: None,
        toggle_state: None,
    };

    fn check(verification: &'static str, mut read: impl FnMut() -> Option<bool>) -> Self {
        // Most providers commit synchronously. Only poll a readable mismatch,
        // for two more frames at most, and stop if the provider has gone away.
        let deadline = Instant::now() + Duration::from_millis(64);
        let mut verified = read();
        for delay in [16, 24] {
            let pause = Duration::from_millis(delay);
            if verified != Some(false) || Instant::now() + pause > deadline {
                break;
            }
            std::thread::sleep(pause);
            verified = read();
        }
        Self {
            verification,
            verified,
            toggle_state: None,
        }
    }

    pub(super) fn value(expected: &str, mut read: impl FnMut() -> Option<String>) -> Self {
        Self::check("value", || Some(read()? == expected))
    }

    pub(super) fn selection(read: impl FnMut() -> Option<bool>) -> Self {
        Self::check("selection", read)
    }

    pub(super) fn toggle(
        before: Option<ToggleState>,
        mut read: impl FnMut() -> Option<ToggleState>,
    ) -> Self {
        let mut current = None;
        let mut result = Self::check("toggle", || {
            current = read();
            Some(current? != before?)
        });
        result.toggle_state = current.map(toggle_name);
        result
    }

    pub(super) fn scroll(
        before: Option<f64>,
        down: bool,
        mut read: impl FnMut() -> Option<f64>,
    ) -> Self {
        Self::check("vertical_scroll", || {
            // UIA uses -1 when the provider does not expose a scroll position.
            let valid = |value: &f64| (0.0..=100.0).contains(value);
            let start = before.filter(valid)?;
            let end = read().filter(valid)?;
            Some(if down { end > start } else { end < start })
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn confirms_only_the_exact_value_without_echoing_it() {
        let mut reads = 0;
        let receipt = Readback::value("输入✓", || {
            reads += 1;
            Some("输入✓".to_string())
        });
        assert_eq!(reads, 1);
        assert_eq!(
            serde_json::to_value(receipt).unwrap(),
            serde_json::json!({ "verification": "value", "verified": true })
        );
        assert_eq!(
            Readback::value("ab", || Some("a".into())).verified,
            Some(false)
        );
        assert_eq!(Readback::value("", || None).verified, None);
    }

    #[test]
    fn toggle_requires_a_transition_and_selection_requires_selected() {
        use ToggleState::{Indeterminate, Off, On};
        let changed = Readback::toggle(Some(On), || Some(Indeterminate));
        assert_eq!(changed.verified, Some(true));
        assert_eq!(changed.toggle_state, Some("indeterminate"));
        assert_eq!(Readback::toggle(None, || Some(On)).verified, None);
        assert_eq!(
            Readback::toggle(Some(Off), || Some(Off)).verified,
            Some(false)
        );
        assert_eq!(Readback::selection(|| Some(true)).verified, Some(true));
        assert_eq!(Readback::selection(|| None).verified, None);
        assert_eq!(Readback::DISPATCH_ONLY.verified, None);
    }

    #[test]
    fn scroll_ignores_missing_positions_and_checks_direction() {
        assert_eq!(
            Readback::scroll(Some(-1.0), true, || Some(5.0)).verified,
            None
        );
        assert_eq!(
            Readback::scroll(Some(30.0), true, || Some(-1.0)).verified,
            None
        );
        assert_eq!(
            Readback::scroll(Some(30.0), false, || Some(5.0)).verified,
            Some(true)
        );
        assert_eq!(
            Readback::scroll(Some(30.0), true, || Some(5.0)).verified,
            Some(false)
        );
    }
}
