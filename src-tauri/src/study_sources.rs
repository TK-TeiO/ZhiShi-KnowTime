//! Build the exact text that can be previewed in the desktop window.
//! Only the source selectors and a revision are retained by the grant.
use super::{Result, UNAVAILABLE};
use rusqlite::{Connection, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const INVALID: &str = "请选择有效的资料范围。";
const MISSING: &str = "资料不存在、仅限本机或已移出题集。请重新选择。";
const LIMIT: &str = "所选文字太多。请减少篇目或缩小页码范围。";
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}

fn part(out: &mut Vec<Value>, at: &str, body: &str) -> Result<()> {
    let mut fence = None;
    for (line, row) in body.lines().enumerate() {
        let s = row.trim();
        if let Some(symbol) = fence {
            if s.starts_with(symbol) {
                fence = None
            }
            continue;
        }
        if let Some(symbol) = ["~~~", "```"]
            .into_iter()
            .find(|d| s.starts_with(d) && s.contains("zhishi-"))
        {
            fence = Some(symbol);
            continue;
        }
        if s.is_empty() {
            continue;
        }
        if s.len() > 240_000 || out.len() >= 1500 {
            return Err(LIMIT);
        }
        let lowered = s.to_lowercase();
        if [
            "data:image/",
            "data:audio/",
            "data:application/",
            "-----begin private key",
            "authorization: bearer ",
            "sk-",
            "api_key=",
            "ghp_",
            "github_pat_",
        ]
        .iter()
        .any(|k| lowered.contains(k))
        {
            out.push(json!({"at":at,"text":"[已略去疑似凭据或附件的一行]"}));
            continue;
        }
        let chars: Vec<char> = s.chars().collect();
        for (p, chunk) in chars.chunks(900).enumerate() {
            if out.len() >= 1500 {
                return Err(LIMIT);
            }
            let location = if p == 0 {
                format!("{} · 第 {} 行", at, line + 1)
            } else {
                format!("{} · 第 {} 行 · 续 {}", at, line + 1, p)
            };
            out.push(json!({"at":location,"text":chunk.iter().collect::<String>()}));
        }
    }
    Ok(())
}

fn ordinary<'a>(data: &'a Value, id: &str) -> Result<&'a Value> {
    list(&data["notes"])
        .iter()
        .find(|n| {
            let doc = &n["document"];
            n["id"] == id
                && n["kind"] == "知识笔记"
                && doc.is_object()
                && matches!(doc.get("localOnly"), None | Some(Value::Bool(false)))
                && !list(&doc["pages"])
                    .iter()
                    .any(|p| p.get("excerpt").is_some())
        })
        .ok_or(MISSING)
}

