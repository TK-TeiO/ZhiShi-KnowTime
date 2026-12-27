//! The remote child is a plain WebView2 surface. It gets neither a Tauri
//! webview nor its IPC bridge, injected scripts, app protocols or capabilities.
use super::R;
use tauri::{Emitter, Manager, Webview};

const HOME: &str = "https://chatgpt.com/";
const UNAVAILABLE: &str = "无法打开官网视图，请重试或使用系统浏览器。";

// The host is the only part of a navigation that may reach the local UI.
// Never pass a login callback, query, fragment or conversation ID to it.
fn allowed_host(raw: &str) -> Option<String> {
    let url = tauri::Url::parse(raw).ok()?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    let host = url.host_str()?;
    let accepted = [
        "chatgpt.com",
        "openai.com",
        "oaistatic.com",
        "oaiusercontent.com",
    ]
    .iter()
    .any(|base| host == *base || host.ends_with(&format!(".{base}")))
        || matches!(
            host,
            "accounts.google.com"
                | "openai.auth0.com"
                | "appleid.apple.com"
                | "account.apple.com"
                | "login.live.com"
                | "login.microsoftonline.com"
                | "challenges.cloudflare.com"
        );
    accepted.then(|| host.to_owned())
}

fn valid_frame([x, y, width, height]: [i32; 4], zoom: u32) -> bool {
    x >= 0
        && y >= 0
        && width > 0
        && height > 0
        && i64::from(x) + i64::from(width) <= 65536
        && i64::from(y) + i64::from(height) <= 65536
        && (60..=150).contains(&zoom)
}

#[cfg(windows)]
mod host {
    use super::*;
    use std::cell::RefCell;
    use wry::{
        dpi::{PhysicalPosition, PhysicalSize},
        NewWindowResponse, PageLoadEvent, PermissionKind, PermissionResponse, Rect, WebContext,
        WebView, WebViewBuilder,
    };

    // WebView2 has UI-thread affinity. There is exactly one main window.
    struct Site {
        view: WebView,
        _context: WebContext,
        zoom: u32,
        visible: bool,
    }
    thread_local! {
        static SITE: RefCell<Option<Site>> = const { RefCell::new(None) };
    }
    fn failure<T>(_: T) -> String {
        UNAVAILABLE.to_owned()
    }
    pub(super) fn discard() {
        SITE.with(|slot| {
            let old = slot.borrow_mut().take();
            drop(old);
        });
    }

    fn create(parent: &Webview) -> R<Site> {
        let folder = parent
            .app_handle()
            .path()
            .app_local_data_dir()
            .map_err(failure)?
            .join("WebAccounts")
            .join("ChatGPT");
        std::fs::create_dir_all(&folder).map_err(failure)?;
        let mut context = WebContext::new(Some(folder));
        let window = parent.window();
        let status = parent.clone();
        let popup = parent.clone();
        let link = parent.clone();
        let download = parent.clone();
        let view = WebViewBuilder::new_with_web_context(&mut context)
            .with_bounds(Rect {
                position: PhysicalPosition::new(0, 0).into(),
                size: PhysicalSize::new(1_u32, 1_u32).into(),
            })
            .with_visible(false)
            .with_focused(false)
            .with_devtools(false)
            .with_clipboard(false)
            .with_permission_handler(|kind| match kind {
                PermissionKind::Autoplay => PermissionResponse::Default,
                _ => PermissionResponse::Deny,
            })
            .with_new_window_req_handler(move |_, _| {
                let _ = popup.emit_to("main", "official-blocked", "popup");
                NewWindowResponse::Deny
            })
            .with_download_started_handler(move |_, _| {
                let _ = download.emit_to("main", "official-blocked", "download");
                false
            })
            .with_navigation_handler(move |url| {
                if allowed_host(&url).is_some() {
                    return true;
                }
                let _ = link.emit_to("main", "official-blocked", "link");
                false
            })
            .with_on_page_load_handler(move |event, url| {
                if let Some(host) = allowed_host(&url) {
                    let _ = status.emit_to(
                        "main",
                        "official-page",
                        (host, matches!(event, PageLoadEvent::Started)),
                    );
                }
            })
            .with_url(HOME)
            .build_as_child(&window)
            .map_err(failure)?;
        Ok(Site {
            view,
            _context: context,
            zoom: 100,
            visible: false,
        })
    }

