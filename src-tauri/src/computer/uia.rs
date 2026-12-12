//! Windows UI Automation tree observation and semantic element actions.

use serde::Serialize;
use uiautomation::core::UICacheRequest;
use uiautomation::patterns::{
    UIInvokePattern, UIPatternType, UIScrollItemPattern, UIScrollPattern, UISelectionItemPattern,
    UITogglePattern, UIValuePattern,
};
use uiautomation::types::{Handle, ScrollAmount, UIProperty};
use uiautomation::{UIAutomation, UIElement};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
};
use windows::Win32::UI::Accessibility::{CUIAutomation8, IUIAutomation, IUIAutomation2};
use windows_sys::Win32::Foundation::HWND;

use super::verification::{toggle_name, Readback};
use super::window::{guard_self_window_element, is_self_window};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ElementBounds {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ElementInfo {
    #[serde(rename = "ref")]
    target_ref: String,
    role: String,
    name: String,
    value: Option<String>,
    bounds: ElementBounds,
    enabled: bool,
    focused: bool,
    focusable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    toggle_state: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    selected: Option<bool>,
    patterns: Vec<&'static str>,
}

fn element_ref(handle: HWND, runtime_id: &[i32]) -> String {
    let runtime_id = runtime_id
        .iter()
        .map(i32::to_string)
        .collect::<Vec<_>>()
        .join(".");
    format!("uia:{}:{runtime_id}", handle as usize)
}

// Fetch properties with the tree walk, avoiding a cross-process round trip per
// property. Keep the scope at one element so large lists remain bounded.
fn observation_cache(automation: &UIAutomation) -> uiautomation::Result<UICacheRequest> {
    let cache = automation.create_cache_request()?;
    for prop in [
        UIProperty::IsOffscreen,
        UIProperty::BoundingRectangle,
        UIProperty::Name,
        UIProperty::LocalizedControlType,
        UIProperty::IsPassword,
        UIProperty::IsEnabled,
        UIProperty::HasKeyboardFocus,
        UIProperty::IsKeyboardFocusable,
        UIProperty::ValueIsReadOnly,
        UIProperty::ToggleToggleState,
        UIProperty::SelectionItemIsSelected,
        UIProperty::ScrollVerticallyScrollable,
    ] {
        cache.add_property(prop)?;
    }
    for pattern in [
        UIPatternType::Invoke,
        UIPatternType::Value,
        UIPatternType::SelectionItem,
        UIPatternType::Toggle,
        UIPatternType::Scroll,
        UIPatternType::ScrollItem,
    ] {
        cache.add_pattern(pattern)?;
    }
    Ok(cache)
}

fn element_info(handle: HWND, element: &UIElement) -> Option<ElementInfo> {
    if element.is_cached_offscreen().unwrap_or(false) {
        return None;
    }
    let rect = element.get_cached_bounding_rectangle().ok()?;
    let width = rect.get_right() - rect.get_left();
    let height = rect.get_bottom() - rect.get_top();
    if width <= 0 || height <= 0 {
        return None;
    }
    let runtime_id = element.get_runtime_id().ok()?;
    // Some legacy providers return an empty array for every list item.
    // Such a ref cannot identify any one of those controls on the next call.
    if runtime_id.is_empty() {
        return None;
    }
    let name = element.get_cached_name().unwrap_or_default();
    let role = element
        .get_cached_localized_control_type()
        .unwrap_or_else(|_| "control".to_string());
    let value_pattern = element
        .get_cached_pattern::<UIValuePattern>()
        .ok()
        .filter(|_| !element.is_cached_password().unwrap_or(true));
    let mut patterns = Vec::new();
    if element.get_cached_pattern::<UIInvokePattern>().is_ok() {
        patterns.push("invoke");
    }
    if value_pattern
        .as_ref()
        .is_some_and(|p| !p.cached_is_readonly().unwrap_or(true))
    {
        patterns.push("value");
    }
    let selection = element.get_cached_pattern::<UISelectionItemPattern>().ok();
    if selection.is_some() {
        patterns.push("select");
    }
    let toggle = element.get_cached_pattern::<UITogglePattern>().ok();
    if toggle.is_some() {
        patterns.push("toggle");
    }
    if element.get_cached_pattern::<UIScrollItemPattern>().is_ok() {
        patterns.push("scroll");
    }
    if element
        .get_cached_pattern::<UIScrollPattern>()
        .is_ok_and(|p| p.is_cached_vertically_scrollable().unwrap_or(false))
    {
        patterns.push("scroll_y");
    }
    let value = value_pattern
        .and_then(|pattern| pattern.get_value().ok())
        .filter(|value| !value.is_empty())
        .map(|value| value.chars().take(500).collect());
    if name.is_empty() && value.is_none() && patterns.is_empty() {
        return None;
    }
    Some(ElementInfo {
        target_ref: element_ref(handle, &runtime_id),
        role,
        name,
        value,
        bounds: ElementBounds {
            x: rect.get_left(),
            y: rect.get_top(),
            width,
            height,
        },
        enabled: element.is_cached_enabled().unwrap_or(false),
        focused: element.has_cached_keyboard_focus().unwrap_or(false),
        focusable: element.is_cached_keyboard_focusable().unwrap_or(false),
        selected: selection.and_then(|p| p.is_cached_selected().ok()),
        toggle_state: toggle
            .and_then(|p| p.get_cached_toggle_state().ok())
            .map(toggle_name),
        patterns,
    })
}

fn walk_elements(
    automation: &UIAutomation,
    handle: HWND,
    root: UIElement,
    cache: &UICacheRequest,
    max_elements: usize,
) -> Result<Vec<ElementInfo>, String> {
    let walker = automation
        .get_control_view_walker()
        .map_err(|err| format!("Could not create UI Automation tree walker: {err}"))?;
    let mut elements = Vec::new();
    let mut stack = vec![(root, 0_usize)];
    let mut visited = 0_usize;
    while let Some((element, depth)) = stack.pop() {
        visited += 1;
        if visited > 4_000 || elements.len() >= max_elements {
            break;
        }
        if let Some(info) = element_info(handle, &element) {
            elements.push(info);
        }
        if depth > 0 {
            if let Ok(sibling) = walker.get_next_sibling_build_cache(&element, cache) {
                stack.push((sibling, depth));
            }
        }
        if depth < 16 {
            if let Ok(child) = walker.get_first_child_build_cache(&element, cache) {
                stack.push((child, depth + 1));
            }
        }
    }
    Ok(elements)
}

pub(super) fn observe_elements(
    (handle, title): (HWND, String),
    max_elements: usize,
) -> Result<(Vec<ElementInfo>, String, String), String> {
    let apartment = ComApartment::init()?;
    let automation = apartment.background_client()?;
    let cache = observation_cache(&automation)
        .map_err(|err| format!("Could not prepare UI Automation: {err}"))?;
    let root = automation
        .element_from_handle_build_cache(Handle::from(handle as isize), &cache)
        .map_err(|err| format!("Could not inspect the target window: {err}"))?;
    let elements = walk_elements(&automation, handle, root, &cache, max_elements)?;
    Ok((elements, title, (handle as usize).to_string()))
}

fn parse_element_ref(target_ref: &str) -> Result<(HWND, Vec<i32>), String> {
    let mut parts = target_ref.splitn(3, ':');
    if parts.next() != Some("uia") {
        return Err("Unsupported element ref; take a fresh observation".to_string());
    }
    let handle = parts
        .next()
        .ok_or("Element ref is missing a window handle")?
        .parse::<usize>()
        .map(|value| value as HWND)
        .map_err(|_| "Element ref contains an invalid window handle".to_string())?;
    let runtime_id = parts
        .next()
        .ok_or("Element ref is missing a runtime id")?
        .split('.')
        .map(|part| {
            part.parse::<i32>()
                .map_err(|_| "Element ref contains an invalid runtime id".to_string())
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok((handle, runtime_id))
}

fn find_element(automation: &UIAutomation, target_ref: &str) -> Result<UIElement, String> {
    let (handle, wanted_runtime_id) = parse_element_ref(target_ref)?;
    let root = automation
        .element_from_handle(Handle::from(handle as isize))
        .map_err(|err| format!("The referenced window is no longer available: {err}"))?;
    let walker = automation
        .get_control_view_walker()
        .map_err(|err| format!("Could not create UI Automation tree walker: {err}"))?;
    let mut stack = vec![(root, 0_usize)];
    let mut visited = 0_usize;
    while let Some((element, depth)) = stack.pop() {
        visited += 1;
        if visited > 8_000 {
            break;
        }
        if element.get_runtime_id().ok().as_deref() == Some(wanted_runtime_id.as_slice()) {
            return Ok(element);
        }
        if depth > 0 {
            if let Ok(sibling) = walker.get_next_sibling(&element) {
                stack.push((sibling, depth));
            }
        }
        if depth < 20 {
            if let Ok(child) = walker.get_first_child(&element) {
                stack.push((child, depth + 1));
            }
        }
    }
    Err("The UI element ref is stale; take a fresh observation".to_string())
}

struct ComApartment;

impl Drop for ComApartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}

impl ComApartment {
    fn init() -> Result<Self, String> {
        unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).ok() }
            .map_err(|err| format!("Could not initialize COM: {err}"))?;
        Ok(Self)
    }

    // The default UIA client attempts to focus the element before Invoke/SetValue.
    // Require a client that can disable this behavior, even for full-access sessions.
    fn background_client(&self) -> Result<UIAutomation, String> {
        let client: IUIAutomation2 =
            unsafe { CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER) }.map_err(
                |err| format!("Could not create background UI Automation client: {err}"),
            )?;
        unsafe { client.SetAutoSetFocus(false) }
            .map_err(|err| format!("Could not disable UI Automation auto-focus: {err}"))?;
        Ok(UIAutomation::from(IUIAutomation::from(client)))
    }
}