fn journal_source(
    data: &Value,
    choice: &Value,
    week: &str,
    today: &str,
    out: &mut Vec<Value>,
) -> Result<String> {
    let id = text(&choice["id"]);
    if choice["kind"] == "card" {
        let card = list(&data["reviewCards"])
            .iter()
            .find(|c| c["id"] == id)
            .ok_or(MISSING)?;
        let source = text(&card["source"]["ref"]["noteId"]);
        if card["origin"] != "手工" || list(&data["notes"]).iter().any(|n| n["id"] == source) {
            ordinary(data, source)?;
        }
        if let Some(evidence) = card["evidence"]["ref"]["noteId"].as_str() {
            ordinary(data, evidence)?;
        }
        part(out, "卡片题面", text(&card["question"]))?;
        part(out, "卡片答案", text(&card["answer"]))?;
        part(out, "卡片解释", text(&card["why"]))?;
        let last = text(&card["last"]);
        let attempts = card["attempts"].as_u64().unwrap_or(0);
        let grade = text(&card["grade"]);
        part(
            out,
            "复习记录",
            &format!(
                "累计复习 {attempts} 次。最近自评 {} {}。下次复习 {}。",
                if last.is_empty() { "暂无" } else { last },
                grade,
                text(&card["due"])
            ),
        )?;
        return Ok("复习卡片".to_owned());
    }
    let n = ordinary(data, id)?;
    let doc = &n["document"];
    let title = text(&doc["title"]);
    if choice["kind"] == "note" {
        part(out, "核心笔记", text(&n["text"]))?;
        if choice["includeQA"] == true {
            let omitted = doc["summaryOmitted"].as_u64().unwrap_or(0) as usize;
            for (i, page) in list(&doc["pages"]).iter().enumerate().skip(omitted) {
                part(
                    out,
                    &format!("问答 {} · 问题", i + 1),
                    text(&page["question"]),
                )?;
                part(
                    out,
                    &format!("问答 {} · 回答", i + 1),
                    text(&page["answer"]),
                )?;
            }
        }
        return Ok(format!("{} / {}", text(&doc["section"]), title));
    }
    let plan = text(&choice["plan"]);
    let book = list(&data["items"])
        .iter()
        .find(|b| b["id"] == plan && text(&b["parent"]).is_empty())
        .ok_or(MISSING)?;
    let is_question = |tags: &Value| {
        list(tags)
            .iter()
            .any(|t| matches!(text(t), "错题" | "真题" | "练习题"))
    };
    let tagged = doc
        .get("tags")
        .map(is_question)
        .unwrap_or_else(|| list(&doc["pages"]).iter().any(|p| is_question(&p["tags"])));
    if !tagged || (!doc["bookRef"].is_object() && list(&doc["bookRefs"]).is_empty()) {
        return Err(MISSING);
    }
    let row = list(&data["bookPractice"])
        .iter()
        .find(|r| r["noteId"] == id && r["bookId"] == plan)
        .ok_or(MISSING)?;
    let setup = &row["setup"];
    let latest = list(&row["attempts"]).first().ok_or(MISSING)?;
    if !row["due"].is_string() {
        return Err("该题面已变更，暂无新作答。");
    }
    part(out, "练习题干", text(&setup["question"]))?;
    if !text(&setup["photo"]).is_empty() {
        part(out, "题图", "题目含图片，未提供图片。")?
    }
    let mut count = 0;
    for attempt in list(&row["attempts"]).iter().take(10) {
        let day = text(&attempt["day"]);
        if day < week || day > today || attempt["version"] != latest["version"] {
            continue;
        }
        count += 1;
        let label = format!("{} · 第 {} 条 · 本人自评", day, count);
        part(out, &label, text(&attempt["rating"]))?;
        part(out, &format!("{} · 作答", label), text(&attempt["work"]))?;
        if list(&attempt["ink"]).iter().any(|p| !list(p).is_empty()) {
            part(out, &label, "有手写推导，未提供笔迹。")?
        }
        part(
            out,
            &format!("{} · 错因或提醒", label),
            text(&attempt["cause"]),
        )?;
    }
    if count == 0 {
        return Err("该题近七天没有已提交的作答。");
    }
    Ok(format!(
        "{} / {}（近七天，最近 10 次内的自评）",
        text(&book["name"]),
        title
    ))
}

