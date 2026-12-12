//! Screen and window capture via Windows Graphics Capture (WGC) with GDI BitBlt fallback.

use std::mem::{size_of, zeroed};
use std::ptr::null_mut;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine;
use serde::Serialize;
use windows_capture::capture::{Context, GraphicsCaptureApiHandler};
use windows_capture::frame::Frame;
use windows_capture::graphics_capture_api::InternalCaptureControl;
use windows_capture::settings::{
    ColorFormat, CursorCaptureSettings, DirtyRegionSettings, DrawBorderSettings,
    MinimumUpdateIntervalSettings, SecondaryWindowSettings, Settings,
};
use windows_capture::window::Window as CaptureWindow;
use windows_sys::Win32::Foundation::{HWND, RECT};
use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows_sys::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits,
    ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, DIB_RGB_COLORS,
    SRCCOPY,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
};

use super::window::find_window;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Capture {
    data: String,
    mime_type: &'static str,
    width: i32,
    height: i32,
    left: i32,
    top: i32,
    image_width: u32,
    image_height: u32,
    scale_x: f64,
    scale_y: f64,
    capture_backend: &'static str,
    frame_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    capture_fallback: Option<String>,
}

struct RawFrame {
    bgra: Vec<u8>,
    width: u32,
    height: u32,
    left: i32,
    top: i32,
}

#[derive(Clone)]
struct WgcCaptureFlags {
    output: Arc<Mutex<WgcCaptureState>>,
    expected_width: u32,
    expected_height: u32,
}

#[derive(Default)]
struct WgcCaptureState {
    latest: Option<RawFrame>,
    frames_seen: u32,
}

struct SingleFrameCapture {
    flags: WgcCaptureFlags,
}

impl GraphicsCaptureApiHandler for SingleFrameCapture {
    type Flags = WgcCaptureFlags;
    type Error = String;

    fn new(context: Context<Self::Flags>) -> Result<Self, Self::Error> {
        Ok(Self {
            flags: context.flags,
        })
    }

    fn on_frame_arrived(
        &mut self,
        frame: &mut Frame,
        capture_control: InternalCaptureControl,
    ) -> Result<(), Self::Error> {
        let width = frame.width();
        let height = frame.height();
        if width == 0 || height == 0 {
            return Err("Windows Graphics Capture returned an empty frame".to_string());
        }
        let frame_buffer = frame
            .buffer()
            .map_err(|err| format!("Could not map the Windows Graphics Capture frame: {err}"))?;
        let mut unpadded = Vec::new();
        let bgra = frame_buffer.as_nopadding_buffer(&mut unpadded).to_vec();
        let mut output = self
            .flags
            .output
            .lock()
            .map_err(|_| "Windows Graphics Capture output lock was poisoned".to_string())?;
        output.frames_seen += 1;
        output.latest = Some(RawFrame {
            bgra,
            width,
            height,
            left: 0,
            top: 0,
        });
        if (width == self.flags.expected_width && height == self.flags.expected_height)
            || output.frames_seen >= 2
        {
            capture_control.stop();
        }
        Ok(())
    }
}

#[derive(Serialize)]
pub(super) struct DesktopBounds {
    left: i32,
    top: i32,
    width: i32,
    height: i32,
}

pub(super) fn desktop_bounds() -> DesktopBounds {
    DesktopBounds {
        left: unsafe { GetSystemMetrics(SM_XVIRTUALSCREEN) },
        top: unsafe { GetSystemMetrics(SM_YVIRTUALSCREEN) },
        width: unsafe { GetSystemMetrics(SM_CXVIRTUALSCREEN) },
        height: unsafe { GetSystemMetrics(SM_CYVIRTUALSCREEN) },
    }
}

/// A desktop crop could reveal unrelated windows covering the target.
/// For a pinned background window return only that window's own frame.
pub(super) fn capture_window(handle: HWND) -> Result<Capture, String> {
    let frame = capture_window_wgc(handle)?;
    encode_capture(
        &frame.bgra,
        frame.width,
        frame.height,
        frame.left,
        frame.top,
        "wgc",
        None,
    )
}

