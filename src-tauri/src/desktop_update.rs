//! The renderer only names a version. URLs, signatures, bytes and cache paths stay native.
use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use serde::Serialize;
use std::{
    fs,
    path::PathBuf,
    sync::atomic::Ordering,
    time::{Duration, Instant},
};
use tauri::{async_runtime::Mutex, ipc::Channel, AppHandle, Manager, State};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

const INVALID: &str = "更新包的来源、版本或签名不匹配，已停止更新。";
const EXPIRED: &str = "更新信息已失效，请重新检查更新。";
const BUSY: &str = "已有更新操作正在进行，请稍后再试。";
const CACHE_ERROR: &str = "无法保存更新包，请检查磁盘空间和缓存目录权限。";
const MAX_BYTES: u64 = 512 * 1024 * 1024;

#[derive(Default)]
pub(crate) struct UpdateState(Mutex<Option<Update>>);

#[derive(Serialize)]
pub(crate) struct Release {
    version: String,
    notes: String,
    cached: bool,
}

#[derive(Serialize, Clone)]
pub(crate) struct Progress {
    downloaded: u64,
    total: Option<u64>,
}

fn supported() -> Result<(), &'static str> {
    if !cfg!(all(windows, target_arch = "x86_64")) {
        return Err("当前仅支持 Windows 64 位桌面版更新。");
    }
    if crate::is_safe_mode_enabled() {
        return Err("请退出安全模式后再更新。");
    }
    Ok(())
}

fn updater_error(error: Error) -> &'static str {
    match error {
        Error::ReleaseNotFound => "暂时无法获取官方更新清单，请稍后再试。",
        Error::Reqwest(e) if e.is_decode() => "官方更新清单格式异常，请稍后再试。",
        Error::Reqwest(_) | Error::Network(_) => "无法连接更新服务，请检查网络后重试。",
        Error::Minisign(_) | Error::Base64(_) | Error::SignatureUtf8(_) => INVALID,
        Error::TargetsNotFound(_) | Error::TargetNotFound(_) => "当前系统暂时没有可用的更新包。",
        _ => "更新服务暂不可用，请稍后再试。",
    }
}

fn cache_path(app: &AppHandle) -> Result<PathBuf, &'static str> {
    let dir = app.path().app_cache_dir().map_err(|_| CACHE_ERROR)?;
    Ok(dir.join("updates").join("pending.bin"))
}

fn decoded(value: &str) -> Result<String, &'static str> {
    String::from_utf8(STANDARD.decode(value.trim()).map_err(|_| INVALID)?).map_err(|_| INVALID)
}

// The manifest itself is not signed. Bind the target filename and version to
// the trusted comment covered by the Minisign global signature.
fn validate_release(version: &str, url: &str, comment: &str) -> Result<(), &'static str> {
    if version.split('.').count() != 3 || !version.split('.').all(|s| s.parse::<u64>().is_ok()) {
        return Err(INVALID);
    }
    let file = format!("Qianji_{version}_x64-setup.exe");
    let expected =
        format!("https://github.com/Llllviaaaa/Qianji/releases/download/v{version}/{file}");
    let Some((timestamp, meta)) = comment.split_once('\t') else {
        return Err(INVALID);
    };
    if url != expected
        || meta != format!("file:{file}\tversion:{version}")
        || timestamp
            .strip_prefix("timestamp:")
            .and_then(|s| s.parse::<u64>().ok())
            .is_none()
    {
        return Err(INVALID);
    }
    Ok(())
}

fn signature(update: &Update) -> Result<Signature, &'static str> {
    let signature = Signature::decode(&decoded(&update.signature)?).map_err(|_| INVALID)?;
    validate_release(
        &update.version,
        update.download_url.as_str(),
        signature.trusted_comment(),
    )?;
    Ok(signature)
}

fn verified_cache(app: &AppHandle, update: &Update) -> Result<Vec<u8>, &'static str> {
    let file = cache_path(app)?;
    let key = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|v| v["pubkey"].as_str())
        .ok_or(INVALID)?;
    let key = PublicKey::decode(&decoded(key)?).map_err(|_| INVALID)?;
    let sig = signature(update)?;
    let size = fs::metadata(&file).map_err(|_| EXPIRED)?.len();
    if size == 0 || size > MAX_BYTES {
        return Err(INVALID);
    }
    let bytes = fs::read(&file).map_err(|_| EXPIRED)?;
    key.verify(&bytes, &sig, false).map_err(|_| INVALID)?;
    Ok(bytes)
}

#[tauri::command]
pub(crate) async fn desktop_update_check(
    app: AppHandle,
    state: State<'_, UpdateState>,
) -> Result<Option<Release>, &'static str> {
    supported()?;
    let mut pending = state.0.try_lock().map_err(|_| BUSY)?;
    let handle = app.clone();
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(20))
        .on_before_exit(move || {
            crate::desktop_log::mark_session_clean_exit("app_update");
            handle.cleanup_before_exit();
        })
        .build()
        .map_err(updater_error)?;
    let Some(mut update) = updater.check().await.map_err(updater_error)? else {
        *pending = None;
        if let Ok(file) = cache_path(&app) {
            let _ = fs::remove_file(file);
        }
        return Ok(None);
    };
    signature(&update)?;
    update.timeout = Some(Duration::from_secs(600));
    let release = Release {
        version: update.version.clone(),
        notes: update
            .body
            .as_deref()
            .unwrap_or_default()
            .chars()
            .take(6000)
            .collect(),
        cached: verified_cache(&app, &update).is_ok(),
    };
    *pending = Some(update);
    Ok(Some(release))
}

