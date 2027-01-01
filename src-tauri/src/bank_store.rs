// Large banks live in the same SQLite transaction and move with the library.
// The journal only stores their order. Backup/export still use hydrated banks.
use crate::{err, R};
use rusqlite::{params, Connection};
use serde_json::{json, Value};

const INVALID: &str = "题库存档与当前学习库不一致，已停止操作。请重开知时或检查备份。";

// The original JSON is authoritative. Index rows are disposable and never
// replace the full document in the journal, export or migration.
fn schema(db: &Connection) -> R<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS bank_store(id TEXT PRIMARY KEY,body TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS bank_index_v1(id TEXT PRIMARY KEY,summary TEXT NOT NULL,search TEXT NOT NULL);
         CREATE TRIGGER IF NOT EXISTS bank_changed_v1 AFTER UPDATE ON bank_store BEGIN
           DELETE FROM bank_index_v1 WHERE id IN (old.id,new.id); END;
         CREATE TRIGGER IF NOT EXISTS bank_added_v1 AFTER INSERT ON bank_store BEGIN
           DELETE FROM bank_index_v1 WHERE id=new.id; END;
         CREATE TRIGGER IF NOT EXISTS bank_removed_v1 AFTER DELETE ON bank_store BEGIN
           DELETE FROM bank_index_v1 WHERE id=old.id; END;"
    ).map_err(err)
}

// Older small libraries and portable restores kept full documents inside the
// journal. Move them in one transaction, keeping every original JSON field.
// Failure leaves the original snapshot and its revision intact.
pub fn split_inline(db: &Connection, rev: i64, body: &mut Value) -> R<i64> {
    if !body["questionBanks"]
        .as_array()
        .is_some_and(|b| !b.is_empty())
    {
        return Ok(rev);
    }
    let tx = db.unchecked_transaction().map_err(err)?;
    store(&tx, rev, body)?;
    if tx
        .execute(
            "UPDATE journal SET revision=revision+1,body=?1 WHERE id=1 AND revision=?2",
            params![body.to_string(), rev],
        )
        .map_err(err)?
        != 1
    {
        return Err(INVALID.into());
    }
    tx.commit().map_err(err)?;
    Ok(rev + 1)
}

pub fn directory(db: &Connection) -> R<Value> {
    let mut directory = json!({});
    if !db.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='bank_index_v1' AND type='table')",[],|row|row.get::<_,bool>(0)).map_err(err)? {
        return Ok(directory);
    }
    let mut stmt = db
        .prepare("SELECT i.id,i.summary FROM bank_index_v1 i JOIN bank_store b ON b.id=i.id")
        .map_err(err)?;
    let mut rows = stmt.query([]).map_err(err)?;
    while let Some(row) = rows.next().map_err(err)? {
        let id: String = row.get(0).map_err(err)?;
        let raw: String = row.get(1).map_err(err)?;
        if let Ok(value) = serde_json::from_str::<Value>(&raw) {
            if value["id"] == id {
                directory[id] = value;
            }
        }
    }
    Ok(directory)
}

fn cache(db: &Connection, id: &str, summary: &Value, search: &Value) -> R<()> {
    if summary["id"] != id
        || !summary["questions"].is_array()
        || !search.is_array()
        || search.as_array().map(Vec::len) != summary["questions"].as_array().map(Vec::len)
    {
        return Err(INVALID.into());
    }
    db.execute(
        "INSERT OR REPLACE INTO bank_index_v1(id,summary,search) VALUES(?,?,?)",
        params![id, summary.to_string(), search.to_string()],
    )
    .map_err(err)?;
    Ok(())
}

// The caller has already checked the journal revision in this transaction.
// A reference must name an existing member, never an arbitrary database row.
fn merge(db: &Connection, body: &mut Value, prior: Option<String>) -> R<()> {
    use std::collections::HashSet;
    let old: Vec<String> = serde_json::from_str(prior.as_deref().unwrap_or("[]")).map_err(err)?;
    let entries = body["questionBanks"]["items"].as_array().ok_or(INVALID)?;
    let mut keep = HashSet::new();
    let mut ids = Vec::new();
    schema(db)?;
    for item in entries {
        let reuse = item.get("reuseId");
        let id = reuse
            .unwrap_or(&item["bank"]["id"])
            .as_str()
            .filter(|x| !x.is_empty())
            .ok_or(INVALID)?;
        if !keep.insert(id.to_string()) {
            return Err(INVALID.into());
        }
        if reuse.is_some() {
            if !old.iter().any(|x| x == id)
                || !db
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM bank_store WHERE id=?)",
                        [id],
                        |r| r.get::<_, bool>(0),
                    )
                    .map_err(err)?
            {
                return Err(INVALID.into());
            }
        } else {
            let bank = &item["bank"];
            if !bank["questions"].is_array()
                || bank["questions"].as_array().map(Vec::len)
                    != item["index"]["questions"].as_array().map(Vec::len)
            {
                return Err(INVALID.into());
            }
            db.execute(
                "INSERT OR REPLACE INTO bank_store(id,body) VALUES(?,?)",
                params![id, bank.to_string()],
            )
            .map_err(err)?;
            cache(db, id, &item["index"], &item["search"])?;
        }
        ids.push(id.to_string());
    }
    for id in old {
        if !keep.contains(&id) {
            db.execute("DELETE FROM bank_store WHERE id=?", [id])
                .map_err(err)?;
        }
    }
    if ids.is_empty() {
        body["questionBanks"] = json!([]);
    } else {
        body.as_object_mut().unwrap().remove("questionBanks");
        body["storedBankIds"] = json!(ids);
    }
    Ok(())
}

