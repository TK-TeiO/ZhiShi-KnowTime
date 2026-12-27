//! Local stdio only. A tool may submit a draft, never commit a journal snapshot.
use super::{mcp, snapshot, storage, Result, INVALID, UNAVAILABLE};
use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior};
use serde_json::{json, Value};
use std::time::{SystemTime, UNIX_EPOCH};

const OFF: &str = "请先由用户在知时的「记入知时 → 本地助手」授权对应功能。";

pub(super) fn tools() -> Value {
    let tool = |name: &str, description: &str, read: bool, properties: Value, required: Value| {
        json!({
            "name":name,"description":description,
            "annotations":{"readOnlyHint":read,"destructiveHint":false,"openWorldHint":false},
            "inputSchema":{"type":"object","properties":properties,"required":required,"additionalProperties":false}
        })
    };
    let text = json!({"type":"string","minLength":1,"maxLength":120});
    let body = json!({"type":"string","minLength":1,"maxLength":30000});
    let labels =
        json!({"type":"array","items":{"type":"string","maxLength":60,"minLength":1},"maxItems":8});
    let note = json!({"title":text,"content":body,"category":labels,"tags":labels});
    let mut append = note.clone();
    append["targetId"] = text.clone();
    let reports = mcp::tools();
    json!([
        tool("create_note","提交一篇 Markdown 笔记草稿。category 为从大到小的分区。仅在用户要求时提交，须在知时确认。",false,note,json!(["title","content"])),
        tool("append_note","提交追加草稿。可提供搜索所得 targetId，最终由用户选择目标。",false,append,json!(["title","content"])),
        tool("create_plan","提交计划预览草稿。tasks 使用短横线列表和两空格子任务缩进。",false,json!({"title":text,"tasks":body}),json!(["title","tasks"])),
        tool("search_notes","仅搜索已授权的普通笔记标题，最多返回 20 个标识与标题。",true,json!({"query":text}),json!(["query"])),
        tool("get_study_summary","按自然日查询学习统计，需学习监督授权。",true,reports[0]["inputSchema"]["properties"].clone(),json!([])),
        tool("get_focus_history","查询一天的专注记录，需学习监督明细授权。",true,reports[1]["inputSchema"]["properties"].clone(),json!([]))
    ])
}

fn connect() -> Result<Connection> {
    let path = storage::current_path().map_err(|_| UNAVAILABLE)?;
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(|_| UNAVAILABLE)?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=1200;")
        .map_err(|_| UNAVAILABLE)?;
    Ok(db)
}

fn flags(db: &Connection) -> Result<[bool; 3]> {
    let exists:bool=db.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name='intake_access' AND type='table')",[],|r|r.get(0)).map_err(|_|UNAVAILABLE)?;
    if !exists {
        return Ok([false; 3]);
    }
    db.query_row(
        "SELECT drafts=1,titles=1,study=1 FROM intake_access WHERE id=1",
        [],
        |r| Ok([r.get(0)?, r.get(1)?, r.get(2)?]),
    )
    .optional()
    .map(|v| v.unwrap_or_default())
    .map_err(|_| UNAVAILABLE)
}

