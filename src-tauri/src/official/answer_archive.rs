//! Parse a user-initiated local webpage save. Return only the chosen response,
//! never a transcript, login data, local filesystem path or remote resource URL.
use super::{Website, R};
use dom_query::{Document, Selection};
use serde_json::json;
use std::{fs, path::Path};

pub(super) struct Target {
    pub question: Option<String>,
    pub selector: &'static str,
    pub index: usize,
    pub count: usize,
    pub html: String,
}

pub(super) fn prompt_text(site: Website, html: &str) -> Option<String> {
    if html.len() > 250_000 {
        return None;
    }
    let doc = Document::from(html);
    let body = doc.select("body");
    body.select("script,style,button,svg,textarea,input,form,nav,header,template,select,[hidden],[aria-hidden=true],[role=button],[role=toolbar],[contenteditable=true],.sr-only,.visually-hidden,[data-message-author-role=assistant],model-response").remove();
    if site == Website::Gemini {
        body.select(".cdk-visually-hidden, .screen-reader-only")
            .remove();
    }
    let text = match site {
        Website::ChatGpt => body.select("[data-search-result-target],.whitespace-pre-wrap"),
        Website::Gemini => body.select(".query-text"),
    };
    let text = if text.exists() { text.first() } else { body };
    text.select("br").replace_with_html("\n");
    let raw = text.text();
    let mut value = raw.trim();
    // A collapsed accessibility heading can precede the full prompt.
    // Only remove it when its preview matches the start of the actual text.
    if site == Website::Gemini {
        if let Some((preview, rest)) = value.split_once('…') {
            if let Some(summary) = preview
                .strip_prefix("你说")
                .or_else(|| preview.strip_prefix("You said"))
            {
                let summary = summary.trim();
                if !summary.is_empty() && rest.trim_start().starts_with(summary) {
                    value = rest.trim_start();
                }
            }
        }
    }
    (!value.is_empty() && value.len() <= 24_000).then(|| value.to_owned())
}

pub(super) fn selectors(site: Website) -> &'static [&'static str] {
    match site {
        Website::ChatGpt => &[
            "main [data-final-response] [data-response-body]",
            "main [data-message-author-role='assistant']",
            "main [data-chatgpt-assistant-response]",
            "main article[data-turn='assistant']",
        ],
        Website::Gemini => &[
            "model-response",
            "response-container message-content",
            "message-content .markdown",
            "[data-test-id='model-response']",
        ],
    }
}

// The center beats a sliver of the next or previous message. Otherwise take
// the largest visible part, preferring the later answer for equal areas.
pub(super) fn visibility(h: f64, top: f64, bottom: f64) -> f64 {
    let shown = (bottom.min(h * 0.90) - top.max(h * 0.06)).max(0.0);
    if shown < 8.0 {
        return 0.0;
    }
    shown
        + if top <= h * 0.46 && bottom >= h * 0.46 {
            h
        } else {
            0.0
        }
}

pub(super) fn temporary() -> R<tempfile::TempDir> {
    let root = crate::data_dir()
        .map_err(|_| "笔记目录不可用")?
        .join("WebCapture");
    fs::create_dir_all(&root).map_err(|_| "无法建立收藏临时目录")?;
    if linked(&root) {
        return Err("无法使用此临时目录".into());
    }
    // Drop handles the normal case. Prune only our abandoned, marked saves.
    if let Ok(items) = fs::read_dir(&root) {
        for item in items.flatten().take(128) {
            let p = item.path();
            if item.file_name().to_string_lossy().starts_with("answer-")
                && !linked(&p)
                && p.join(".zhishi-capture").is_file()
                && item
                    .metadata()
                    .and_then(|m| m.modified())
                    .ok()
                    .and_then(|t| t.elapsed().ok())
                    .is_some_and(|d| d.as_secs() > 3600)
            {
                let _ = fs::remove_dir_all(p);
            }
        }
    }
    let dir = tempfile::Builder::new()
        .prefix("answer-")
        .tempdir_in(root)
        .map_err(|_| "无法创建收藏临时文件")?;
    fs::write(dir.path().join(".zhishi-capture"), b"").map_err(|_| "无法创建收藏临时文件")?;
    Ok(dir)
}

