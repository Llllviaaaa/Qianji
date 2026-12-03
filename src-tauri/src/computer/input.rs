//! Win32 synthetic pointer and keyboard input helpers (`SendInput`, `SetCursorPos`).

use std::mem::size_of;
use std::thread;
use std::time::Duration;

use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, VkKeyScanW, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT,
    KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, MOUSEEVENTF_HWHEEL, MOUSEEVENTF_LEFTDOWN,
    MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_RIGHTDOWN,
    MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_WHEEL, MOUSEINPUT,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, SetCursorPos};

use super::window::{guard_self_window_point, is_self_window, is_self_window_close_combo};

fn mouse_input(flags: u32, mouse_data: u32) -> INPUT {
    INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                mouseData: mouse_data,
                dwFlags: flags,
                ..Default::default()
            },
        },
    }
}

fn keyboard_input(key: u16, scan: u16, flags: u32) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: key,
                wScan: scan,
                dwFlags: flags,
                ..Default::default()
            },
        },
    }
}

fn submit(inputs: &[INPUT]) -> Result<(), String> {
    let sent = unsafe {
        SendInput(
            inputs.len() as u32,
            inputs.as_ptr(),
            size_of::<INPUT>() as i32,
        )
    };
    if sent != inputs.len() as u32 {
        return Err(
            "Windows blocked synthetic input; the target may be elevated or protected".to_string(),
        );
    }
    Ok(())
}

pub(super) fn click(x: i32, y: i32, button: &str, count: u32) -> Result<(), String> {
    guard_self_window_point(x, y)?;
    move_pointer(x, y)?;
    let (down, up) = match button {
        "left" => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
        "right" => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
        "middle" => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        _ => return Err(format!("Unsupported mouse button: {button}")),
    };
    for _ in 0..count {
        submit(&[mouse_input(down, 0), mouse_input(up, 0)])?;
    }
    Ok(())
}

pub(super) fn move_pointer(x: i32, y: i32) -> Result<(), String> {
    if unsafe { SetCursorPos(x, y) } == 0 {
        return Err("Windows could not move the pointer".to_string());
    }
    Ok(())
}

pub(super) fn scroll(
    x: Option<i32>,
    y: Option<i32>,
    delta_x: i32,
    delta_y: i32,
) -> Result<(), String> {
    match (x, y) {
        (Some(x), Some(y)) => move_pointer(x, y)?,
        (None, None) => {}
        _ => return Err("scroll requires both x and y when positioning the pointer".to_string()),
    }
    if delta_x == 0 && delta_y == 0 {
        return Err("scroll requires a non-zero deltaX or deltaY".to_string());
    }
    let mut inputs = Vec::with_capacity(2);
    if delta_y != 0 {
        // The tool protocol uses positive Y for scrolling down; Win32 uses positive for up.
        inputs.push(mouse_input(
            MOUSEEVENTF_WHEEL,
            delta_y.saturating_neg().clamp(-12_000, 12_000) as u32,
        ));
    }
    if delta_x != 0 {
        inputs.push(mouse_input(
            MOUSEEVENTF_HWHEEL,
            delta_x.clamp(-12_000, 12_000) as u32,
        ));
    }
    submit(&inputs)
}

pub(super) fn drag(
    start_x: i32,
    start_y: i32,
    end_x: i32,
    end_y: i32,
    duration_ms: u64,
) -> Result<(), String> {
    guard_self_window_point(start_x, start_y)?;
    guard_self_window_point(end_x, end_y)?;
    move_pointer(start_x, start_y)?;
    submit(&[mouse_input(MOUSEEVENTF_LEFTDOWN, 0)])?;
    let steps = (duration_ms / 16).clamp(2, 120);
    for step in 1..=steps {
        let progress = step as f64 / steps as f64;
        let x = start_x + ((end_x - start_x) as f64 * progress).round() as i32;
        let y = start_y + ((end_y - start_y) as f64 * progress).round() as i32;
        if let Err(error) = move_pointer(x, y) {
            let _ = submit(&[mouse_input(MOUSEEVENTF_LEFTUP, 0)]);
            return Err(error);
        }
        thread::sleep(Duration::from_millis((duration_ms / steps).max(1)));
    }
    submit(&[mouse_input(MOUSEEVENTF_LEFTUP, 0)])
}