fn book_source(choice: &Value, out: &mut Vec<Value>) -> Result<String> {
    let id = text(&choice["id"]);
    let first = choice["from"].as_u64().ok_or(INVALID)?;
    let last = choice["to"].as_u64().ok_or(INVALID)?;
    if first == 0 || first > last || last > 50000 || last - first >= 30 {
        return Err("请每次选择连续 1 至 30 页。");
    }
    let dir = crate::data_dir().map_err(|_| UNAVAILABLE)?.join("学习资料");
    let mut db = super::open_read_only(&dir.join("shelf.sqlite3"))?;
    let tx = db.transaction().map_err(|_| UNAVAILABLE)?;
    let (title,format,pages,size):(String,String,u64,u64)=tx.query_row(
        "SELECT title,coalesce(format,'PDF'),pages,size FROM books LEFT JOIN book_formats ON book=id WHERE id=?1",[id],
        |r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).map_err(|_|MISSING)?;
    if id.len() != 64
        || !id.bytes().all(|b| b.is_ascii_hexdigit())
        || last > pages
        || !matches!(format.as_str(), "PDF" | "PPTX" | "EPUB" | "DOCX" | "MD")
    {
        return Err(INVALID);
    }
    let file = dir.join(format!("{}.{}", id, format.to_ascii_lowercase()));
    if !std::fs::symlink_metadata(file).is_ok_and(|m| m.is_file() && m.len() == size) {
        return Err("书架原件缺失或大小已变化，请重新导入。");
    }
    let mut stmt = tx
        .prepare("SELECT kind,plain FROM pages WHERE book=? AND n=?")
        .map_err(|_| UNAVAILABLE)?;
    for page in first..=last {
        let content: Option<(String, String)> = stmt
            .query_row(rusqlite::params![id, page], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()
            .map_err(|_| UNAVAILABLE)?;
        let (kind, plain) = content.unwrap_or_default();
        let source = match kind.as_str() {
            "text" => "原生文字",
            "corrected" => "手动校正",
            "ocr" => "OCR 识别",
            "scan" => "扫描页，无文字层",
            "failed" => "索引失败",
            _ => "尚未索引",
        };
        let at = format!("{} 第 {} 页 · {}", format, page, source);
        if plain.trim().is_empty() || !matches!(kind.as_str(), "text" | "corrected" | "ocr") {
            part(out, &at, "本页暂无可读文字。")?;
        } else {
            part(out, &at, &plain)?
        }
    }
    Ok(format!("{} · {} 第 {}–{} 页", title, format, first, last))
}

pub fn pack(db: &Connection, selection: &Value) -> Result<Value> {
    let scope = list(selection);
    if scope.is_empty() || scope.len() > 20 {
        return Err("每次请选择 1 至 20 项材料。");
    }
    let (week, today): (String, String) = db
        .query_row(
            "SELECT date('now','localtime','-6 days'),date('now','localtime')",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| UNAVAILABLE)?;
    let data = if scope.iter().any(|s| s["kind"] != "book") {
        let raw: String = db
            .query_row("SELECT body FROM journal WHERE id=1", [], |r| r.get(0))
            .map_err(|_| UNAVAILABLE)?;
        serde_json::from_str(&raw).map_err(|_| UNAVAILABLE)?
    } else {
        Value::Null
    };
    let mut sources = Vec::new();
    let mut bytes = 0;
    for (i, item) in scope.iter().enumerate() {
        let kind = text(&item["kind"]);
        if !matches!(kind, "note" | "practice" | "book" | "card")
            || text(&item["id"]).is_empty()
            || text(&item["id"]).len() > 512
            || item.to_string().len() > 1600
            || item.as_object().ok_or(INVALID)?.keys().any(|k| {
                !matches!(
                    k.as_str(),
                    "kind" | "id" | "plan" | "includeQA" | "from" | "to"
                )
            })
        {
            return Err(INVALID);
        }
        let mut parts = Vec::new();
        let title = if kind == "book" {
            book_source(item, &mut parts)?
        } else {
            journal_source(&data, item, &week, &today, &mut parts)?
        };
        if parts.is_empty() {
            return Err("材料没有可读正文，请调整选择或勾选问答。");
        }
        let mut headline = vec![];
        part(&mut headline, "标题", &title)?;
        let safe_title = headline
            .first()
            .and_then(|h| h["text"].as_str())
            .unwrap_or("未命名")
            .chars()
            .take(140)
            .collect::<String>();
        let source = json!({"ref":format!("S{}",i+1),"kind":kind,"title":safe_title,"parts":parts});
        bytes += source.to_string().len();
        if bytes > 420_000 {
            return Err(LIMIT);
        }
        sources.push(source);
    }
    let version = Sha256::digest(json!([selection, sources]).to_string().as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    Ok(json!({"version":version,"sources":sources}))
}