fn member(db: &Connection, revision: i64, id: &str) -> R<()> {
    db.query_row("SELECT 1 FROM journal j JOIN json_each(j.body,'$.storedBankIds') x JOIN bank_store b ON b.id=x.value
     WHERE j.id=1 AND j.revision=? AND b.id=?",params![revision,id],|_|Ok(())).map_err(|_|INVALID.into())
}

#[tauri::command]
pub async fn cache_bank(
    window: tauri::WebviewWindow,
    revision: i64,
    id: String,
    summary: Value,
    search: Value,
) -> R<()> {
    if window.label() != "main" {
        return Err(INVALID.into());
    }
    let _guard = crate::STORAGE_GATE.lock().map_err(err)?;
    let _file = crate::storage::lock()?;
    let db = crate::storage::db()?;
    let tx = db.unchecked_transaction().map_err(err)?;
    member(&tx, revision, &id)?;
    schema(&tx)?;
    cache(&tx, &id, &summary, &search)?;
    tx.commit().map_err(err)
}

#[tauri::command]
pub async fn bank_search_text(revision: i64, id: String) -> R<tauri::ipc::Response> {
    let _guard = crate::STORAGE_GATE.lock().map_err(err)?;
    let _file = crate::storage::lock()?;
    let db = crate::storage::db()?;
    member(&db, revision, &id)?;
    let raw: String = db
        .query_row("SELECT search FROM bank_index_v1 WHERE id=?", [id], |r| {
            r.get(0)
        })
        .map_err(err)?;
    Ok(tauri::ipc::Response::new(raw.into_bytes()))
}

pub fn store(db: &Connection, revision: i64, body: &mut Value) -> R<()> {
    if body.get("storedBankIds").is_some() {
        return Err(INVALID.into());
    }
    let prior: Option<String> = db
        .query_row(
            "SELECT json_extract(body,'$.storedBankIds') FROM journal WHERE id=1 AND revision=?",
            [revision],
            |row| row.get(0),
        )
        .map_err(|_| "另一个窗口已保存更改。请先导出当前记录，再重新打开。".to_owned())?;
    if body["questionBanks"].is_object() {
        if body["questionBanks"]["reuseRevision"] == revision
            && body["questionBanks"]["items"].is_array()
        {
            return merge(db, body, prior);
        }
        if body["questionBanks"] != json!({"reuseRevision":revision}) {
            return Err(INVALID.into());
        }
        body.as_object_mut().unwrap().remove("questionBanks");
        if let Some(ids) = prior {
            body["storedBankIds"] = serde_json::from_str(&ids).map_err(err)?;
        } else {
            let s: String = db
                .query_row(
                    "SELECT json_extract(body,'$.questionBanks') FROM journal WHERE id=1",
                    [],
                    |row| row.get(0),
                )
                .map_err(|_| INVALID.to_owned())?;
            let banks: Value = serde_json::from_str(&s).map_err(err)?;
            if !banks.is_array() {
                return Err(INVALID.into());
            }
            body["questionBanks"] = banks;
        }
        return Ok(());
    }
    if prior.is_some() {
        if !body["questionBanks"].is_array() {
            return Err(INVALID.into());
        }
        db.execute("DELETE FROM bank_store", []).map_err(err)?;
    }
    let Some(banks) = body.get("questionBanks").and_then(Value::as_array) else {
        return Ok(());
    };
    if banks.is_empty() {
        return Ok(());
    }
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS bank_store (id TEXT PRIMARY KEY, body TEXT NOT NULL)",
    )
    .map_err(err)?;
    let mut ids = Vec::new();
    for bank in banks {
        let id = bank["id"]
            .as_str()
            .filter(|v| !v.is_empty())
            .ok_or(INVALID)?;
        db.execute(
            "INSERT INTO bank_store(id,body) VALUES(?1,?2)",
            params![id, bank.to_string()],
        )
        .map_err(err)?;
        ids.push(id.to_owned());
    }
    body.as_object_mut().unwrap().remove("questionBanks");
    body["storedBankIds"] = json!(ids);
    Ok(())
}