fn manage(db: &mut Connection, update: Option<Value>, dismiss: Option<String>) -> Result<Value> {
    let tx = db.transaction().map_err(|_| UNAVAILABLE)?;
    if let Some(v) = update {
        let flag = |k: &str| v[k].as_bool().ok_or(INVALID);
        let access = [flag("drafts")?, flag("titles")?, flag("study")?];
        tx.execute_batch("CREATE TABLE IF NOT EXISTS intake_access(id INTEGER PRIMARY KEY CHECK(id=1),drafts INTEGER,titles INTEGER,study INTEGER);
            CREATE TABLE IF NOT EXISTS intake_draft(id TEXT PRIMARY KEY, body TEXT UNIQUE NOT NULL);").map_err(|_|UNAVAILABLE)?;
        tx.execute(
            "INSERT OR REPLACE INTO intake_access VALUES(1,?1,?2,?3)",
            access,
        )
        .map_err(|_| UNAVAILABLE)?;
    }
    let [drafts, titles, study] = flags(&tx)?;
    let mut pending = vec![];
    let exists: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name='intake_draft' AND type='table')",
            [],
            |r| r.get(0),
        )
        .map_err(|_| UNAVAILABLE)?;
    if exists {
        if let Some(id) = dismiss {
            if tx
                .execute("DELETE FROM intake_draft WHERE id=?1", [id])
                .map_err(|_| UNAVAILABLE)?
                != 1
            {
                return Err("草稿已变更，请刷新。");
            }
        }
        let mut stmt = tx
            .prepare("SELECT id,body FROM intake_draft ORDER BY rowid DESC LIMIT 40")
            .map_err(|_| UNAVAILABLE)?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|_| UNAVAILABLE)?;
        for row in rows {
            let (id, body) = row.map_err(|_| UNAVAILABLE)?;
            pending.push(json!({"id":id,"draft":serde_json::from_str::<Value>(&body).map_err(|_|UNAVAILABLE)?}));
        }
    }
    tx.commit().map_err(|_| UNAVAILABLE)?;
    Ok(json!({"access":{"drafts":drafts,"titles":titles,"study":study},"pending":pending}))
}

#[tauri::command]
pub fn note_inbox(
    window: tauri::Window,
    update: Option<Value>,
    dismiss: Option<String>,
) -> crate::R<Value> {
    if window.label() != "main" {
        return Err("仅限知时主窗口。".into());
    }
    let _gate = crate::STORAGE_GATE.lock().map_err(|_| UNAVAILABLE)?;
    let _lock = storage::lock().map_err(|_| UNAVAILABLE)?;
    let mut result = manage(&mut connect()?, update, dismiss)?;
    result["executable"] = json!(std::env::current_exe().map_err(|_| UNAVAILABLE)?);
    Ok(result)
}

fn field(v: &Value, max: usize) -> Result<&str> {
    v.as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.encode_utf16().count() <= max && !s.contains('\0'))
        .ok_or(INVALID)
}
fn draft(name: &str, args: &Value) -> Result<Value> {
    let title = field(&args["title"], 120)?;
    if name == "create_plan" {
        let tasks = field(&args["tasks"], 30000)?;
        if !tasks.starts_with("- ") {
            return Err(INVALID);
        }
        return Ok(json!({"format":"zhishi-plan","version":1,"title":title,"tasks":tasks}));
    }
    let list = |key: &str| -> Result<Vec<&str>> {
        let Some(v) = args.get(key) else {
            return Ok(vec![]);
        };
        let values = v.as_array().filter(|x| x.len() <= 8).ok_or(INVALID)?;
        values.iter().map(|x| field(x, 60)).collect()
    };
    let mut data = json!({"format":"zhishi-note","version":1,"title":title,
        "category":list("category")?,"tags":list("tags")?,
        "blocks":[{"type":"markdown","content":field(&args["content"],30000)?}]});
    if name == "append_note" {
        data["action"] = json!("append");
        if let Some(id) = args.get("targetId") {
            data["targetId"] = json!(field(id, 120)?)
        }
    }
    Ok(data)
}

