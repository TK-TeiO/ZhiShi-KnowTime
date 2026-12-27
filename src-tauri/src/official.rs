//! The remote child is a plain WebView2 surface. It gets neither a Tauri
//! webview nor its IPC bridge, injected scripts, app protocols or capabilities.
use super::R;
use tauri::{Emitter, Manager, Webview};

// The renderer can select an ID, never a URL or a profile directory.
#[derive(Debug, Clone, Copy, Hash, PartialEq, Eq)]
enum Website {
    ChatGpt,
    Gemini,
}

impl Website {
    fn parse(id: &str) -> Option<Self> {
        match id {
            "chatgpt" => Some(Self::ChatGpt),
            "gemini" => Some(Self::Gemini),
            _ => None,
        }
    }
    fn id(self) -> &'static str {
        match self {
            Self::ChatGpt => "chatgpt",
            Self::Gemini => "gemini",
        }
    }
    fn profile(self) -> &'static str {
        match self {
            Self::ChatGpt => "ChatGPT",
            Self::Gemini => "Gemini",
        }
    }
    fn home(self) -> &'static str {
        match self {
            Self::ChatGpt => "https://chatgpt.com/",
            Self::Gemini => "https://gemini.google.com/app",
        }
    }
}

const UNAVAILABLE: &str = "无法打开官网视图，请重试或使用系统浏览器。";

