//! Device-only DPAPI keys and a local, opt-in sync trigger. No listener or repository arguments.
use crate::{data_dir, local_protection, R};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::{io::Write, path::Path, time::Duration};
use zeroize::Zeroizing;

const KEY_ERR: &str = "无法使用本机保存的恢复码。请在同步面板重新解锁。";
const NO_APP: &str = "请在这台电脑打开知时，开启加密同步并允许本机外部 AI 请求同步。";
fn main_only(w: &tauri::Window) -> R<()> {
    if w.label() != "main" {
        return Err("仅限知时主窗口。".into());
    }
    Ok(())
}
fn key_file(root: &Path, id: &str, action: &str, input: Option<String>) -> R<Option<String>> {
    if id.len() != 36 || !id.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-') {
        return Err(KEY_ERR.into());
    }
    let path = root.join(format!("sync-{id}.dpapi"));
    match action {
        "save" => {
            let key = Zeroizing::new(input.ok_or(KEY_ERR)?);
            if key.len() != 43
                || !key
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
            {
                return Err(KEY_ERR.into());
            }
            let sealed = local_protection::protect(key.as_bytes(), true)?;
            let mut f = tempfile::NamedTempFile::new_in(root).map_err(|_| KEY_ERR)?;
            f.write_all(&sealed).map_err(|_| KEY_ERR)?;
            f.as_file().sync_all().map_err(|_| KEY_ERR)?;
            f.persist(&path).map_err(|_| KEY_ERR)?;
            Ok(None)
        }
        "load" => {
            let bytes = std::fs::read(path).map_err(|_| KEY_ERR)?;
            let raw = local_protection::protect(&bytes, false).map_err(|_| KEY_ERR)?;
            Ok(Some(String::from_utf8(raw).map_err(|_| KEY_ERR)?))
        }
        "forget" => {
            if path.exists() {
                std::fs::remove_file(path).map_err(|_| KEY_ERR)?;
            }
            Ok(None)
        }
        _ => Err(KEY_ERR.into()),
    }
}
#[tauri::command]
pub fn sync_key(
    window: tauri::Window,
    id: String,
    action: String,
    code: Option<String>,
) -> R<Option<String>> {
    main_only(&window)?;
    key_file(&data_dir().map_err(|_| KEY_ERR)?, &id, &action, code)
}
pub fn tools() -> Value {
    json!([{"name":"zhishi_sync","description":"仅当用户明确要求同步知时资料时调用。双向同步已授权的加密资料，返回数量，不读取正文，不接受仓库、路径或密钥。",
        "annotations":{"readOnlyHint":false,"destructiveHint":true,"openWorldHint":true},
        "inputSchema":{"type":"object","properties":{},"additionalProperties":false}}])
}

fn queue(create: bool) -> R<Option<Connection>> {
    let path = data_dir()
        .map_err(|_| NO_APP)?
        .join("sync-requests.sqlite3");
    if !path.is_file() && !create {
        return Ok(None);
    }
    let db = Connection::open(path).map_err(|_| NO_APP)?;
    db.busy_timeout(Duration::from_secs(2))
        .map_err(|_| NO_APP)?;
    if create {
        db.execute_batch("CREATE TABLE IF NOT EXISTS requests(id INTEGER PRIMARY KEY AUTOINCREMENT,started INTEGER NOT NULL,state TEXT NOT NULL,up INTEGER,down INTEGER);
            DELETE FROM requests WHERE started<unixepoch()-180;").map_err(|_|NO_APP)?;
    }
    Ok(Some(db))
}
pub fn query(name: &str, args: &Value) -> Result<Value, &'static str> {
    if name != "zhishi_sync" || !args.as_object().is_some_and(|a| a.is_empty()) {
        return Err("同步工具不接受参数。".into());
    }
    let db = queue(true).map_err(|_| NO_APP)?.ok_or(NO_APP)?;
    db.execute(
        "INSERT INTO requests(started,state) VALUES(unixepoch(),'new')",
        [],
    )
    .map_err(|_| NO_APP)?;
    let id = db.last_insert_rowid();
    let start = std::time::Instant::now();
    loop {
        let (status, up, down): (String, u32, u32) = db
            .query_row(
                "SELECT state,coalesce(up,0),coalesce(down,0) FROM requests WHERE id=?",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .map_err(|_| NO_APP)?;
        match status.as_str() {
            "new" if start.elapsed().as_secs() >= 10 => {
                if db
                    .execute("DELETE FROM requests WHERE id=? AND state='new'", [id])
                    .unwrap_or(0)
                    == 1
                {
                    return Err(NO_APP.into());
                }
            }
            "new" | "running" if start.elapsed().as_secs() < 135 => {}
            "done" | "failed" => {
                let _ = db.execute("DELETE FROM requests WHERE id=?", [id]);
                return if status == "done" {
                    Ok(json!({"synced":true,"uploaded":up,"downloaded":down}))
                } else {
                    Err("没有完成同步。请在知时查看连接、未保存编辑或冲突。".into())
                };
            }
            _ => return Err("等待超时，操作可能仍在进行。请检查知时同步结果。".into()),
        }
        std::thread::sleep(Duration::from_millis(300));
    }
}
#[tauri::command]
pub fn sync_poll(window: tauri::Window) -> R<Option<i64>> {
    main_only(&window)?;
    let Some(db) = queue(false)? else {
        return Ok(None);
    };
    db.query_row("UPDATE requests SET state='running' WHERE id=(SELECT id FROM requests WHERE state='new' AND started>=unixepoch()-9 ORDER BY id LIMIT 1) RETURNING id",[],|r|r.get(0)).optional().map_err(|_|NO_APP.into())
}
#[tauri::command]
pub fn sync_reply(window: tauri::Window, id: i64, ok: bool, up: u32, down: u32) -> R<()> {
    main_only(&window)?;
    queue(false)?
        .ok_or(NO_APP)?
        .execute(
            "UPDATE requests SET state=?,up=?,down=? WHERE id=? AND state='running'",
            params![if ok { "done" } else { "failed" }, up, down, id],
        )
        .map_err(|_| NO_APP)?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_sync_no_arguments() {
        assert!(query("zhishi_sync", &json!({"repo":"other"})).is_err());
        assert!(query("zhishi_overview", &json!({})).is_err());
        assert!(key_file(Path::new("."), "../bad", "load", None).is_err());
    }
    #[cfg(windows)]
    #[test]
    fn device_key_roundtrip() {
        let d = tempfile::tempdir().unwrap();
        let id = "00000000-0000-0000-0000-000000000001";
        let key = "a".repeat(43);
        key_file(d.path(), id, "save", Some(key.clone())).unwrap();
        let sealed = std::fs::read(d.path().join(format!("sync-{id}.dpapi"))).unwrap();
        assert!(!sealed.windows(key.len()).any(|x| x == key.as_bytes()));
        assert_eq!(key_file(d.path(), id, "load", None).unwrap(), Some(key));
        key_file(d.path(), id, "forget", None).unwrap();
        assert!(key_file(d.path(), id, "load", None).is_err());
    }
}