pub(super) fn capture_screen(window_title: Option<&str>) -> Result<Capture, String> {
    let DesktopBounds {
        left: virtual_left,
        top: virtual_top,
        width: virtual_width,
        height: virtual_height,
    } = desktop_bounds();
    let window = window_title
        .filter(|title| !title.trim().is_empty())
        .map(find_window)
        .transpose()?;
    let mut capture_fallback = None;
    if let Some(window) = &window {
        let handle = window
            .handle
            .parse::<usize>()
            .map(|value| value as HWND)
            .map_err(|_| "Windows returned an invalid window handle".to_string())?;
        match capture_window(handle) {
            Ok(capture) => return Ok(capture),
            Err(error) => capture_fallback = Some(error),
        }
    }

    let (left, top, width, height) = if let Some(window) = &window {
        let right = (window.x + window.width).min(virtual_left + virtual_width);
        let bottom = (window.y + window.height).min(virtual_top + virtual_height);
        let left = window.x.max(virtual_left);
        let top = window.y.max(virtual_top);
        (left, top, right - left, bottom - top)
    } else {
        (virtual_left, virtual_top, virtual_width, virtual_height)
    };
    if width <= 0 || height <= 0 {
        return Err("Windows reported an invalid virtual-screen size".to_string());
    }

    let screen_dc = unsafe { GetDC(null_mut()) };
    if screen_dc.is_null() {
        return Err("Could not open the Windows screen device".to_string());
    }
    let memory_dc = unsafe { CreateCompatibleDC(screen_dc) };
    if memory_dc.is_null() {
        unsafe { ReleaseDC(null_mut(), screen_dc) };
        return Err("Could not create a screen capture device".to_string());
    }
    let bitmap = unsafe { CreateCompatibleBitmap(screen_dc, width, height) };
    if bitmap.is_null() {
        unsafe {
            DeleteDC(memory_dc);
            ReleaseDC(null_mut(), screen_dc);
        }
        return Err("Could not allocate the screen capture bitmap".to_string());
    }
    let previous = unsafe { SelectObject(memory_dc, bitmap) };
    let copied = unsafe {
        BitBlt(
            memory_dc,
            0,
            0,
            width,
            height,
            screen_dc,
            left,
            top,
            SRCCOPY | CAPTUREBLT,
        )
    };

    let mut info: BITMAPINFO = unsafe { zeroed() };
    info.bmiHeader = BITMAPINFOHEADER {
        biSize: size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: width,
        biHeight: -height,
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB,
        ..Default::default()
    };
    let mut bgra = vec![0_u8; width as usize * height as usize * 4];
    let scan_lines = if copied != 0 {
        unsafe {
            GetDIBits(
                memory_dc,
                bitmap,
                0,
                height as u32,
                bgra.as_mut_ptr().cast(),
                &mut info,
                DIB_RGB_COLORS,
            )
        }
    } else {
        0
    };
    unsafe {
        SelectObject(memory_dc, previous);
        DeleteObject(bitmap);
        DeleteDC(memory_dc);
        ReleaseDC(null_mut(), screen_dc);
    }
    if copied == 0 || scan_lines != height {
        return Err("Windows could not copy the desktop image".to_string());
    }

    encode_capture(
        &bgra,
        width as u32,
        height as u32,
        left,
        top,
        "gdi",
        capture_fallback,
    )
}

fn capture_window_wgc(handle: HWND) -> Result<RawFrame, String> {
    let bounds = window_capture_bounds(handle)?;
    let expected_width = (bounds.right - bounds.left)
        .try_into()
        .map_err(|_| "DWM returned an invalid window width".to_string())?;
    let expected_height = (bounds.bottom - bounds.top)
        .try_into()
        .map_err(|_| "DWM returned an invalid window height".to_string())?;
    let output = Arc::new(Mutex::new(WgcCaptureState::default()));
    let flags = WgcCaptureFlags {
        output: output.clone(),
        expected_width,
        expected_height,
    };
    let settings = Settings::new(
        CaptureWindow::from_raw_hwnd(handle),
        CursorCaptureSettings::Default,
        DrawBorderSettings::Default,
        SecondaryWindowSettings::Default,
        MinimumUpdateIntervalSettings::Default,
        DirtyRegionSettings::Default,
        ColorFormat::Bgra8,
        flags,
    );
    let control = SingleFrameCapture::start_free_threaded(settings)
        .map_err(|err| format!("Windows Graphics Capture could not start: {err}"))?;
    let deadline = Instant::now() + Duration::from_millis(1_500);
    while Instant::now() < deadline {
        if control.is_finished() {
            break;
        }
        thread::sleep(Duration::from_millis(10));
    }
    if control.is_finished() {
        control
            .wait()
            .map_err(|err| format!("Windows Graphics Capture ended unexpectedly: {err}"))?;
    } else {
        control
            .stop()
            .map_err(|err| format!("Windows Graphics Capture could not stop: {err}"))?;
    }
    let mut frame = output
        .lock()
        .map_err(|_| "Windows Graphics Capture output lock was poisoned".to_string())?
        .latest
        .take()
        .ok_or_else(|| "Windows Graphics Capture timed out waiting for a frame".to_string())?;
    frame.left = bounds.left;
    frame.top = bounds.top;
    Ok(frame)
}

