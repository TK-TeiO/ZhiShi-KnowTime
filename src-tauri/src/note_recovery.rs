//! Local to this library. Recovery records are never part of journal.body.
use super::{err, storage, R, STORAGE_GATE};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};

fn init(db: &Connection) -> R<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS note_recovery(
            id INTEGER PRIMARY KEY AUTOINCREMENT, note TEXT NOT NULL,
            kind TEXT NOT NULL, slot TEXT UNIQUE, stamp INTEGER NOT NULL,
            title TEXT NOT NULL, size INTEGER NOT NULL, content TEXT NOT NULL);
         CREATE INDEX IF NOT EXISTS recovery_by_note ON note_recovery(note,kind,id);",
    )
    .map_err(err)
}

fn put(db: &Connection, note: &Value, kind: &str, slot: Option<&str>) -> R<i64> {
    let id = note["id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or("缺少笔记编号")?;
    if note["kind"] != "知识笔记" || !note["text"].is_string() {
        return Err("只能保留知识笔记".into());
    }
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(err)?
        .as_millis() as i64;
    let title: String = note["document"]["title"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("未命名笔记")
        .chars()
        .take(160)
        .collect();
    let raw = note.to_string();
    db.execute(
        "INSERT OR REPLACE INTO note_recovery(note,kind,slot,stamp,title,size,content)
         VALUES(?1,?2,?3,?4,?5,?6,?7)",
        params![id, kind, slot, stamp, title, raw.len() as i64, raw],
    )
    .map_err(err)?;
    Ok(db.last_insert_rowid())
}

fn prune(db: &Connection, budget: i64) -> R<()> {
    // Only automatically generated versions have a rolling limit. Drafts
    // and deleted notes are not evicted to make room for newer edits.
    db.execute(
        "DELETE FROM note_recovery WHERE id IN (
          SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY note ORDER BY id DESC) AS pos
          FROM note_recovery WHERE kind='version') WHERE pos>30)",
        [],
    )
    .map_err(err)?;
    db.execute(
        "DELETE FROM note_recovery WHERE id IN (
          SELECT id FROM (SELECT id, sum(size) OVER (ORDER BY id DESC) AS total,
          row_number() OVER (ORDER BY id DESC) AS pos FROM note_recovery WHERE kind='version')
          WHERE total>?1 AND pos>1)",
        [budget],
    )
    .map_err(err)?;
    Ok(())
}

fn notes(body: &Value) -> HashMap<&str, &Value> {
    body["notes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|n| n["kind"] == "知识笔记")
        .filter_map(|n| n["id"].as_str().map(|id| (id, n)))
        .collect()
}

// Called inside the same revision-checked transaction as the main write.
// Compare to the actual last commit, even when the JS write queue coalesced edits.
pub fn archive(db: &Connection, body: &Value) -> R<()> {
    init(db)?;
    let raw: String = db
        .query_row("SELECT body FROM journal WHERE id=1", [], |r| r.get(0))
        .map_err(err)?;
    let prior: Value = serde_json::from_str(&raw).map_err(err)?;
    let old = notes(&prior);
    let new = notes(body);
    let mut added = false;
    for (id, note) in &old {
        match new.get(id) {
            Some(next) if *next == *note => (),
            Some(_) => {
                put(db, note, "version", None)?;
                added = true;
            }
            None => {
                put(db, note, "trash", None)?;
            }
        }
    }
    for (id, note) in new {
        if old.contains_key(id) {
            continue;
        }
        let exists: bool = db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM note_recovery WHERE note=? AND kind='trash')",
                [id],
                |r| r.get(0),
            )
            .map_err(err)?;
        if exists {
            db.execute(
                "DELETE FROM note_recovery WHERE note=?1 AND kind='trash' AND content=?2",
                params![id, note.to_string()],
            )
            .map_err(err)?;
            added |= db
                .execute(
                    "UPDATE note_recovery SET kind='version' WHERE note=? AND kind='trash'",
                    [id],
                )
                .map_err(err)?
                > 0;
        }
    }
    if added {
        prune(db, 256 * 1024 * 1024)?;
    }
    Ok(())
}