    pub(super) fn update(
        parent: &Webview,
        action: &str,
        frame: Option<[i32; 4]>,
        zoom: u32,
    ) -> R<String> {
        if action == "prepare" && SITE.with(|s| s.borrow().is_none()) {
            let site = create(parent)?;
            SITE.with(|s| *s.borrow_mut() = Some(site));
        }
        SITE.with(|slot| {
            let mut state = slot.try_borrow_mut().map_err(failure)?;
            let Some(site) = state.as_mut() else {
                return if action == "hide" {
                    Ok(String::new())
                } else {
                    Err(UNAVAILABLE.into())
                };
            };
            match action {
                "prepare" => (),
                "position" => {
                    let rect = frame
                        .filter(|r| valid_frame(*r, zoom))
                        .ok_or("网页尺寸无效")?;
                    let [x, y, w, h] = rect;
                    site.view
                        .set_bounds(Rect {
                            position: PhysicalPosition::new(x, y).into(),
                            size: PhysicalSize::new(w as u32, h as u32).into(),
                        })
                        .map_err(failure)?;
                    if site.zoom != zoom {
                        site.view.zoom(zoom as f64 / 100.0).map_err(failure)?;
                        site.zoom = zoom;
                    }
                    if !site.visible {
                        site.view.set_visible(true).map_err(failure)?;
                        site.visible = true;
                    }
                }
                "hide" => {
                    if site.visible {
                        site.view.set_visible(false).map_err(failure)?;
                        site.visible = false;
                    }
                    return Ok(String::new());
                }
                "home" => site.view.load_url(HOME).map_err(failure)?,
                "reload" => site.view.reload().map_err(failure)?,
                _ => return Err("不支持的网页操作".into()),
            }
            Ok(site
                .view
                .url()
                .ok()
                .and_then(|url| allowed_host(&url))
                .unwrap_or_default())
        })
    }
}

#[cfg(windows)]
pub fn discard() {
    host::discard();
}

#[tauri::command]
pub async fn official(
    webview: Webview,
    action: String,
    frame: Option<[i32; 4]>,
    zoom: Option<u32>,
) -> R<String> {
    if webview.label() != "main" {
        return Err("请从知识问答打开官网。".into());
    }
    #[cfg(windows)]
    {
        if action == "external" {
            std::process::Command::new("explorer.exe")
                .arg(HOME)
                .spawn()
                .map_err(|_| "请在系统浏览器中打开 chatgpt.com")?;
            return Ok(String::new());
        }
        let (tx, rx) = tokio::sync::oneshot::channel();
        let parent = webview.clone();
        webview
            .run_on_main_thread(move || {
                let result = host::update(&parent, &action, frame, zoom.unwrap_or(100));
                if result.is_err() {
                    host::discard();
                }
                let _ = tx.send(result);
            })
            .map_err(|_| UNAVAILABLE)?;
        rx.await.map_err(|_| UNAVAILABLE)?
    }
    #[cfg(not(windows))]
    {
        let _ = (action, frame, zoom);
        Err("请在 Windows 版知时中使用官网视图。".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn site_scope_and_redaction() {
        assert_eq!(
            allowed_host("https://chatgpt.com/c/sample?q=demo#chapter").as_deref(),
            Some("chatgpt.com")
        );
        assert_eq!(
            allowed_host("https://auth.openai.com/start").as_deref(),
            Some("auth.openai.com")
        );
        let mut with_user = tauri::Url::parse(HOME).unwrap();
        with_user.set_username("sample").unwrap();
        assert_eq!(allowed_host(with_user.as_str()), None);
        assert_eq!(
            allowed_host("https://accounts.google.com/").as_deref(),
            Some("accounts.google.com")
        );
        for url in [
            "http://chatgpt.com",
            "https://notchatgpt.com",
            "https://chatgpt.com.example.org",
            "https://chatgpt.com:8080",
            "https://accounts.google.com.example.org",
            "https://example.auth0.com",
            "https://tauri.localhost/",
            "about:blank",
            "file:///local",
            "data:text/plain,sample",
        ] {
            assert_eq!(allowed_host(url), None);
        }
    }
    #[test]
    fn reject_invalid_geometry() {
        assert!(valid_frame([0, 112, 1000, 630], 90));
        assert!(!valid_frame([-1, 0, 10, 20], 100));
        assert!(!valid_frame([0, 0, i32::MAX, 500], 100));
        assert!(!valid_frame([0, 0, 20, 20], 0));
        assert!(!valid_frame([0, 5, 0, 30], 90));
    }
}
