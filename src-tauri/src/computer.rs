//! Native Windows Computer Use helper (`--computer-helper` CLI mode).
//!
//! Reads a JSON request from stdin, dispatches to screen capture, window control,
//! UI Automation, or synthetic input, and writes a JSON response to stdout.

mod capture;
mod input;
mod uia;
mod verification;
mod window;

use std::io::{self, Read};
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use windows_sys::Win32::UI::HiDpi::{
    SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
};

use capture::{capture_screen, capture_window, desktop_bounds, Capture, DesktopBounds};
use input::{click, drag, move_pointer, press_combo, scroll, type_text};
use uia::{observe_elements, perform_element_action, perform_window_action, ElementInfo};
use window::{checked_window, focus_window, list_windows, target_window, WindowInfo};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    action: String,
    x: Option<i32>,
    y: Option<i32>,
    end_x: Option<i32>,
    end_y: Option<i32>,
    delta_x: Option<i32>,
    delta_y: Option<i32>,
    duration_ms: Option<u64>,
    button: Option<String>,
    count: Option<u32>,
    text: Option<String>,
    key: Option<String>,
    window_title: Option<String>,
    window_handle: Option<String>,
    process_id: Option<u32>,
    op: Option<String>,
    #[serde(rename = "ref")]
    target_ref: Option<String>,
    max_elements: Option<usize>,
    actions: Option<Vec<Request>>,
}

#[derive(Serialize)]
#[serde(untagged)]
enum Response {
    Capture(Capture),
    Windows {
        windows: Vec<WindowInfo>,
        screen: DesktopBounds,
    },
    Observation {
        elements: Vec<ElementInfo>,
        #[serde(rename = "windowTitle")]
        window_title: String,
        #[serde(rename = "windowHandle")]
        window_handle: String,
    },
    Batch {
        ok: bool,
        completed: usize,
    },
    WindowAction {
        ok: bool,
        #[serde(flatten)]
        readback: verification::Readback,
    },
    Ok {
        ok: bool,
    },
    Error {
        ok: bool,
        error: String,
    },
}

