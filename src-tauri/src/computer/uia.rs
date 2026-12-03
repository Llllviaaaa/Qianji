//! Windows UI Automation tree observation and semantic element actions.

use serde::Serialize;
use uiautomation::patterns::{
    UIInvokePattern, UIScrollItemPattern, UISelectionItemPattern, UITogglePattern, UIValuePattern,
};
use uiautomation::types::Handle;
use uiautomation::{UIAutomation, UIElement};
use windows_sys::Win32::Foundation::HWND;

use super::input::click;
use super::window::{guard_self_window_element, is_self_window, target_window};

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

fn element_info(handle: HWND, element: &UIElement) -> Option<ElementInfo> {
    if element.is_offscreen().unwrap_or(false) {
        return None;
    }
    let rect = element.get_bounding_rectangle().ok()?;
    let width = rect.get_right() - rect.get_left();
    let height = rect.get_bottom() - rect.get_top();
    if width <= 0 || height <= 0 {
        return None;
    }
    let runtime_id = element.get_runtime_id().ok()?;
    let name = element.get_name().unwrap_or_default();
    let role = element
        .get_localized_control_type()
        .unwrap_or_else(|_| "control".to_string());
    let invoke = element.get_pattern::<UIInvokePattern>().ok();
    let value_pattern = element.get_pattern::<UIValuePattern>().ok();
    let selection = element.get_pattern::<UISelectionItemPattern>().ok();
    let toggle = element.get_pattern::<UITogglePattern>().ok();
    let scroll_item = element.get_pattern::<UIScrollItemPattern>().ok();
    let mut patterns = Vec::new();
    if invoke.is_some() {
        patterns.push("invoke");
    }
    if value_pattern.is_some() {
        patterns.push("value");
    }
    if selection.is_some() {
        patterns.push("select");
    }
    if toggle.is_some() {
        patterns.push("toggle");
    }
    if scroll_item.is_some() {
        patterns.push("scroll");
    }
    let value = if element.is_password().unwrap_or(false) {
        None
    } else {
        value_pattern
            .and_then(|pattern| pattern.get_value().ok())
            .filter(|value| !value.is_empty())
            .map(|value| value.chars().take(500).collect())
    };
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
        enabled: element.is_enabled().unwrap_or(false),
        focused: element.has_keyboard_focus().unwrap_or(false),
        focusable: element.is_keyboard_focusable().unwrap_or(false),
        patterns,
    })
}

fn walk_elements(
    automation: &UIAutomation,
    handle: HWND,
    root: UIElement,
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
        if depth >= 16 {
            continue;
        }
        let mut children = Vec::new();
        let mut child = walker.get_first_child(&element).ok();
        while let Some(current) = child {
            child = walker.get_next_sibling(&current).ok();
            children.push(current);
            if children.len() >= 1_000 {
                break;
            }
        }
        for child in children.into_iter().rev() {
            stack.push((child, depth + 1));
        }
    }
    Ok(elements)
}

pub(super) fn observe_elements(
    window_title: Option<&str>,
    max_elements: usize,
) -> Result<(Vec<ElementInfo>, String, String), String> {
    let (handle, title) = target_window(window_title)?;
    let automation = UIAutomation::new()
        .map_err(|err| format!("Could not initialize Windows UI Automation: {err}"))?;
    let root = automation
        .element_from_handle(Handle::from(handle as isize))
        .map_err(|err| format!("Could not inspect the target window: {err}"))?;
    let elements = walk_elements(&automation, handle, root, max_elements)?;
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

fn find_element(target_ref: &str) -> Result<UIElement, String> {
    let (handle, wanted_runtime_id) = parse_element_ref(target_ref)?;
    let automation = UIAutomation::new()
        .map_err(|err| format!("Could not initialize Windows UI Automation: {err}"))?;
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
        if depth >= 20 {
            continue;
        }
        let mut children = Vec::new();
        let mut child = walker.get_first_child(&element).ok();
        while let Some(current) = child {
            child = walker.get_next_sibling(&current).ok();
            children.push(current);
            if children.len() >= 2_000 {
                break;
            }
        }
        for child in children.into_iter().rev() {
            stack.push((child, depth + 1));
        }
    }
    Err("The UI element ref is stale; take a fresh observation".to_string())
}

pub(super) fn perform_element_action(
    action: &str,
    target_ref: &str,
    text: Option<&str>,
) -> Result<(), String> {
    let (handle, _) = parse_element_ref(target_ref)?;
    let element = find_element(target_ref)?;
    if matches!(action, "invoke" | "select" | "toggle") && is_self_window(handle) {
        guard_self_window_element(handle, &element)?;
    }
    match action {
        "invoke" => match element.get_pattern::<UIInvokePattern>() {
            Ok(pattern) => pattern
                .invoke()
                .map_err(|err| format!("Could not invoke UI element: {err}")),
            Err(_) => {
                let point = element
                    .get_clickable_point()
                    .map_err(|err| {
                        format!("UI element has no invoke pattern or click point: {err}")
                    })?
                    .ok_or("UI element has no invoke pattern or click point")?;
                click(point.get_x(), point.get_y(), "left", 1)
            }
        },
        "set_value" => element
            .get_pattern::<UIValuePattern>()
            .map_err(|err| format!("UI element does not support setting a value: {err}"))?
            .set_value(text.ok_or("set_value requires text")?)
            .map_err(|err| format!("Could not set UI element value: {err}")),
        "toggle" => element
            .get_pattern::<UITogglePattern>()
            .map_err(|err| format!("UI element does not support toggle: {err}"))?
            .toggle()
            .map_err(|err| format!("Could not toggle UI element: {err}")),
        "select" => element
            .get_pattern::<UISelectionItemPattern>()
            .map_err(|err| format!("UI element does not support selection: {err}"))?
            .select()
            .map_err(|err| format!("Could not select UI element: {err}")),
        "focus_element" => element
            .set_focus()
            .map_err(|err| format!("Could not focus UI element: {err}")),
        "scroll_element" => element
            .get_pattern::<UIScrollItemPattern>()
            .map_err(|err| format!("UI element does not support scroll into view: {err}"))?
            .scroll_into_view()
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
    }
}
