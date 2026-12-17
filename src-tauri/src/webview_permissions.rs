//! Lets the app's own pages show desktop notifications.
//!
//! wry grants clipboard reads and leaves every other WebView2 permission at its default,
//! so `Notification.requestPermission()` never resolved to "granted" and no desktop
//! notification was ever shown. Once WebView2 has stored "denied" for the page's origin
//! it does not ask again, so answering the request is not enough: the stored state for
//! the app's own origin is set to allowed as well. The pages are the app's own (the
//! window guard keeps it from navigating elsewhere); whether to show a notification is
//! the app's notification setting.

#[cfg(windows)]
pub(crate) fn allow_notifications(
    controller: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller,
    origin: Option<String>,
) -> windows_core::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Profile4, ICoreWebView2_13, COREWEBVIEW2_PERMISSION_KIND,
        COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS, COREWEBVIEW2_PERMISSION_STATE_ALLOW,
    };
    use webview2_com::{PermissionRequestedEventHandler, SetPermissionStateCompletedHandler};
    use windows_core::{Interface, HSTRING};

    let core = unsafe { controller.CoreWebView2() }?;
    // The stored state first: a "denied" kept from before would never raise the event below
    if let Some(origin) = origin {
        let profile = core
            .cast::<ICoreWebView2_13>()
            .and_then(|core| unsafe { core.Profile() })
            .and_then(|profile| profile.cast::<ICoreWebView2Profile4>());
        if let Ok(profile) = profile {
            let done = SetPermissionStateCompletedHandler::create(Box::new(|_| Ok(())));
            unsafe {
                profile.SetPermissionState(
                    COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS,
                    &HSTRING::from(origin),
                    COREWEBVIEW2_PERMISSION_STATE_ALLOW,
                    &done,
                )
            }?;
        }
    }
    let handler = PermissionRequestedEventHandler::create(Box::new(|_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
        unsafe { args.PermissionKind(&mut kind) }?;
        if kind == COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS {
            unsafe { args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW) }?;
        }
        Ok(())
    }));
    let mut token: i64 = 0;
    unsafe { core.add_PermissionRequested(&handler, &mut token) }
}

/// The origin the app's own pages load from. The window has no URL yet when it is
/// attached, so this falls back to what Tauri serves: the dev server in development,
/// `http://tauri.localhost` once installed (the app does not set `useHttpsScheme`).
#[cfg(windows)]
pub(crate) fn app_origin(app: &tauri::AppHandle, window: &tauri::WebviewWindow) -> Option<String> {
    let web = |url: &tauri::Url| matches!(url.scheme(), "http" | "https");
    if let Some(url) = window.url().ok().filter(web) {
        return Some(url.origin().ascii_serialization());
    }
    if tauri::is_dev() {
        return app
            .config()
            .build
            .dev_url
            .as_ref()
            .filter(|url| web(url))
            .map(|url| url.origin().ascii_serialization());
    }
    Some("http://tauri.localhost".to_string())
}