// The host is the only part of a navigation that may reach the local UI.
// Never pass a login callback, query, fragment or conversation ID to it.
fn allowed_host(website: Website, raw: &str) -> Option<String> {
    let url = tauri::Url::parse(raw).ok()?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    let host = url.host_str()?;
    let accepted = match website {
        Website::Gemini => matches!(
            host,
            "gemini.google.com" | "accounts.google.com" | "consent.google.com"
        ),
        Website::ChatGpt => {
            [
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
                )
        }
    };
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
    use std::{cell::RefCell, collections::HashMap};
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
        static SITES: RefCell<HashMap<Website, Site>> = RefCell::new(HashMap::new());
    }
    fn failure<T>(_: T) -> String {
        UNAVAILABLE.to_owned()
    }
    pub(super) fn discard() {
        SITES.with(|slot| {
            let old = slot.take();
            drop(old);
        });
    }

    pub(super) fn remove(website: Website) {
        SITES.with(|slot| {
            let old = slot.borrow_mut().remove(&website);
            drop(old);
        });
    }

    impl Site {
        fn hide(&mut self) -> R<()> {
            if self.visible {
                self.view.set_visible(false).map_err(failure)?;
                self.visible = false;
            }
            Ok(())
        }
    }

    fn create(parent: &Webview, website: Website) -> R<Site> {
        let folder = parent
            .app_handle()
            .path()
            .app_local_data_dir()
            .map_err(failure)?
            .join("WebAccounts")
            .join(website.profile());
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
                let _ = popup.emit_to("main", "official-blocked", (website.id(), "popup"));
                NewWindowResponse::Deny
            })
            .with_download_started_handler(move |_, _| {
                let _ = download.emit_to("main", "official-blocked", (website.id(), "download"));
                false
            })
            .with_navigation_handler(move |url| {
                if allowed_host(website, &url).is_some() {
                    return true;
                }
                let _ = link.emit_to("main", "official-blocked", (website.id(), "link"));
                false
            })
            .with_on_page_load_handler(move |event, url| {
                if let Some(host) = allowed_host(website, &url) {
                    let _ = status.emit_to(
                        "main",
                        "official-page",
                        (website.id(), host, matches!(event, PageLoadEvent::Started)),
                    );
                }
            })
            .with_url(website.home())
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
        website: Website,
        action: &str,
        frame: Option<[i32; 4]>,
        zoom: u32,
    ) -> R<String> {
        if action == "prepare" && SITES.with(|s| !s.borrow().contains_key(&website)) {
            // Creation pumps the Windows message loop. Do not hold a borrow here.
            let site = create(parent, website)?;
            SITES.with(|s| s.borrow_mut().insert(website, site));
        }
        SITES.with(|slot| {
            let mut sites = slot.try_borrow_mut().map_err(failure)?;
            if action == "position" {
                for (other, view) in sites.iter_mut() {
                    if *other != website {
                        view.hide()?;
                    }
                }
            }
            let Some(site) = sites.get_mut(&website) else {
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
                    site.hide()?;
                    return Ok(String::new());
                }
                "home" => site.view.load_url(website.home()).map_err(failure)?,
                "reload" => site.view.reload().map_err(failure)?,
                _ => return Err("不支持的网页操作".into()),
            }
            Ok(site
                .view
                .url()
                .ok()
                .and_then(|url| allowed_host(website, &url))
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
    site: String,
    action: String,
    frame: Option<[i32; 4]>,
    zoom: Option<u32>,
) -> R<String> {
    if webview.label() != "main" {
        return Err("请从知识问答打开官网。".into());
    }
    let website = Website::parse(&site).ok_or("不支持的官网")?;
    #[cfg(windows)]
    {
        if action == "external" {
            std::process::Command::new("explorer.exe")
                .arg(website.home())
                .spawn()
                .map_err(|_| "请在系统浏览器中手动打开官网")?;
            return Ok(String::new());
        }
        let (tx, rx) = tokio::sync::oneshot::channel();
        let parent = webview.clone();
        webview
            .run_on_main_thread(move || {
                let result = host::update(&parent, website, &action, frame, zoom.unwrap_or(100));
                if result.is_err() {
                    host::remove(website);
                }
                let _ = tx.send(result);
            })
            .map_err(|_| UNAVAILABLE)?;
        rx.await.map_err(|_| UNAVAILABLE)?
    }
    #[cfg(not(windows))]
    {
        let _ = (website, action, frame, zoom);
        Err("请在 Windows 版知时中使用官网视图。".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn site_scope_and_redaction() {
        let allowed_host = |raw: &str| super::allowed_host(Website::ChatGpt, raw);
        assert_eq!(
            allowed_host("https://chatgpt.com/c/sample?q=demo#chapter").as_deref(),
            Some("chatgpt.com")
        );
        assert_eq!(
            allowed_host("https://auth.openai.com/start").as_deref(),
            Some("auth.openai.com")
        );
        let mut with_user = tauri::Url::parse(Website::ChatGpt.home()).unwrap();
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
    fn isolated_sites_and_login_navigation() {
        use Website::*;
        for site in [ChatGpt, Gemini] {
            assert_eq!(Website::parse(site.id()), Some(site));
            assert!(allowed_host(site, site.home()).is_some());
            assert_eq!(
                allowed_host(site, "https://accounts.google.com/signin?continue=sample").as_deref(),
                Some("accounts.google.com")
            );
        }
        let mut with_user = tauri::Url::parse(Gemini.home()).unwrap();
        with_user.set_username("sample").unwrap();
        assert_eq!(allowed_host(Gemini, with_user.as_str()), None);
        assert_eq!(ChatGpt.profile(), "ChatGPT");
        assert_ne!(ChatGpt.profile(), Gemini.profile());
        assert_eq!(Website::parse("https://gemini.google.com/"), None);
        assert_eq!(Website::parse("other"), None);
        assert_eq!(allowed_host(ChatGpt, Gemini.home()), None);
        assert_eq!(allowed_host(Gemini, ChatGpt.home()), None);
        assert_eq!(
            allowed_host(
                Gemini,
                "https://gemini.google.com/app/example?query=sample#test"
            )
            .as_deref(),
            Some("gemini.google.com")
        );
        for url in [
            "https://google.com",
            "http://gemini.google.com",
            "https://gemini.google.com:8080/",
            "https://gemini.google.com.example.org",
            "https://mail.google.com",
            "https://auth.openai.com",
            "https://tauri.localhost/",
            "file:///local",
            "https://accounts.google.com.example.org",
        ] {
            assert_eq!(allowed_host(Gemini, url), None);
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