fn read(db: &Connection, revision: i64, id: &str) -> R<String> {
    db.query_row(
        "SELECT b.body FROM bank_store b, journal j
      WHERE j.id=1 AND j.revision=?1 AND b.id=?2
        AND EXISTS(SELECT 1 FROM json_each(j.body,'$.storedBankIds') WHERE value=b.id)",
        params![revision, id],
        |row| row.get(0),
    )
    .map_err(|_| INVALID.to_owned())
}

#[tauri::command]
pub async fn load_bank(
    revision: i64,
    id: String,
    indexed: Option<bool>,
) -> R<tauri::ipc::Response> {
    let _guard = crate::STORAGE_GATE.lock().map_err(err)?;
    let _file = crate::storage::lock()?;
    // Send the already serialized document without escaping it as a second JSON string.
    let db = crate::storage::db()?;
    if indexed == Some(true)
        && !db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM bank_index_v1 WHERE id=?)",
                [&id],
                |row| row.get::<_, bool>(0),
            )
            .map_err(err)?
    {
        return Err(INVALID.into());
    }
    read(&db, revision, &id).map(|body| tauri::ipc::Response::new(body.into_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restored_inline_banks_split_only_once_and_keep_previous_editions() {
        let db = crate::open(std::path::Path::new(":memory:")).unwrap();
        let original = json!({"id":"legacy","questions":[{"id":"a"}],"previous":{"id":"legacy","questions":[{"id":"prior"}]}});
        let mut body = json!({"questionBanks":[original],"notes":[{"id":"untouched"}]});
        db.execute("UPDATE journal SET body=?", [body.to_string()])
            .unwrap();
        assert_eq!(split_inline(&db, 0, &mut body).unwrap(), 1);
        assert_eq!(split_inline(&db, 1, &mut body).unwrap(), 1);
        assert_eq!(body["notes"][0]["id"], "untouched");
        assert_eq!(
            serde_json::from_str::<Value>(&read(&db, 1, "legacy").unwrap()).unwrap(),
            original
        );
    }
    #[test]
    fn cached_directory_survives_ordinary_saves_and_only_changed_rows_expire() {
        let db = crate::open(std::path::Path::new(":memory:")).unwrap();
        let entry = |id: &str| json!({"bank":{"id":id,"questions":[{"id":"test"}]},"index":{"id":id,"questions":[{"id":"test"}]},"search":["test"]});
        let save = |rev, items: Value| {
            crate::save_to(
                &db,
                rev,
                json!({"questionBanks":{"reuseRevision":rev,"items":items}}),
            )
        };
        save(0, json!([entry("a"), entry("b")])).unwrap();
        let revision = crate::save_to(
            &db,
            1,
            json!({"questionBanks":{"reuseRevision":1},"logs":[]}),
        )
        .unwrap();
        assert_eq!(revision, 2);
        assert_eq!(directory(&db).unwrap()["a"]["id"], "a");
        let b = read(&db, 2, "b").unwrap();
        save(2, json!([{"reuseId":"b"},entry("a")])).unwrap();
        assert_eq!(read(&db, 3, "b").unwrap(), b);
        assert!(save(3, json!([{"reuseId":"b"},{"reuseId":"unknown"}])).is_err());
        assert!(save(3, json!([{"reuseId":"a"},{"reuseId":"a"}])).is_err());
        assert!(save(2, json!([])).is_err());
        db.execute("UPDATE bank_store SET body='{}' WHERE id='a'", [])
            .unwrap();
        let catalog = directory(&db).unwrap();
        assert!(catalog["a"].is_null());
        assert_eq!(catalog["b"]["id"], "b");
        save(3, json!([{"reuseId":"b"}])).unwrap();
        assert!(read(&db, 4, "a").is_err());
        assert_eq!(read(&db, 4, "b").unwrap(), b);
    }

    #[test]
    fn split_reuse_conflict_and_remove() {
        let db = crate::open(std::path::Path::new(":memory:")).unwrap();
        let big = json!({"id":"mock","questions":[{"question":"x".repeat(1024*1024)}]});
        crate::save_to(&db, 0, json!({"questionBanks":[big]})).unwrap();
        let stored = read(&db, 1, "mock").unwrap();
        assert_eq!(serde_json::from_str::<Value>(&stored).unwrap(), big);
        assert!(crate::save_to(&db, 1, json!({"questionBanks":[big,big]})).is_err());
        assert!(crate::save_to(&db, 1, json!({"questionBanks":{"reuseRevision":0}})).is_err());
        assert!(crate::save_to(&db, 1, json!({})).is_err());
        crate::save_to(
            &db,
            1,
            json!({"questionBanks":{"reuseRevision":1},"task":"draft"}),
        )
        .unwrap();
        assert_eq!(read(&db, 2, "mock").unwrap(), stored);
        assert!(read(&db, 1, "mock").is_err());
        crate::save_to(&db, 2, json!({"questionBanks":[]})).unwrap();
        assert!(read(&db, 3, "mock").is_err());
        assert_eq!(
            db.query_row("SELECT count(*) FROM bank_store", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
}