fn request(db: &Connection, req: Value) -> R<Value> {
    init(db)?;
    let key = || req["id"].as_i64().filter(|n| *n > 0).ok_or("缺少恢复编号");
    let slot = || {
        req["slot"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 80)
            .ok_or("缺少草稿编号")
    };
    match req["action"].as_str().unwrap_or("") {
        "draft" => Ok(json!(put(db, &req["entry"], "draft", Some(slot()?))?)),
        "clear" => {
            db.execute(
                "DELETE FROM note_recovery WHERE kind='draft' AND slot=?1 AND id=?2",
                params![slot()?, key()?],
            )
            .map_err(err)?;
            Ok(Value::Null)
        }
        "count" => {
            let n: i64 = db
                .query_row(
                    "SELECT count(*) FROM note_recovery WHERE kind='draft'",
                    [],
                    |r| r.get(0),
                )
                .map_err(err)?;
            Ok(json!(n))
        }
        "list" => {
            let mut stmt = db
                .prepare("SELECT id,note,kind,stamp,title,size FROM note_recovery ORDER BY id DESC")
                .map_err(err)?;
            let records = stmt.query_map([], |r| Ok(json!({
                "id":r.get::<_,i64>(0)?, "note":r.get::<_,String>(1)?, "kind":r.get::<_,String>(2)?,
                "stamp":r.get::<_,i64>(3)?, "title":r.get::<_,String>(4)?, "size":r.get::<_,i64>(5)?
            }))).map_err(err)?;
            Ok(Value::Array(
                records.collect::<rusqlite::Result<Vec<_>>>().map_err(err)?,
            ))
        }
        "get" => {
            let raw: String = db
                .query_row(
                    "SELECT content FROM note_recovery WHERE id=?",
                    [key()?],
                    |r| r.get(0),
                )
                .map_err(|_| "该记录已变化，请重新打开恢复面板")?;
            serde_json::from_str(&raw).map_err(err)
        }
        "forget" => {
            let id = key()?;
            let kind = req["kind"].as_str().ok_or("缺少记录类型")?;
            let tx = db.unchecked_transaction().map_err(err)?;
            if kind == "trash" {
                tx.execute(
                    "DELETE FROM note_recovery WHERE kind='version' AND note IN
                    (SELECT note FROM note_recovery WHERE id=? AND kind='trash')",
                    [id],
                )
                .map_err(err)?;
            }
            if tx
                .execute(
                    "DELETE FROM note_recovery WHERE id=? AND kind=?",
                    params![id, kind],
                )
                .map_err(err)?
                != 1
            {
                return Err("记录已变化，请重新打开恢复面板".into());
            }
            tx.commit().map_err(err)?;
            Ok(Value::Null)
        }
        _ => Err("无效的恢复操作".into()),
    }
}

