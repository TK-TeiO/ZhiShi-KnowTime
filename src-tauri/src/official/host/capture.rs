//! All lookups are scoped to the foreground site. No JS is injected into the
//! remote page. The caller cannot pass a URL, selector, protocol call or filename.
use super::super::answer_archive::{self, Target};
use super::*;
use serde_json::{json, Value};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};
use webview2_com::{
    CallDevToolsProtocolMethodCompletedHandler,
    Microsoft::Web::WebView2::Win32::{
        ICoreWebView2, ICoreWebView2_25, COREWEBVIEW2_SAVE_AS_KIND_COMPLETE,
    },
    SaveAsUIShowingEventHandler, ShowSaveAsUICompletedHandler,
};
use windows::core::{Interface, HSTRING};
use wry::WebViewExtWindows;

const CHANGED: &str = "当前网页已变化，请回到要收藏的回答再试。";
const WAIT: &str = "暂时无法定位回答，请等网页加载完，把回答滚到窗口中间后重试。";
const ARCHIVE: &str = "网页资源未保存完整";
static BUSY: AtomicBool = AtomicBool::new(false);
struct Guard;
impl Drop for Guard {
    fn drop(&mut self) {
        BUSY.store(false, Ordering::SeqCst)
    }
}

struct Session {
    parent: Webview,
    website: Website,
    url: String,
}
impl Session {
    async fn with_view<T: Send + 'static>(
        &self,
        action: impl FnOnce(ICoreWebView2, String) -> R<T> + Send + 'static,
    ) -> R<T> {
        let (send, recv) = tokio::sync::oneshot::channel();
        let (site, expected) = (self.website, self.url.clone());
        self.parent
            .run_on_main_thread(move || {
                let found = SITES.with(|slot| {
                    let sites = slot.try_borrow().ok()?;
                    let current = sites.get(&site)?;
                    let url = current.view.url().ok()?;
                    if !current.visible
                        || !selection_page(site, &url)
                        || (!expected.is_empty() && url != expected)
                    {
                        return None;
                    }
                    Some((current.view.webview(), url))
                });
                let _ = send.send(
                    found
                        .ok_or_else(|| CHANGED.to_owned())
                        .and_then(|(view, url)| action(view, url)),
                );
            })
            .map_err(|_| CHANGED)?;
        recv.await.map_err(|_| CHANGED.to_owned())?
    }

    // Fixed, read-only WebView2 DOM and geometry methods. Never expose a
    // debugging port or a generic protocol bridge to either frontend.
    async fn read(&self, method: &'static str, params: Value) -> R<Value> {
        let (send, recv) = tokio::sync::oneshot::channel();
        self.with_view(move |view, _| {
            let cb =
                CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |hr, result| {
                    let _ = send.send(if hr.is_ok() && result.len() <= 8_000_000 {
                        Some(result)
                    } else {
                        None
                    });
                    Ok(())
                }));
            unsafe {
                view.CallDevToolsProtocolMethod(
                    &HSTRING::from(method),
                    &HSTRING::from(params.to_string()),
                    &cb,
                )
            }
            .map_err(|_| WAIT.to_owned())
        })
        .await?;
        let raw = tokio::time::timeout(Duration::from_secs(4), recv)
            .await
            .map_err(|_| WAIT)?
            .map_err(|_| WAIT)?
            .ok_or(WAIT)?;
        serde_json::from_str(&raw).map_err(|_| WAIT.to_owned())
    }

    // Only read the adjacent prompt. Never request the transcript, editor or
    // a list of message bodies, including when history is virtualized.
    async fn prompt(&self, root: i64, selector: &str, node: &Value) -> Option<String> {
        let questions = match self.website {
            Website::ChatGpt if selector.contains("data-final-response") =>
                "main [data-user-message-bubble]",
            Website::ChatGpt => "main [data-message-author-role=user], main article[data-turn=user]:not(:has([data-message-author-role=user]))",
            Website::Gemini => "user-query",
        };
        let turns = self
            .read(
                "DOM.querySelectorAll",
                json!({"nodeId":root,
            "selector":format!("{questions}, {selector}")}),
            )
            .await
            .ok()?;
        let ids = turns["nodeIds"].as_array()?;
        let prior = ids.get(ids.iter().position(|v| v == node)?.checked_sub(1)?)?;
        let prompts = self
            .read(
                "DOM.querySelectorAll",
                json!({"nodeId":root,"selector":questions}),
            )
            .await
            .ok()?;
        if !prompts["nodeIds"].as_array()?.contains(prior) {
            return None;
        }
        self.read("DOM.getBoxModel", json!({"nodeId":prior}))
            .await
            .ok()?;
        let raw = self
            .read("DOM.getOuterHTML", json!({"nodeId":prior}))
            .await
            .ok()?;
        answer_archive::prompt_text(self.website, raw["outerHTML"].as_str()?)
    }

    async fn locate(&self) -> R<Target> {
        let doc = self.read("DOM.getDocument", json!({"depth":0})).await?;
        let root = doc["root"]["nodeId"].as_i64().ok_or(WAIT)?;
        let viewport = self.read("Page.getLayoutMetrics", json!({})).await?;
        let h = viewport["cssVisualViewport"]["clientHeight"]
            .as_f64()
            .ok_or(WAIT)?;
        let mut best = None;
        let mut score = 0.0;
        for &selector in answer_archive::selectors(self.website) {
            let query = self
                .read(
                    "DOM.querySelectorAll",
                    json!({"nodeId":root,"selector":selector}),
                )
                .await?;
            let ids = query["nodeIds"].as_array().ok_or(WAIT)?;
            if ids.len() > 250 {
                return Err("当前页加载的回答过多，请打开单独的对话。".into());
            }
            for (index, id) in ids.iter().enumerate().rev() {
                let Ok(rect) = self.read("DOM.getBoxModel", json!({"nodeId":id})).await else {
                    continue;
                };
                let quad = &rect["model"]["border"];
                let (Some(top), Some(bottom)) = (quad[1].as_f64(), quad[5].as_f64()) else {
                    continue;
                };
                let weight = answer_archive::visibility(h, top, bottom);
                if weight > score {
                    score = weight;
                    best = Some((selector, index, ids.len(), id.clone()))
                }
                if weight > h {
                    break;
                }
            }
            if best.is_some() {
                break;
            }
        }
        let (selector, index, count, node) = best.ok_or(WAIT)?;
        let raw = self
            .read("DOM.getOuterHTML", json!({"nodeId":node}))
            .await?;
        let html = raw["outerHTML"].as_str().ok_or(WAIT)?;
        if html.len() > 4_000_000 {
            return Err("此回答过大，请使用选中收藏。".into());
        }
        let question = tokio::time::timeout(
            Duration::from_millis(900),
            self.prompt(root, selector, &node),
        )
        .await
        .ok()
        .flatten();
        Ok(Target {
            question,
            selector,
            index,
            count,
            html: html.to_owned(),
        })
    }

    async fn snapshot(&self, path: std::path::PathBuf) -> R<()> {
        let (end, done) = tokio::sync::oneshot::channel();
        let armed = Arc::new(AtomicBool::new(true));
        let live = armed.clone();
        let expected = self.url.clone();
        let (token, close_panel) = self
            .with_view(move |view, _| {
                let browser: ICoreWebView2_25 = view.cast().map_err(|_| ARCHIVE)?;
                let mut open = windows::core::BOOL::default();
                let close_panel = unsafe { browser.IsDefaultDownloadDialogOpen(&mut open) }.is_ok()
                    && !open.as_bool();
                let save = SaveAsUIShowingEventHandler::create(Box::new(move |sender, args| {
                    if !live.swap(false, Ordering::SeqCst) {
                        return Ok(());
                    }
                    if let (Some(v), Some(a)) = (sender, args) {
                        unsafe {
                            a.SetSuppressDefaultDialog(true)?;
                            let mut url = windows::core::PWSTR::null();
                            v.Source(&mut url)?;
                            if webview2_com::take_pwstr(url) != expected {
                                a.SetCancel(true)?;
                                return Ok(());
                            }
                            a.SetAllowReplace(false)?;
                            a.SetKind(COREWEBVIEW2_SAVE_AS_KIND_COMPLETE)?;
                            a.SetSaveAsFilePath(&HSTRING::from(path.as_os_str()))?;
                        }
                    }
                    Ok(())
                }));
                let finish = ShowSaveAsUICompletedHandler::create(Box::new(move |hr, k| {
                    let _ = end.send(hr.is_ok() && k.0 == 0);
                    Ok(())
                }));
                let mut token = 0;
                unsafe {
                    browser
                        .add_SaveAsUIShowing(&save, &mut token)
                        .map_err(|_| ARCHIVE)?;
                    if browser.ShowSaveAsUI(&finish).is_err() {
                        let _ = browser.remove_SaveAsUIShowing(token);
                        return Err(ARCHIVE.to_owned());
                    }
                }
                Ok((token, close_panel))
            })
            .await?;
        let ok = matches!(
            tokio::time::timeout(Duration::from_secs(35), done).await,
            Ok(Ok(true))
        );
        armed.store(false, Ordering::SeqCst);
        let website = self.website;
        let expected_url = self.url.clone();
        self.parent
            .run_on_main_thread(move || {
                SITES.with(|slot| {
                    if let Ok(sites) = slot.try_borrow() {
                        if let Some(site) = sites.get(&website) {
                            if let Ok(b) = site.view.webview().cast::<ICoreWebView2_25>() {
                                unsafe {
                                    let _ = b.remove_SaveAsUIShowing(token);
                                    // Hide the temporary Save As flyout only if
                                    // this capture opened it on the same page.
                                    if close_panel
                                        && ok
                                        && site.view.url().ok().as_ref() == Some(&expected_url)
                                    {
                                        let _ = b.CloseDefaultDownloadDialog();
                                    }
                                }
                            }
                        }
                    }
                })
            })
            .map_err(|_| ARCHIVE)?;
        if ok {
            Ok(())
        } else {
            Err(ARCHIVE.into())
        }
    }
}