pub(super) fn perform_window_action(
    handle: HWND,
    action: &str,
    target_ref: &str,
    text: Option<&str>,
    delta_y: Option<i32>,
) -> Result<Readback, String> {
    if parse_element_ref(target_ref)?.0 != handle {
        return Err("Element belongs to a different window".to_string());
    }
    if !matches!(
        action,
        "invoke" | "toggle" | "select" | "set_value" | "scroll_y" | "scroll_element"
    ) {
        return Err(format!("Unsupported background action: {action}"));
    }
    let apartment = ComApartment::init()?;
    let automation = apartment.background_client()?;
    let element = find_element(&automation, target_ref)?;
    if !element.is_enabled().unwrap_or(false) || element.is_offscreen().unwrap_or(true) {
        return Err("Control disabled or no longer visible; inspect the window again".to_string());
    }
    if action == "scroll_y" {
        let delta = delta_y.unwrap_or_default();
        let amount = match delta {
            0 => return Err("scroll_y requires non-zero deltaY".to_string()),
            ..=-360 => ScrollAmount::LargeDecrement,
            -359..=-1 => ScrollAmount::SmallDecrement,
            1..=359 => ScrollAmount::SmallIncrement,
            _ => ScrollAmount::LargeIncrement,
        };
        let pattern = element
            .get_pattern::<UIScrollPattern>()
            .map_err(|err| format!("UI element does not support scrolling: {err}"))?;
        let before = pattern.get_vertical_scroll_percent().ok();
        pattern
            .scroll(ScrollAmount::NoAmount, amount)
            .map_err(|err| format!("Could not scroll background control: {err}"))?;
        return Ok(Readback::scroll(before, delta > 0, || {
            pattern.get_vertical_scroll_percent().ok()
        }));
    }
    apply_pattern(handle, &element, action, text)
}