fn linked(p: &Path) -> bool {
    let Ok(m) = p.symlink_metadata() else {
        return true;
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if m.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    m.is_symlink()
}

fn bounded(p: &Path, max: u64) -> Option<Vec<u8>> {
    let m = p.symlink_metadata().ok()?;
    if !m.is_file() || m.len() > max || linked(p) {
        return None;
    }
    fs::read(p).ok()
}

fn url_key(s: &str) -> Option<String> {
    let mut url = tauri::Url::parse(s.trim()).ok()?;
    if !matches!(url.scheme(), "https" | "blob") {
        return None;
    }
    url.set_fragment(None);
    Some(url.to_string())
}

struct Frame {
    name: String,
    origin: Option<String>,
    html: String,
}
#[derive(Default)]
struct Resources {
    frames: Vec<Frame>,
    files: Vec<(String, std::path::PathBuf)>,
}
fn local_name(s: &str) -> Option<&str> {
    let file = s.strip_prefix("./").unwrap_or(s);
    let file = file.strip_prefix("answer_files/").unwrap_or(file);
    if file.is_empty() || file.contains(['/', '\\', ':']) || file.starts_with('.') {
        None
    } else {
        Some(file)
    }
}
impl Resources {
    fn read(dir: &Path) -> Self {
        let mut data = Self::default();
        let dir = dir.join("answer_files");
        if linked(&dir) {
            return data;
        }
        let Ok(files) = fs::read_dir(dir) else {
            return data;
        };
        let mut budget = 18_000_000;
        for f in files.flatten().take(1600) {
            if !f.file_type().is_ok_and(|v| v.is_file()) || linked(&f.path()) {
                continue;
            }
            let Ok(name) = f.file_name().into_string() else {
                continue;
            };
            let name = name.replace(' ', "%20");
            if name.ends_with(".html") || name.ends_with(".htm") {
                let Some(bytes) = bounded(&f.path(), budget.min(2_500_000)) else {
                    continue;
                };
                budget -= bytes.len() as u64;
                let Ok(html) = String::from_utf8(bytes) else {
                    continue;
                };
                let origin = html.lines().take(3).find_map(|s| {
                    s.split_once("saved from url=(")?
                        .1
                        .split_once(')')?
                        .1
                        .split_once(" -->")
                        .and_then(|(url, _)| url_key(url))
                });
                data.frames.push(Frame { name, origin, html });
            } else {
                data.files.push((name, f.path()));
            }
        }
        data
    }
    fn picture(&self, src: &str) -> Option<String> {
        if src.starts_with("data:image/") && src.len() < 6_000_000 {
            return Some(src.into());
        }
        let name = local_name(src)?;
        let (_, p) = self.files.iter().find(|(n, _)| n == name)?;
        let b = bounded(p, 4_000_000)?;
        let mime = if b.starts_with(b"\x89PNG\r\n\x1a\n") {
            "png"
        } else if b.starts_with(&[255, 216, 255]) {
            "jpeg"
        } else if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") {
            "webp"
        } else if b.starts_with(b"GIF8") {
            "gif"
        } else {
            return None;
        };
        use base64::Engine;
        Some(format!(
            "data:image/{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(b)
        ))
    }
    fn resolve(&self, el: &Selection, title: &str, depth: usize) -> Option<String> {
        if depth > 4 {
            return None;
        }
        if let Some(raw) = el.attr("srcdoc") {
            if !raw.trim().is_empty() {
                return self.component(&raw, title, depth);
            }
        }
        let src = el.attr("src")?;
        if let Some(name) = local_name(&src) {
            let doc = self.frames.iter().find(|f| f.name == name)?;
            return self.component(&doc.html, title, depth);
        }
        let key = url_key(&src)?;
        let mut candidates = self
            .frames
            .iter()
            .filter(|f| f.origin.as_ref() == Some(&key));
        let first = candidates.next()?;
        // A provider may reuse a single outer frame URL across different
        // widgets. Never pair by file enumeration or response order.
        if candidates.next().is_none() {
            return self.component(&first.html, title, depth);
        }
        let mut matches = Vec::new();
        for f in self
            .frames
            .iter()
            .filter(|f| f.origin.as_ref() == Some(&key))
            .take(40)
        {
            let doc = Document::from(f.html.as_str());
            let name = doc.select("main h1,main h2,main h3,main h4,body h1,body h2,body h3,title");
            if name.iter().any(|s| titles_match(title, &s.text())) {
                matches.push(f)
            }
        }
        if matches.len() != 1 {
            return None;
        }
        self.component(&matches[0].html, title, depth)
    }
    // Only CSS files explicitly referenced by this component and present in
    // the same temporary snapshot. Keep external scripts as identifiers for
    // the app's fixed library catalog. Never read a saved site's JS bundles.
    fn local_styles(&self, root: &Selection) -> Option<()> {
        let mut budget = 60_000;
        for link in root.select("link[rel~=stylesheet]").iter() {
            let href = link.attr("href")?;
            let name = local_name(&href)?;
            if !name.to_ascii_lowercase().ends_with(".css") {
                return None;
            }
            let (_, p) = self.files.iter().find(|(n, _)| n == name)?;
            let raw = bounded(p, budget)?;
            budget -= raw.len() as u64;
            let css = String::from_utf8(raw).ok()?;
            if css.to_ascii_lowercase().contains("</style") {
                return None;
            }
            link.replace_with_html(format!("<style>{css}</style>"));
        }
        Some(())
    }
    fn component(&self, html: &str, title: &str, depth: usize) -> Option<String> {
        if html.len() > 2_500_000 {
            return None;
        }
        let doc = Document::from(html);
        let host = doc.select("main").first();
        let legacy = host
            .select("style[id$='visualization-document-overflow']")
            .exists();
        // New visualizations place sizing, transport and bootstrapping outside
        // <main>. Only detach an unambiguous widget with its own script.
        let widget = doc.select("main").length() == 1
            && host.select("script:not([src])").exists()
            && host
                .select("button,canvas,svg,input,select,[role=button]")
                .exists()
            && host
                .select("[style*='--viz-'],style[id*='visualization-']")
                .exists()
            && doc.select("body > script").exists();
        if legacy || widget {
            self.local_styles(&host)?;
            // Exclude the provider's frame transport and measurement scripts.
            let mut content = String::new();
            // The frame wrapper may include provider infrastructure in <head>.
            // Keep only candidate demo imports, never unrelated page scripts.
            for tag in doc.select("head script[src]").iter() {
                let Some(src) = tag.attr("src") else { continue };
                let path = src.to_ascii_lowercase();
                let name = path
                    .trim_end_matches(".download")
                    .rsplit('/')
                    .next()
                    .unwrap_or("");
                if ["three.", "orbitcontrols.", "chart.", "matter."]
                    .iter()
                    .any(|s| name.starts_with(s))
                    || name == "three"
                    || name == "matter-js"
                    || ["three@", "chart.js@", "matter-js@"]
                        .iter()
                        .any(|s| name.starts_with(s))
                {
                    content.push_str(&tag.html());
                }
            }
            for child in host.children().iter() {
                if child.is("style[id$='visualization-document-overflow']") {
                    break;
                }
                if !child.is("script,link,meta,base")
                    || child.is("script[src],script[type=importmap],script[type=module]")
                    || (child.is("script")
                        && (widget
                            || ["THREE.", "new Chart(", "Matter."]
                                .iter()
                                .any(|token| child.text().contains(*token))))
                {
                    content.push_str(&child.html())
                }
            }
            return Some(content);
        }
        let sub = doc.select("body iframe");
        if sub.length() == 1
            && !doc
                .select("body button,body svg,body canvas,body input")
                .exists()
        {
            return self.resolve(&sub, title, depth + 1);
        }
        self.local_styles(&doc.select("html"))?;
        // Self-contained HTML artifacts, including Gemini srcdoc previews.
        if doc
            .select("form,input[type=password],iframe,object,embed,base,link[rel=stylesheet]")
            .exists()
        {
            return None;
        }
        let mut result = String::new();
        for child in doc.select("head style, head script").iter() {
            result.push_str(&child.html())
        }
        result.push_str(&doc.select("body").inner_html());
        Some(result)
    }
}

