// Large banks live in the same SQLite transaction and move with the library.
// The journal only stores their order. Backup/export still use hydrated banks.
use crate::{err, R};
use rusqlite::{params, Connection};
use serde_json::{json, Value};

const INVALID: &str = "题库存档与当前学习库不一致，已停止操作。请重开知时或检查备份。";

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
    if banks.is_empty() || banks.iter().map(|b| b.to_string().len()).sum::<usize>() < 1024 * 1024 {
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
pub async fn load_bank(revision: i64, id: String) -> R<tauri::ipc::Response> {
    let _guard = crate::STORAGE_GATE.lock().map_err(err)?;
    let _file = crate::storage::lock()?;
    // Send the already serialized document without escaping it as a second JSON string.
    read(&crate::storage::db()?, revision, &id)
        .map(|body| tauri::ipc::Response::new(body.into_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;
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