#[tauri::command]
pub(crate) async fn desktop_update_download(
    app: AppHandle,
    state: State<'_, UpdateState>,
    version: String,
    progress: Channel<Progress>,
) -> Result<(), &'static str> {
    supported()?;
    let pending = state.0.try_lock().map_err(|_| BUSY)?;
    let update = pending
        .as_ref()
        .filter(|u| u.version == version)
        .ok_or(EXPIRED)?;
    let mut downloaded = 0;
    let mut last = Instant::now();
    let bytes = update
        .download(
            |chunk, total| {
                downloaded += chunk as u64;
                if last.elapsed() >= Duration::from_millis(120) || Some(downloaded) == total {
                    let _ = progress.send(Progress { downloaded, total });
                    last = Instant::now();
                }
            },
            || {},
        )
        .await
        .map_err(updater_error)?;
    // Tauri verifies before returning any bytes. Interrupted writes are never
    // executable, and installation re-verifies the actual buffer read from disk.
    if bytes.is_empty() || bytes.len() as u64 > MAX_BYTES {
        return Err(INVALID);
    }
    let file = cache_path(&app)?;
    fs::create_dir_all(file.parent().ok_or(CACHE_ERROR)?).map_err(|_| CACHE_ERROR)?;
    fs::write(file, bytes).map_err(|_| CACHE_ERROR)?;
    Ok(())
}

fn ensure_idle() -> Result<(), &'static str> {
    if crate::STREAMING_GUARD_ACTIVE.load(Ordering::Acquire) {
        Err("还有任务在运行，请等任务完成后再重启更新。")
    } else {
        Ok(())
    }
}

#[tauri::command]
pub(crate) async fn desktop_update_install(
    app: AppHandle,
    state: State<'_, UpdateState>,
    version: String,
) -> Result<(), &'static str> {
    supported()?;
    ensure_idle()?;
    let pending = state.0.try_lock().map_err(|_| BUSY)?;
    let update = pending
        .as_ref()
        .filter(|u| u.version == version)
        .ok_or(EXPIRED)?;
    let bytes = verified_cache(&app, update)?;
    ensure_idle()?;
    update
        .install(bytes)
        .map_err(|_| "安装程序启动失败，请重新检查更新。")
}

#[cfg(test)]
mod tests {
    use super::*;

    const URL: &str =
        "https://github.com/Llllviaaaa/Qianji/releases/download/v1.2.3/Qianji_1.2.3_x64-setup.exe";
    const SIGNED: &str = "timestamp:123\tfile:Qianji_1.2.3_x64-setup.exe\tversion:1.2.3";

    #[test]
    fn accepts_only_official_stable_nsis() {
        assert!(validate_release("1.2.3", URL, SIGNED).is_ok());
        for wrong in [
            "http://example.com",
            &URL.replace("github.com", "github.com.invalid"),
            &format!("{URL}?x=1"),
        ] {
            assert!(validate_release("1.2.3", wrong, SIGNED).is_err());
        }
        let beta = |s: &str| s.replace("1.2.3", "1.2.3-beta");
        assert!(validate_release("1.2.3-beta", &beta(URL), &beta(SIGNED)).is_err());
    }

    // Run after building and signing, without installing, publishing, or needing the private key.
    #[test]
    #[ignore = "requires a locally signed NSIS bundle"]
    fn signed_release_smoke() {
        use tauri_plugin_updater::RemoteRelease;
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/release/bundle/nsis");
        let manifest: RemoteRelease =
            serde_json::from_slice(&fs::read(dir.join("latest.json")).unwrap()).unwrap();
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let version = manifest.version.to_string();
        assert_eq!(version, env!("CARGO_PKG_VERSION"));
        let raw = manifest.signature("windows-x86_64").unwrap();
        let sig = Signature::decode(&decoded(raw).unwrap()).unwrap();
        let url = manifest.download_url("windows-x86_64").unwrap();
        validate_release(&version, url.as_str(), sig.trusted_comment()).unwrap();
        let pubkey = config["plugins"]["updater"]["pubkey"].as_str().unwrap();
        let key = PublicKey::decode(&decoded(pubkey).unwrap()).unwrap();
        let mut bytes = fs::read(dir.join(format!("Qianji_{version}_x64-setup.exe"))).unwrap();
        key.verify(&bytes, &sig, false).unwrap();
        bytes[0] ^= 1;
        assert!(key.verify(&bytes, &sig, false).is_err());
    }

    #[test]
    fn blocks_relabelled_older_signatures() {
        assert!(validate_release("1.2.3", URL, &SIGNED.replace("1.2.3", "1.2.2")).is_err());
        assert!(validate_release("1.2.3", URL, &SIGNED.replace("x64", "arm64")).is_err());
        assert!(validate_release("1.2.3", URL, "timestamp:123").is_err());
    }
}