fn titles_match(a: &str, b: &str) -> bool {
    fn tokens(s: &str) -> Vec<String> {
        let s = s.to_lowercase();
        s.split(|c: char| !c.is_alphanumeric())
            .filter(|t| t.chars().count() >= 2)
            .filter(|t| {
                !matches!(
                    *t,
                    "演示"
                        | "动态演示"
                        | "交互演示"
                        | "动画"
                        | "可视化"
                        | "preview"
                        | "demo"
                        | "interactive"
                        | "visualization"
                )
            })
            .map(String::from)
            .collect()
    }
    let (a, b) = (tokens(a), tokens(b));
    a.iter()
        .any(|x| b.iter().any(|y| x == y || x.contains(y) || y.contains(x)))
}

const PREVIEW:&str="immersive-entry-chip,immersive-entry,canvas-entry-chip,[data-test-id='canvas-entry'],[data-test-id='immersive-entry']";
pub(super) fn needs_resources(site: Website, html: &str) -> bool {
    html.contains("<iframe")
        || html.contains("<img")
        || (site == Website::Gemini
            && (html.contains("immersive-entry") || html.contains("canvas-entry")))
}

fn trim_chrome(root: &Selection, site: Website) {
    // A visible file card is not the attachment. Keep that distinction after
    // removing the website's action buttons.
    for button in root.select("button").iter() {
        if matches!(
            button.text().trim(),
            "打开文件" | "下载文件" | "Open file" | "Download file"
        ) {
            button.replace_with_html("<span>（打开文件需回官网）</span>");
        }
    }
    // Retain visible option text, never form state or a hidden answer key.
    for option in root.select("[role=radiogroup] button[role=radio]").iter() {
        if !option.text().trim().is_empty() {
            option.rename("span");
        }
    }
    root.select("[data-pending-preview]")
        .remove_attr("data-pending-preview");
    root.select("svg foreignObject,svg image").remove();
    if site == Website::Gemini {
        // Canvas previews can live outside the answer. An explicit control
        // relationship is required; do not grab a different, open panel.
        for chip in root.select(PREVIEW).iter() {
            if chip.select("iframe").exists() {
                continue;
            }
            let id = chip
                .attr("aria-controls")
                .or_else(|| chip.select("[aria-controls]").first().attr("aria-controls"));
            chip.replace_with_html(
                "<iframe title=\"画布预览\" data-pending-preview=\"\"></iframe>",
            );
            if let Some(id) = id.filter(|s| !s.is_empty() && s.len() <= 128) {
                root.select("iframe[data-pending-preview='']")
                    .last()
                    .set_attr("data-pending-preview", &id);
            }
        }
    }
    root.select("script,style,form,textarea,button,noscript,template,nav,header,[role=toolbar],[role=button],[aria-hidden=true],[hidden],[contenteditable=true],.sr-only,.visually-hidden,[data-testid=copy-turn-action-button]").remove();
    match site{
        Website::ChatGpt=>root.select("[data-message-author-role=user],[data-message-author-role=tool],[data-testid=assistant-turn-action-bar]").remove(),
        Website::Gemini=>root.select("user-query,model-thoughts,thinking-panel,response-footer,response-feedback,source-footnote,mat-icon,.response-container-header,.response-container-footer,.avatar,.model-thoughts").remove(),
    }
}
fn source_text(el: &Selection) -> String {
    el.text().split_whitespace().collect()
}
pub(super) fn extract(site: Website, target: &Target, folder: Option<&Path>) -> R<String> {
    let live = Document::from(target.html.as_str());
    let root = live.select("body").first();
    if root
        .select("[aria-busy=true],.result-streaming,[data-is-streaming=true],.response-streaming")
        .exists()
    {
        return Err("回答或演示仍在加载，请完成后再收藏。".into());
    }
    trim_chrome(&root, site);
    let saved = folder
        .and_then(|d| bounded(&d.join("answer.html"), 22_000_000))
        .and_then(|raw| String::from_utf8(raw).ok())
        .map(Document::from);
    let mut consistent = false;
    let mut prior = None;
    if let Some(doc) = &saved {
        let turns = doc.select(target.selector);
        if turns.length() == target.count {
            if let Some(sel) = turns.iter().nth(target.index) {
                trim_chrome(&sel, site);
                consistent = source_text(&root) == source_text(&sel)
                    && root.select("iframe,img").length() == sel.select("iframe,img").length();
                if consistent {
                    prior = Some(sel)
                }
            }
        }
    }
    if saved.is_some() && !consistent && root.select("iframe,img").exists() {
        return Err("回答内容已发生变化，请等演示加载完成再收藏。".into());
    }
    let files = folder
        .filter(|_| consistent)
        .map(Resources::read)
        .unwrap_or_default();
    let base = prior.as_ref().unwrap_or(&root);
    let mut items = Vec::new();
    let mut budget = 14_000_000usize;
    let originals = root.select("iframe,img");
    for (i, media) in base.select("iframe,img").iter().enumerate() {
        if i >= 50 {
            return Err("当前回答包含过多附件，请分段收藏。".into());
        }
        let label = media
            .attr("title")
            .or_else(|| media.attr("aria-label"))
            .or_else(|| media.attr("alt"))
            .unwrap_or_default();
        let label = label.chars().take(120).collect::<String>();
        let frame = media.is("iframe");
        let value = if frame {
            let linked=media.attr("data-pending-preview").and_then(|id|{
                if id.is_empty() || !consistent || site!=Website::Gemini{return None}
                let doc=saved.as_ref()?;
                let matches=doc.select("immersive-panel[id],canvas-panel[id],[role=tabpanel][id],[role=region][id],iframe[id]");
                let mut matches=matches.iter().filter(|el|el.attr("id")==Some(id.clone()));
                let first=matches.next()?;
                if matches.next().is_some(){return None}
                let node=if first.is("iframe"){first}else{first.select("iframe")};
                if node.length()!=1{return None}
                files.resolve(&node,&label,0)
            });
            let original = originals.iter().nth(i);
            linked
                .or_else(|| files.resolve(&media, &label, 0))
                .or_else(|| {
                    original
                        .filter(|n| n.attr("srcdoc").is_some())
                        .and_then(|n| files.resolve(&n, &label, 0))
                })
                .filter(|s| s.len() <= 330_000)
        } else {
            media.attr("src").and_then(|s| files.picture(&s))
        };
        let value = value.filter(|v| v.len() <= budget);
        budget -= value.as_ref().map_or(0, String::len);
        items.push(json!({"kind":if frame{"demo"}else{"image"},"title":label,"content":value}));
    }
    root.select("iframe").set_html("");

    for (i, media) in root.select("iframe,img").iter().enumerate() {
        media.remove_all_attrs();
        media.set_attr("data-asset", &i.to_string());
    }
    for e in root.select("*").iter() {
        if !e.is("iframe,img") {
            let attrs = [
                "class",
                "style",
                "encoding",
                "colspan",
                "rowspan",
                "data-math",
                "data-tex",
                "data-latex",
                "role",
                "width",
                "height",
            ];
            let graphic = e.is("svg, svg *");
            for attr in e.attrs() {
                let key: &str = attr.name.local.as_ref();
                let geometric = graphic
                    && !key.starts_with("on")
                    && !key.starts_with("data-")
                    && !matches!(key, "href" | "src" | "nonce");
                if !(attrs.contains(&key) || geometric || (key == "href" && e.is("a"))) {
                    e.remove_attr(key)
                }
            }
        }
    }
    Ok(
        json!({"html":root.inner_html().to_string(),"media":items,"question":target.question})
            .to_string(),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn target(site: Website, html: &str) -> Target {
        Target {
            question: None,
            selector: selectors(site)[0],
            index: 0,
            count: 1,
            html: html.into(),
        }
    }
    fn saved(site: Website, target: &Target, doc: &str, frames: &[(&str, &str)]) -> Value {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("answer_files");
        fs::create_dir(&path).unwrap();
        fs::write(temp.path().join("answer.html"), doc).unwrap();
        for (name, data) in frames {
            fs::write(path.join(name), data).unwrap()
        }
        serde_json::from_str(&extract(site, target, Some(temp.path())).unwrap()).unwrap()
    }

    #[test]
    fn standalone_widget_keeps_only_its_own_initialization() {
        let frame = r#"<html><head><script src="host.js"></script></head><body>
            <script>transport()</script><main><div style="color:var(--viz-text)" data-ready="1">
            <button>next</button></div><script>startDemo()</script></main>
            <script>measure()</script></body></html>"#;
        let files = Resources::default();
        let kept = files.component(frame, "demo", 0).unwrap();
        assert!(kept.contains("startDemo()") && kept.contains("next"));
        assert!(
            !kept.contains("transport") && !kept.contains("measure") && !kept.contains("host.js")
        );
        let unknown = frame.replace("--viz-text", "--other");
        assert!(files
            .component(&unknown, "demo", 0)
            .unwrap()
            .contains("host.js"));
    }
    #[test]
    fn prompt_is_scoped_and_filing_controls_removed() {
        assert_eq!(
            prompt_text(
                Website::Gemini,
                "<user-query>你说 树的遍历…树的遍历有哪些？</user-query>"
            )
            .as_deref(),
            Some("树的遍历有哪些？")
        );
        assert_eq!(
            prompt_text(Website::Gemini, "<user-query>你说 甲…乙</user-query>").as_deref(),
            Some("你说 甲…乙")
        );
        let html = "<div data-user-message-bubble><div data-search-result-target>甲<br>乙</div><button>edit</button><span hidden>other</span></div>";
        assert_eq!(
            prompt_text(Website::ChatGpt, html).as_deref(),
            Some("甲\n乙")
        );
        assert_eq!(prompt_text(Website::Gemini, "<user-query><div class=query-text>one</div><textarea>draft</textarea></user-query>").as_deref(),Some("one"));
        assert_eq!(
            prompt_text(Website::Gemini, "<user-query hidden>skip</user-query>"),
            None
        );
        let site = Website::ChatGpt;
        let mut item = target(site,"<p>Pick</p><div role=radiogroup><label><button role=radio value=secret></button>A</label><button role=radio>B</button></div>");
        item.question = Some("current".into());
        let raw = extract(site, &item, None).unwrap();
        assert!(
            raw.contains("current")
                && raw.contains("radiogroup")
                && raw.contains(">B<")
                && !raw.contains("secret")
        );
    }
    #[test]
    fn center_is_preferred_and_background_is_ignored() {
        assert!(visibility(720., 140., 445.) > visibility(720., 450., 820.));
        assert_eq!(visibility(720., -900., -2.), 0.);
        assert_eq!(visibility(720., 800., 1200.), 0.);
    }
    #[test]
    fn only_matching_turn_with_multiple_independent_demos() {
        let site = Website::ChatGpt;
        let other = "<section data-final-response><div data-response-body>private</div></section>";
        let body = r#"<div data-response-body><p>Start</p><iframe src="./answer_files/frame.html"></iframe><p>Middle</p><iframe src="./answer_files/more.html"></iframe><p>End</p></div>"#;
        let page = format!("<main>{other}<section data-final-response>{body}</section></main>");
        let files=[("frame.html","<main><style>.n{color:red}</style><div>one<script>update()</script></div><style id='example-visualization-document-overflow'></style><script>private()</script></main>"),("more.html","<button>two</button><script>advance()</script>")];
        let mut selected = target(site, body);
        selected.index = 1;
        selected.count = 2;
        let out = saved(site, &selected, &page, &files);
        assert!(!out.to_string().contains("private"));
        assert!(out["media"][0]["content"]
            .as_str()
            .unwrap()
            .contains("update()"));
        assert!(out["media"][1]["content"]
            .as_str()
            .unwrap()
            .contains("advance()"));
        let html = out["html"].as_str().unwrap();
        assert!(
            html.find("data-asset=\"0\"") < html.find("Middle")
                && html.find("Middle") < html.find("data-asset=\"1\"")
        );
        selected.html = body.replace("Start", "Changed");
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("answer.html"), page).unwrap();
        assert!(extract(site, &selected, Some(dir.path())).is_err());
    }
    #[test]
    fn distinguish_nested_frames_or_report_ambiguity() {
        let body = r#"<div data-response-body><iframe title="星际轨道" src="./answer_files/frame.html"></iframe></div>"#;
        let site = Website::ChatGpt;
        let page = format!("<main><section data-final-response>{body}</section></main>");
        let first="<!-- saved from url=(0024)https://example.invalid/ -->\n<h2>星际轨道</h2><script>orbit()</script>";
        let second="<!-- saved from url=(0024)https://example.invalid/ -->\n<h2>水滴</h2><script>rain()</script>";
        let mut files = [
            (
                "frame.html",
                "<iframe src='https://example.invalid/#position'></iframe>",
            ),
            ("a.html", second),
            ("b.html", first),
        ];
        let out = saved(site, &target(site, body), &page, &files);
        assert!(out["media"][0]["content"]
            .as_str()
            .unwrap()
            .contains("orbit()"));
        files[1].1 = first;
        assert!(saved(site, &target(site, body), &page, &files)["media"][0]["content"].is_null());
    }
    #[test]
    fn gemini_srcdoc_and_explicitly_related_preview_only() {
        let site = Website::Gemini;
        let body = r#"<model-response><model-thoughts>hidden</model-thoughts><message-content>Sample<iframe srcdoc="&lt;button&gt;One&lt;/button&gt;&lt;script&gt;start()&lt;/script&gt;"></iframe><immersive-entry-chip aria-controls="drawing">Open</immersive-entry-chip></message-content><response-footer>hidden</response-footer></model-response>"#;
        let page=format!("{body}<aside role='region' id='drawing'><iframe src='./answer_files/b.html'></iframe></aside>");
        let files = [("b.html", "<button>Two</button><script>draw()</script>")];
        let out = saved(site, &target(site, body), &page, &files);
        assert!(!out.to_string().contains("hidden"));
        assert!(out["media"][0]["content"]
            .as_str()
            .unwrap()
            .contains("start()"));
        assert!(out["media"][1]["content"]
            .as_str()
            .unwrap()
            .contains("draw()"));
        let other = saved(
            site,
            &target(site, body),
            &page.replace("id='drawing'", "id='other'"),
            &files,
        );
        assert!(other["media"][1]["content"].is_null());
    }
    #[test]
    fn wrapped_demo_keeps_library_and_initializer_but_omits_bootstrap() {
        let page = r#"<head><script src="./site.js"></script><script src="./chart.umd.min.js.download"></script></head>
        <main><canvas></canvas><script>new Chart(plot, data)</script>
        <style id="frame-visualization-document-overflow"></style><script>provider()</script></main>"#;
        let out = Resources::default().component(page, "", 0).unwrap();
        assert!(out.contains("chart.umd.min.js.download") && out.contains("new Chart("));
        assert!(!out.contains("site.js") && !out.contains("provider()"));
    }

    #[test]
    fn local_style_is_scoped_and_script_is_only_a_reference() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("answer_files");
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("theme.css"), ".plot{color:green}").unwrap();
        fs::write(dir.join("chart.umd.js.download"), "never_read()").unwrap();
        let resources = Resources::read(temp.path());
        for prefix in ["./", "./answer_files/"] {
            let inner = format!(
                r#"<link rel="stylesheet" href="{prefix}theme.css"><script src="{prefix}chart.umd.js.download"></script><canvas class="plot"></canvas>"#
            );
            for page in [inner.clone(),format!("<main>{inner}<style id='x-visualization-document-overflow'></style><script>private()</script></main>")]{
                let out=resources.component(&page,"test",0).unwrap();
                assert!(out.contains(".plot{color:green}"));
                assert!(out.contains("chart.umd.js.download"));
                assert!(!out.contains("never_read")&&!out.contains("private()")&&!out.contains("<link"));
            }
        }
        for name in [
            "../theme.css",
            "https://invalid.test/theme.css",
            "chart.umd.js.download",
            "not-found.css",
        ] {
            let page = format!(r#"<link rel="stylesheet" href="{name}"><canvas></canvas>"#);
            assert!(resources.component(&page, "test", 0).is_none())
        }
        let page = r#"<link rel="stylesheet" href="theme.css"><canvas></canvas>"#;
        fs::write(
            dir.join("theme.css"),
            "</StYle><script>unexpected()</script>",
        )
        .unwrap();
        assert!(resources.component(page, "test", 0).is_none());
        fs::write(dir.join("theme.css"), " ".repeat(60001)).unwrap();
        assert!(resources.component(page, "test", 0).is_none());
    }

    #[test]
    fn no_unrelated_file_access_or_live_page_code() {
        for s in [
            "/foo",
            "..\\file",
            "C:/foo",
            "./answer_files/../foo",
            "file:///a",
        ] {
            assert_eq!(local_name(s), None)
        }
        let site = Website::Gemini;
        let raw="<model-response><script>hidden()</script><svg viewBox='0 0 100 100'><circle onclick='hidden()' r='4'/></svg><iframe src='file:///file'></iframe></model-response>";
        let out = extract(site, &target(site, raw), None).unwrap();
        assert!(!out.contains("hidden") && !out.contains("file:"));
        assert!(out.contains("viewBox") && out.contains("circle"));
        assert!(extract(
            site,
            &target(
                site,
                "<model-response aria-busy='true'>Wait</model-response>"
            ),
            None
        )
        .is_err());
    }
}