pub(in crate::official) async fn capture(parent: Webview, website: Website) -> R<String> {
    if BUSY.swap(true, Ordering::SeqCst) {
        return Err("正在收藏，请稍候。".into());
    }
    let _guard = Guard;
    let mut session = Session {
        parent,
        website,
        url: String::new(),
    };
    session.url = session.with_view(|_, url| Ok(url)).await?;
    let found = tokio::time::timeout(Duration::from_secs(12), session.locate()).await;
    let _ = session.read("DOM.disable", json!({})).await;
    let target = found.map_err(|_| WAIT)??;
    let media = answer_archive::needs_resources(website, &target.html);
    let temp = if media {
        let dir = answer_archive::temporary()?;
        // WebView2 can accept mixed separators and then silently leave an
        // empty resource folder. Use a native path even on portable installs.
        let mut path = std::path::PathBuf::new();
        for c in dir.path().components() {
            path.push(c.as_os_str())
        }
        path.push("answer.html");
        if session.snapshot(path.clone()).await.is_ok() {
            // ShowSaveAsUI returns before the files have necessarily landed.
            for _ in 0..60 {
                tokio::time::sleep(Duration::from_millis(150)).await;
                if path.metadata().is_ok_and(|m| m.len() > 0) {
                    break;
                }
            }
            tokio::time::sleep(Duration::from_millis(300)).await;
            Some(dir)
        } else {
            let _ = dir.close();
            None
        }
    } else {
        None
    };
    session.with_view(|_, _| Ok(())).await?;
    let content = tauri::async_runtime::spawn_blocking(move || {
        let result = answer_archive::extract(website, &target, temp.as_ref().map(|d| d.path()));
        if let Some(dir) = temp {
            dir.close()
                .map_err(|_| "网页临时副本未能清理，请关闭知时并重试。")?;
        }
        result
    })
    .await
    .map_err(|_| WAIT)??;
    session.with_view(|_, _| Ok(())).await?;
    Ok(content)
}