pub(super) fn window_capture_bounds(handle: HWND) -> Result<RECT, String> {
    let mut bounds: RECT = unsafe { zeroed() };
    let result = unsafe {
        DwmGetWindowAttribute(
            handle,
            DWMWA_EXTENDED_FRAME_BOUNDS as u32,
            (&mut bounds as *mut RECT).cast(),
            size_of::<RECT>() as u32,
        )
    };
    if result < 0 || bounds.right <= bounds.left || bounds.bottom <= bounds.top {
        return Err(format!(
            "DWM could not provide capture-aligned window bounds (HRESULT 0x{:08x})",
            result as u32
        ));
    }
    Ok(bounds)
}

fn encode_capture(
    bgra: &[u8],
    width: u32,
    height: u32,
    left: i32,
    top: i32,
    capture_backend: &'static str,
    capture_fallback: Option<String>,
) -> Result<Capture, String> {
    if width == 0 || height == 0 {
        return Err("Windows reported an invalid capture size".to_string());
    }
    let expected_size = width as usize * height as usize * 4;
    if bgra.len() < expected_size {
        return Err(format!(
            "Windows returned an incomplete capture buffer: expected {expected_size}, got {}",
            bgra.len()
        ));
    }

    let scale = f64::min(1.0, f64::min(1600.0 / width as f64, 1000.0 / height as f64));
    let output_width = (width as f64 * scale).round().max(1.0) as u32;
    let output_height = (height as f64 * scale).round().max(1.0) as u32;
    let mut rgb = vec![0_u8; output_width as usize * output_height as usize * 3];
    for y in 0..output_height {
        let source_y = (y as u64 * u64::from(height) / u64::from(output_height)) as usize;
        for x in 0..output_width {
            let source_x = (x as u64 * u64::from(width) / u64::from(output_width)) as usize;
            let source = (source_y * width as usize + source_x) * 4;
            let target = (y as usize * output_width as usize + x as usize) * 3;
            rgb[target] = bgra[source + 2];
            rgb[target + 1] = bgra[source + 1];
            rgb[target + 2] = bgra[source];
        }
    }

    let mut png_data = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut png_data, output_width, output_height);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fast);
        let mut writer = encoder
            .write_header()
            .map_err(|err| format!("Could not initialize PNG encoder: {err}"))?;
        writer
            .write_image_data(&rgb)
            .map_err(|err| format!("Could not encode desktop screenshot: {err}"))?;
    }
    Ok(Capture {
        data: base64::engine::general_purpose::STANDARD.encode(png_data),
        mime_type: "image/png",
        width: width as i32,
        height: height as i32,
        left,
        top,
        image_width: output_width,
        image_height: output_height,
        scale_x: width as f64 / output_width as f64,
        scale_y: height as f64 / output_height as f64,
        capture_backend,
        frame_id: frame_id(&rgb),
        capture_fallback,
    })
}

fn frame_id(rgb: &[u8]) -> String {
    let mut hash = 0xcbf29ce484222325_u64;
    for byte in rgb {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_fingerprint_changes_with_pixels() {
        assert_eq!(frame_id(&[1, 2, 3]), frame_id(&[1, 2, 3]));
        assert_ne!(frame_id(&[1, 2, 3]), frame_id(&[1, 2, 4]));
    }

    #[test]
    fn encodes_capture_metadata_for_any_backend() {
        let capture =
            encode_capture(&[0, 0, 255, 255, 0, 255, 0, 255], 2, 1, 10, 20, "wgc", None).unwrap();
        assert_eq!(capture.width, 2);
        assert_eq!(capture.height, 1);
        assert_eq!(capture.image_width, 2);
        assert_eq!(capture.capture_backend, "wgc");
        assert!(capture.capture_fallback.is_none());
        assert!(!capture.data.is_empty());
    }
}