pub(super) fn type_text(text: &str) -> Result<(), String> {
    for code_unit in text.encode_utf16() {
        submit(&[
            keyboard_input(0, code_unit, KEYEVENTF_UNICODE),
            keyboard_input(0, code_unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP),
        ])?;
    }
    Ok(())
}

pub(super) fn press_combo(combo: &str) -> Result<(), String> {
    let parts = combo
        .split('+')
        .map(|part| part.trim().to_uppercase())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>();
    let (key_name, modifier_names) = parts
        .split_last()
        .ok_or_else(|| "Key combination is empty".to_string())?;
    let mut modifiers = Vec::new();
    for modifier in modifier_names {
        modifiers.push(match modifier.as_str() {
            "CTRL" | "CONTROL" => 0x11,
            "SHIFT" => 0x10,
            "ALT" => 0x12,
            "WIN" | "META" => 0x5B,
            _ => return Err(format!("Unsupported modifier: {modifier}")),
        });
    }
    let key = resolve_key(key_name)?;
    let foreground = unsafe { GetForegroundWindow() };
    if !foreground.is_null()
        && is_self_window(foreground)
        && is_self_window_close_combo(&modifiers, key_name, key)
    {
        return Err(format!(
            "Refusing to send window-close/minimize shortcut ({combo}) while Qianji is focused"
        ));
    }
    let mut inputs = Vec::new();
    for modifier in &modifiers {
        inputs.push(keyboard_input(*modifier, 0, 0));
    }
    inputs.push(keyboard_input(key, 0, 0));
    inputs.push(keyboard_input(key, 0, KEYEVENTF_KEYUP));
    for modifier in modifiers.iter().rev() {
        inputs.push(keyboard_input(*modifier, 0, KEYEVENTF_KEYUP));
    }
    submit(&inputs)
}

fn resolve_key(name: &str) -> Result<u16, String> {
    let named = match name {
        "ENTER" => Some(0x0D),
        "TAB" => Some(0x09),
        "ESC" | "ESCAPE" => Some(0x1B),
        "SPACE" => Some(0x20),
        "BACKSPACE" => Some(0x08),
        "DELETE" => Some(0x2E),
        "UP" => Some(0x26),
        "DOWN" => Some(0x28),
        "LEFT" => Some(0x25),
        "RIGHT" => Some(0x27),
        "HOME" => Some(0x24),
        "END" => Some(0x23),
        "PAGEUP" => Some(0x21),
        "PAGEDOWN" => Some(0x22),
        "F1" => Some(0x70),
        "F2" => Some(0x71),
        "F3" => Some(0x72),
        "F4" => Some(0x73),
        "F5" => Some(0x74),
        "F6" => Some(0x75),
        "F7" => Some(0x76),
        "F8" => Some(0x77),
        "F9" => Some(0x78),
        "F10" => Some(0x79),
        "F11" => Some(0x7A),
        "F12" => Some(0x7B),
        _ => None,
    };
    if let Some(key) = named {
        return Ok(key);
    }
    let mut chars = name.encode_utf16();
    if let (Some(character), None) = (chars.next(), chars.next()) {
        let mapped = unsafe { VkKeyScanW(character) };
        if mapped != -1 {
            return Ok(mapped as u16 & 0xff);
        }
    }
    Err(format!("Unsupported key: {name}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_named_keys() {
        assert_eq!(resolve_key("ENTER").unwrap(), 0x0D);
        assert_eq!(resolve_key("F12").unwrap(), 0x7B);
    }
}
