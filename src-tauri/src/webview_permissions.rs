//! Lets the app's own pages show desktop notifications.
//!
//! wry grants clipboard reads and leaves every other WebView2 permission at its default,
//! so `Notification.requestPermission()` never resolved to "granted" and no desktop
//! notification was ever shown. The pages are the app's own (the window guard keeps it
//! from navigating elsewhere), so notifications are allowed here; whether to show one is
//! the app's notification setting.

#[cfg(windows)]
pub(crate) fn allow_notifications(
    controller: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller,
) -> windows_core::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS,
        COREWEBVIEW2_PERMISSION_STATE_ALLOW,
    };
    use webview2_com::PermissionRequestedEventHandler;

    let core = unsafe { controller.CoreWebView2() }?;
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