pub fn run() -> i32 {
    // Helper mode exits before Tauri initializes its normal DPI handling. Set it here so
    // screenshots and input coordinates use physical virtual-screen pixels on scaled displays.
    unsafe {
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    let result = read_request_value().and_then(handle_json);
    match result {
        Ok(response) => {
            println!(
                "{}",
                serde_json::to_string(&response).unwrap_or_else(|_| {
                    r#"{"ok":false,"error":"Could not serialize helper response"}"#.to_string()
                })
            );
            0
        }
        Err(error) => {
            println!(
                "{}",
                serde_json::to_string(&Response::Error { ok: false, error }).unwrap_or_else(|_| {
                    r#"{"ok":false,"error":"Computer helper failed"}"#.to_string()
                })
            );
            1
        }
    }
}

fn read_request_value() -> Result<serde_json::Value, String> {
    let mut input = String::new();
    io::stdin()
        .read_to_string(&mut input)
        .map_err(|err| format!("Could not read helper request: {err}"))?;
    serde_json::from_str(&input).map_err(|err| format!("Invalid helper request: {err}"))
}

fn handle_json(value: serde_json::Value) -> Result<Response, String> {
    let request = serde_json::from_value::<Request>(value)
        .map_err(|err| format!("Invalid helper request: {err}"))?;
    handle(request)
}

fn handle(request: Request) -> Result<Response, String> {
    let pinned = || {
        checked_window(
            request
                .window_handle
                .as_deref()
                .ok_or("windowHandle required")?,
            request.process_id.ok_or("processId required")?,
        )
    };
    match request.action.as_str() {
        "screenshot" => capture_screen(request.window_title.as_deref()).map(Response::Capture),
        "screenshot_window" => capture_window(pinned()?.0).map(Response::Capture),
        "list_windows" => Ok(Response::Windows {
            windows: list_windows()?,
            screen: desktop_bounds(),
        }),
        "observe" | "observe_window" => {
            let target = if request.action == "observe_window" {
                pinned()?
            } else {
                target_window(request.window_title.as_deref())?
            };
            let (elements, window_title, window_handle) =
                observe_elements(target, request.max_elements.unwrap_or(200).clamp(1, 500))?;
            Ok(Response::Observation {
                elements,
                window_title,
                window_handle,
            })
        }
        // Separate opcode so an older helper fails closed instead of ignoring
        // the window constraint and performing a physical click.
        "window_action" => {
            let readback = perform_window_action(
                pinned()?.0,
                request.op.as_deref().ok_or("window_action requires op")?,
                request
                    .target_ref
                    .as_deref()
                    .ok_or("window_action requires ref")?,
                request.text.as_deref(),
                request.delta_y,
            )?;
            Ok(Response::WindowAction { ok: true, readback })
        }
        "batch" => {
            let actions = request.actions.ok_or("batch requires actions")?;
            if actions.is_empty() || actions.len() > 20 {
                return Err("batch requires between 1 and 20 actions".to_string());
            }
            let total_duration = actions
                .iter()
                .filter(|action| action.action == "wait" || action.action == "drag")
                .map(|action| {
                    action
                        .duration_ms
                        .unwrap_or(if action.action == "wait" { 1_000 } else { 500 })
                })
                .fold(0_u64, u64::saturating_add);
            if total_duration > 30_000 {
                return Err("batch wait and drag duration must not exceed 30000ms".to_string());
            }
            let completed = actions.len();
            for (index, action) in actions.into_iter().enumerate() {
                if [
                    "batch",
                    "screenshot",
                    "screenshot_window",
                    "list_windows",
                    "observe",
                    "observe_window",
                ]
                .contains(&action.action.as_str())
                {
                    return Err(format!(
                        "batch action {} ({}) is not an atomic action",
                        index + 1,
                        action.action
                    ));
                }
                let name = action.action.clone();
                handle(action).map_err(|error| {
                    format!("batch action {} ({name}) failed: {error}", index + 1)
                })?;
            }
            Ok(Response::Batch {
                ok: true,
                completed,
            })
        }
        "focus_window" => {
            focus_window(request.window_title.as_deref().unwrap_or_default())?;
            Ok(Response::Ok { ok: true })
        }
        "click" | "double_click" => {
            click(
                request.x.ok_or("click requires x")?,
                request.y.ok_or("click requires y")?,
                request.button.as_deref().unwrap_or("left"),
                if request.action == "double_click" {
                    2
                } else {
                    request.count.unwrap_or(1).clamp(1, 2)
                },
            )?;
            Ok(Response::Ok { ok: true })
        }
        "move" => {
            move_pointer(
                request.x.ok_or("move requires x")?,
                request.y.ok_or("move requires y")?,
            )?;
            Ok(Response::Ok { ok: true })
        }
        "scroll" => {
            scroll(
                request.x,
                request.y,
                request.delta_x.unwrap_or_default(),
                request.delta_y.unwrap_or_default(),
            )?;
            Ok(Response::Ok { ok: true })
        }
        "drag" => {
            drag(
                request.x.ok_or("drag requires x")?,
                request.y.ok_or("drag requires y")?,
                request.end_x.ok_or("drag requires endX")?,
                request.end_y.ok_or("drag requires endY")?,
                request.duration_ms.unwrap_or(500).clamp(50, 5_000),
            )?;
            Ok(Response::Ok { ok: true })
        }
        "type" => {
            type_text(request.text.as_deref().ok_or("type requires text")?)?;
            Ok(Response::Ok { ok: true })
        }
        "key" | "keypress" => {
            press_combo(request.key.as_deref().ok_or("key requires key")?)?;
            Ok(Response::Ok { ok: true })
        }
        "wait" => {
            thread::sleep(Duration::from_millis(
                request.duration_ms.unwrap_or(1_000).clamp(0, 30_000),
            ));
            Ok(Response::Ok { ok: true })
        }
        "invoke" | "set_value" | "toggle" | "select" | "focus_element" | "scroll_element" => {
            perform_element_action(
                request.action.as_str(),
                request
                    .target_ref
                    .as_deref()
                    .ok_or("element action requires ref")?,
                request.text.as_deref(),
            )?;
            Ok(Response::Ok { ok: true })
        }
        _ => Err(format!("Unsupported computer action: {}", request.action)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn executes_native_batch_in_order() {
        let request = serde_json::from_value::<Request>(serde_json::json!({
            "action": "batch",
            "actions": [
                { "action": "wait", "durationMs": 0 },
                { "action": "wait", "durationMs": 0 }
            ]
        }))
        .unwrap();
        assert!(matches!(
            handle(request).unwrap(),
            Response::Batch {
                ok: true,
                completed: 2
            }
        ));
    }

    #[test]
    fn rejects_nested_or_unbounded_batches() {
        let nested = serde_json::from_value::<Request>(serde_json::json!({
            "action": "batch",
            "actions": [{ "action": "batch", "actions": [{ "action": "wait" }] }]
        }))
        .unwrap();
        let nested_error = match handle(nested) {
            Err(error) => error,
            Ok(_) => panic!("nested batch should fail"),
        };
        assert!(nested_error.contains("not an atomic action"));

        let too_long = serde_json::from_value::<Request>(serde_json::json!({
            "action": "batch",
            "actions": [
                { "action": "wait", "durationMs": 20000 },
                { "action": "wait", "durationMs": 20000 }
            ]
        }))
        .unwrap();
        let duration_error = match handle(too_long) {
            Err(error) => error,
            Ok(_) => panic!("unbounded batch should fail"),
        };
        assert!(duration_error.contains("must not exceed"));
    }
}