pub(super) fn perform_element_action(
    action: &str,
    target_ref: &str,
    text: Option<&str>,
) -> Result<(), String> {
    let (handle, _) = parse_element_ref(target_ref)?;
    let apartment = ComApartment::init()?;
    let automation = apartment.background_client()?;
    let element = find_element(&automation, target_ref)?;
    if action == "focus_element" {
        return element
            .set_focus()
            .map_err(|err| format!("Could not focus UI element: {err}"));
    }
    apply_pattern(handle, &element, action, text).map(|_| ())
}

fn apply_pattern(
    handle: HWND,
    element: &UIElement,
    action: &str,
    text: Option<&str>,
) -> Result<Readback, String> {
    if matches!(action, "invoke" | "select" | "toggle") && is_self_window(handle) {
        guard_self_window_element(handle, element)?;
    }
    match action {
        "invoke" => element
            .get_pattern::<UIInvokePattern>()
            .and_then(|pattern| pattern.invoke())
            .map(|_| Readback::DISPATCH_ONLY)
            .map_err(|err| format!("Could not invoke UI element without pointer input: {err}")),
        "set_value" => {
            if element.is_password().unwrap_or(true) {
                return Err("Refusing to set a protected field".to_string());
            }
            let pattern = element
                .get_pattern::<UIValuePattern>()
                .map_err(|err| format!("UI element does not support setting a value: {err}"))?;
            if pattern.is_readonly().unwrap_or(true) {
                return Err("Refusing to change a read-only control".to_string());
            }
            let expected = text.ok_or("set_value requires text")?;
            pattern
                .set_value(expected)
                .map_err(|err| format!("Could not set UI element value: {err}"))?;
            Ok(Readback::value(expected, || {
                if element.is_password().unwrap_or(true) {
                    return None;
                }
                pattern.get_value().ok()
            }))
        }
        "toggle" => {
            let pattern = element
                .get_pattern::<UITogglePattern>()
                .map_err(|err| format!("UI element does not support toggle: {err}"))?;
            let before = pattern.get_toggle_state().ok();
            pattern
                .toggle()
                .map_err(|err| format!("Could not toggle UI element: {err}"))?;
            Ok(Readback::toggle(before, || pattern.get_toggle_state().ok()))
        }
        "select" => {
            let pattern = element
                .get_pattern::<UISelectionItemPattern>()
                .map_err(|err| format!("UI element does not support selection: {err}"))?;
            pattern
                .select()
                .map_err(|err| format!("Could not select UI element: {err}"))?;
            Ok(Readback::selection(|| pattern.is_selected().ok()))
        }
        "scroll_element" => element
            .get_pattern::<UIScrollItemPattern>()
            .map_err(|err| format!("UI element does not support scroll into view: {err}"))?
            .scroll_into_view()
            .map(|_| Readback::DISPATCH_ONLY)
            .map_err(|err| format!("Could not scroll UI element into view: {err}")),
        _ => Err(format!("Unsupported UI element action: {action}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_stable_element_refs() {
        let (handle, runtime_id) = parse_element_ref("uia:1234:42.-7.99").unwrap();
        assert_eq!(handle as usize, 1234);
        assert_eq!(runtime_id, vec![42, -7, 99]);
        assert!(parse_element_ref("css:button").is_err());
        assert!(parse_element_ref("uia:1234:").is_err());
    }

    #[test]
    fn background_actions_reject_cross_window_refs_and_focus_before_lookup() {
        let handle = 1234_usize as HWND;
        assert!(
            perform_window_action(handle, "invoke", "uia:9876:1", None, None)
                .unwrap_err()
                .contains("different window")
        );
        for op in [
            "click",
            "focus_element",
            "focus_window",
            "type",
            "key",
            "move",
        ] {
            assert!(perform_window_action(handle, op, "uia:1234:1", None, None)
                .unwrap_err()
                .contains("Unsupported background"));
        }
    }
}