#[tauri::command]
pub fn note_recovery(window: tauri::WebviewWindow, req: Value) -> R<Value> {
    if window.label() != "main" {
        return Err("请在主窗口打开笔记恢复".into());
    }
    let _guard = STORAGE_GATE.lock().map_err(err)?;
    let _file = storage::lock()?;
    request(&storage::db()?, req)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{open, save_to};
    fn note(text: &str) -> Value {
        json!({"id":"n","kind":"知识笔记","text":text,"document":{"title":"示例","pages":[]}})
    }
    fn list(c: &Connection) -> Vec<Value> {
        request(c, json!({"action":"list"}))
            .unwrap()
            .as_array()
            .unwrap()
            .clone()
    }
    #[test]
    fn versions_and_trash_are_atomic_across_restart() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.db");
        let c = open(&path).unwrap();
        let first = json!({"notes":[note("甲"),{"kind":"手记","text":"样本"}]});
        let next = json!({"notes":[note("乙")]});
        save_to(&c, 0, first.clone()).unwrap();
        assert!(save_to(&c, 0, next.clone()).is_err());
        assert!(list(&c).is_empty());
        save_to(&c, 1, next.clone()).unwrap();
        save_to(&c, 2, next.clone()).unwrap();
        save_to(&c, 3, json!({"notes":[]})).unwrap();
        drop(c);
        let c = open(&path).unwrap();
        let all = list(&c);
        assert_eq!(all.len(), 2);
        assert_eq!(all[0]["kind"], "trash");
        assert_eq!(all[1]["kind"], "version");
        assert!(all[0].get("text").is_none());
        let read = |i: usize| request(&c, json!({"action":"get","id":all[i]["id"]})).unwrap();
        assert_eq!(read(1), note("甲"));
        assert_eq!(read(0), note("乙"));
        save_to(&c, 4, next).unwrap();
        assert_eq!(list(&c).len(), 1);
        save_to(&c, 5, first).unwrap();
        assert_eq!(list(&c)[0]["kind"], "version");
        assert_eq!(
            request(&c, json!({"action":"get","id":list(&c)[0]["id"]})).unwrap(),
            note("乙")
        );
    }
    #[test]
    fn drafts_survive_reopen_and_late_cleanup() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.db");
        let c = open(&path).unwrap();
        let draft =
            |s: &str| request(&c, json!({"action":"draft","slot":"slot","entry":note(s)})).unwrap();
        let a = draft("一");
        let b = draft("二");
        request(&c, json!({"action":"clear","slot":"slot","id":a})).unwrap();
        request(&c, json!({"action":"clear","slot":"other","id":b})).unwrap();
        drop(c);
        let c = open(&path).unwrap();
        assert_eq!(request(&c, json!({"action":"count"})).unwrap(), 1);
        assert_eq!(
            request(&c, json!({"action":"get","id":b})).unwrap(),
            note("二")
        );
        request(&c, json!({"action":"clear","slot":"slot","id":b})).unwrap();
        assert!(list(&c).is_empty());
        assert!(request(
            &c,
            json!({"action":"draft","slot":"slot","entry":{"id":"n","kind":"手记","text":"x"}})
        )
        .is_err());
    }
    #[test]
    fn only_versions_roll_off_and_purge_is_scoped() {
        let c = Connection::open_in_memory().unwrap();
        init(&c).unwrap();
        let draft = put(&c, &note("未完成"), "draft", Some("slot")).unwrap();
        for n in 0..35 {
            put(&c, &note(&n.to_string()), "version", None).unwrap();
        }
        let trash = put(&c, &note("已删"), "trash", None).unwrap();
        prune(&c, 1024 * 1024).unwrap();
        assert_eq!(list(&c).len(), 32);
        prune(&c, 1).unwrap();
        assert_eq!(list(&c).len(), 3);
        assert!(request(&c, json!({"action":"forget","kind":"trash","id":draft})).is_err());
        assert_eq!(list(&c).len(), 3);
        request(&c, json!({"action":"forget","kind":"trash","id":trash})).unwrap();
        assert_eq!(list(&c).len(), 1);
        assert_eq!(list(&c)[0]["id"], draft);
    }
    #[test]
    fn archive_error_does_not_commit_a_deletion() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE journal(id INTEGER PRIMARY KEY,revision INTEGER,body TEXT);INSERT INTO journal VALUES(1,0,'null');").unwrap();
        let body = json!({"notes":[note("原稿")]});
        save_to(&c, 0, body.clone()).unwrap();
        c.execute_batch("CREATE TRIGGER fail BEFORE INSERT ON note_recovery BEGIN SELECT RAISE(ABORT,'fail');END;").unwrap();
        assert!(save_to(&c, 1, json!({"notes":[]})).is_err());
        let raw: String = c
            .query_row("SELECT body FROM journal WHERE revision=1", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(serde_json::from_str::<Value>(&raw).unwrap(), body);
    }
}