fn request(db: &mut Connection, name: &str, args: &Value) -> Result<Value> {
    let spec = tools()
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == name)
        .ok_or(INVALID)?
        .clone();
    if args
        .as_object()
        .ok_or(INVALID)?
        .keys()
        .any(|key| spec["inputSchema"]["properties"].get(key).is_none())
    {
        return Err(INVALID);
    }
    let [drafts, titles, study] = flags(db)?;
    match name {
        "get_study_summary" | "get_focus_history" if study => {
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|_| UNAVAILABLE)?
                .as_millis() as i64;
            snapshot(
                db,
                if name == "get_focus_history" {
                    "zhishi_day"
                } else {
                    "zhishi_overview"
                },
                args,
                now,
            )
        }
        "search_notes" if titles => {
            let query = field(&args["query"], 120)?;
            let mut stmt=db.prepare("SELECT n.value->>'$.id',substr(n.value->>'$.document.title',1,120)
                FROM journal j,json_each(j.body,'$.notes') n
                WHERE j.id=1 AND n.value->>'$.kind'='知识笔记'
                AND COALESCE(n.value->>'$.document.localOnly',0)=0
                AND NOT EXISTS(SELECT 1 FROM json_each(n.value,'$.document.pages') p WHERE p.value->'$.excerpt' IS NOT NULL)
                AND instr(lower(n.value->>'$.document.title'),lower(?1))>0 LIMIT 20").map_err(|_|UNAVAILABLE)?;
            let hits = stmt
                .query_map([query], |r| {
                    Ok(json!({"id":r.get::<_,String>(0)?,"title":r.get::<_,String>(1)?}))
                })
                .map_err(|_| UNAVAILABLE)?;
            Ok(json!({"notes":hits.collect::<rusqlite::Result<Vec<_>>>().map_err(|_|UNAVAILABLE)?}))
        }
        "create_note" | "append_note" | "create_plan" if drafts => {
            let body = draft(name, args)?.to_string();
            let tx = db
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|_| UNAVAILABLE)?;
            let full: bool = tx
                .query_row("SELECT count(*)>=40 FROM intake_draft", [], |r| r.get(0))
                .map_err(|_| UNAVAILABLE)?;
            if full {
                return Err("待处理草稿已满，请先在知时处理。");
            }
            tx.execute(
                "INSERT OR IGNORE INTO intake_draft VALUES(lower(hex(randomblob(16))),?1)",
                [body],
            )
            .map_err(|_| UNAVAILABLE)?;
            tx.commit().map_err(|_| UNAVAILABLE)?;
            Ok(
                json!({"status":"pending","message":"已进入知时的本地助手收件箱，等待本人确认，尚未保存到笔记或计划。"}),
            )
        }
        _ => Err(OFF),
    }
}

pub(super) fn query(name: &str, args: &Value) -> Result<Value> {
    let _lock = storage::lock().map_err(|_| UNAVAILABLE)?;
    request(&mut connect()?, name, args)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn drafts_require_permission_dedupe_and_never_update_journal() {
        let db = &mut Connection::open_in_memory().unwrap();
        let n = json!({"title":"星图","content":"观星记录","tags":["天文"]});
        assert_eq!(request(db, "create_note", &n), Err(OFF));
        let change = |on: bool| Some(json!({"drafts":on,"titles":false,"study":false}));
        manage(db, change(true), None).unwrap();
        request(db, "create_note", &n).unwrap();
        request(db, "create_note", &n).unwrap();
        assert_eq!(request(db, "get_study_summary", &json!({})), Err(OFF));
        assert_eq!(request(db, "create_plan", &n), Err(INVALID));
        let state = manage(db, change(false), None).unwrap();
        assert_eq!(state["pending"].as_array().unwrap().len(), 1);
        assert_eq!(
            state["pending"][0]["draft"]["blocks"][0]["content"],
            "观星记录"
        );
        assert_eq!(request(db, "append_note", &n), Err(OFF));
        let id = state["pending"][0]["id"].as_str().unwrap().to_string();
        assert_eq!(manage(db, None, Some(id)).unwrap()["pending"], json!([]));
    }
    #[test]
    fn independent_permissions_and_private_titles() {
        let db = &mut Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE journal(id INTEGER,body TEXT)")
            .unwrap();
        let data = json!({"notes":[{"id":"a","kind":"知识笔记","text":"body","document":{"title":"星图"}},
        {"id":"b","kind":"知识笔记","document":{"localOnly":true,"title":"星云"}},
        {"id":"c","kind":"知识笔记","document":{"title":"星空","pages":[{"excerpt":{}}]}}]});
        db.execute("INSERT INTO journal VALUES(1,?1)", [data.to_string()])
            .unwrap();
        let args = json!({"query":"星"});
        assert_eq!(request(db, "search_notes", &args), Err(OFF));
        manage(
            db,
            Some(json!({"drafts":false,"titles":true,"study":true})),
            None,
        )
        .unwrap();
        assert_eq!(
            request(db, "search_notes", &args).unwrap(),
            json!({"notes":[{"id":"a","title":"星图"}]})
        );
        assert_eq!(
            request(db, "get_focus_history", &json!({})),
            Err(super::super::DENIED)
        );
    }
}
