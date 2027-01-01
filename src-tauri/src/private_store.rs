//! 主窗口专用。学习库只保存随机编号，个人特征和桌宠记忆分别加密并独立计版。
use super::{data_dir, err, local_protection, storage, R, STORAGE_GATE};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use zeroize::Zeroizing;

const DENIED: &str = "无法读取本机个人特征，已暂停记录。";
const FAILED: &str = "个人特征未保存。请检查存储权限。";
const CONFLICT: &str = "特征记录已变更，请重新打开知时。";
const LIMIT: u64 = 4 * 1024 * 1024;

// 只在用户首次开启后绑定。目录由本程序决定，不接受界面传入的文件名。
fn bound(db: &Connection) -> rusqlite::Result<bool> {
    db.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'private_binding')", [], |r| r.get(0))
}
fn slot(base: &Path, db: &Connection, create: bool) -> R<Option<PathBuf>> {
    if create {
        db.execute_batch("CREATE TABLE IF NOT EXISTS private_binding (id INTEGER PRIMARY KEY CHECK (id=1), token TEXT NOT NULL);
          INSERT OR IGNORE INTO private_binding(id,token) VALUES(1,lower(hex(randomblob(16))));").map_err(|_|FAILED)?;
    } else if !bound(db).map_err(|_| DENIED)? {
        return Ok(None);
    }
    let token: String = db
        .query_row("SELECT token FROM private_binding WHERE id=1", [], |r| {
            r.get(0)
        })
        .map_err(|_| DENIED)?;
    if token.len() != 32 || !token.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(DENIED.into());
    }
    Ok(Some(base.join("private").join(format!("{token}.dpapi"))))
}

fn empty() -> Value {
    json!({"revision":0,"body":null})
}

fn format_for(file: &Path) -> &'static str {
    if file
        .file_stem()
        .and_then(|s| s.to_str())
        .is_some_and(|s| s.ends_with(".pet"))
    {
        "zhishi-pet-v1"
    } else {
        "zhishi-traits-v1"
    }
}

fn read_slot(file: &Path) -> R<Value> {
    let meta = match fs::symlink_metadata(file) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(empty()),
        Err(_) => return Err(DENIED.into()),
        Ok(meta) => meta,
    };
    if !meta.is_file() || meta.len() > LIMIT + 16384 {
        return Err(DENIED.into());
    }
    let sealed = fs::read(file).map_err(|_| DENIED)?;
    let bytes = Zeroizing::new(local_protection::protect(&sealed, false).map_err(|_| DENIED)?);
    let raw: Value = serde_json::from_slice(&bytes).map_err(|_| DENIED)?;
    if raw["format"] != format_for(file)
        || raw["slot"].as_str() != file.file_stem().and_then(|v| v.to_str())
        || !raw["revision"]
            .as_i64()
            .is_some_and(|r| r > 0 && r < 9_007_199_254_740_991)
        || !raw
            .get("body")
            .is_some_and(|v| v.is_object() || v.is_null())
    {
        return Err(DENIED.into());
    }
    Ok(json!({"revision":raw["revision"],"body":raw["body"]}))
}
fn load_at(base: &Path, db: &Connection) -> R<Value> {
    match slot(base, db, false)? {
        None => Ok(empty()),
        Some(file) => read_slot(&file),
    }
}
fn save_at(base: &Path, db: &Connection, revision: i64, body: Value) -> R<i64> {
    write_slot(slot(base, db, true)?.ok_or(FAILED)?, revision, body)
}

fn write_slot(file: PathBuf, revision: i64, body: Value) -> R<i64> {
    if !body.is_object() && !body.is_null() || !(0..9_007_199_254_740_990).contains(&revision) {
        return Err(FAILED.into());
    }
    if read_slot(&file)?["revision"].as_i64() != Some(revision) {
        return Err(CONFLICT.into());
    }
    // 全部清除也写入空版本，避免另一个窗口把已撤回的数据写回来。
    let next = revision + 1;
    let token = file.file_stem().and_then(|s| s.to_str()).ok_or(FAILED)?;
    let data = Zeroizing::new(
        serde_json::to_vec(
            &json!({"format":format_for(&file),"slot":token,"revision":next,"body":body}),
        )
        .map_err(|_| FAILED)?,
    );
    if data.len() as u64 > LIMIT {
        return Err(FAILED.into());
    }
    let sealed = local_protection::protect(&data, true).map_err(|_| FAILED)?;
    let dir = file.parent().ok_or(FAILED)?;
    fs::create_dir_all(dir).map_err(|_| FAILED)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(|_| FAILED)?;
    tmp.write_all(&sealed).map_err(|_| FAILED)?;
    tmp.as_file().sync_all().map_err(|_| FAILED)?;
    tmp.persist(&file).map_err(|_| FAILED)?;
    Ok(next)
}

fn with_private<T>(
    window: tauri::WebviewWindow,
    action: impl FnOnce(&Path, &Connection) -> R<T>,
) -> R<T> {
    if window.label() != "main" {
        return Err(DENIED.into());
    }
    let _guard = STORAGE_GATE.lock().map_err(err)?;
    let _file = storage::lock().map_err(|_| DENIED)?;
    action(
        &data_dir().map_err(|_| DENIED)?,
        &storage::db().map_err(|_| DENIED)?,
    )
}
#[tauri::command]
pub fn trait_load(window: tauri::WebviewWindow) -> R<Value> {
    with_private(window, load_at)
}
#[tauri::command]
pub fn trait_save(window: tauri::WebviewWindow, revision: i64, body: Value) -> R<i64> {
    with_private(window, |base, db| save_at(base, db, revision, body))
}

fn pet_slot(base: &Path, db: &Connection, create: bool) -> R<Option<PathBuf>> {
    Ok(slot(base, db, create)?.map(|file| file.with_extension("pet.dpapi")))
}

#[tauri::command]
pub fn pet_memory_load(window: tauri::WebviewWindow) -> R<Value> {
    with_private(window, |base, db| match pet_slot(base, db, false)? {
        Some(file) => read_slot(&file),
        None => Ok(empty()),
    })
    .map_err(|_| "桌宠记忆读取失败，已暂停使用。".into())
}

#[tauri::command]
pub fn pet_memory_save(window: tauri::WebviewWindow, revision: i64, body: Value) -> R<i64> {
    with_private(window, |base, db| {
        write_slot(pet_slot(base, db, true)?.ok_or(FAILED)?, revision, body)
    })
    .map_err(|_| "桌宠记忆未保存，请重新打开知时核对。".into())
}

// Additional opt-in beyond task access. Only project explicit reports for
// the requested civil days. Never expose model suggestions, rules or raw turns.
pub(crate) fn attach_daily(base: &Path, db: &Connection, report: &mut Value) {
    let Ok(Some(path)) = pet_slot(base, db, false) else {
        return;
    };
    let Ok(slot) = read_slot(&path) else { return };
    let body = &slot["body"];
    if body["enabled"] != true || body["coach"]["externalCoach"] != true {
        return;
    }
    let Some(days) = report["days"].as_array_mut() else {
        return;
    };
    let Some(facts) = body["coach"]["facts"].as_array() else {
        return;
    };
    for fact in facts.iter().take(360) {
        let Some(kind) = fact["kind"].as_str() else {
            continue;
        };
        if !matches!(kind, "起床" | "入睡" | "目标" | "完成") {
            continue;
        }
        let Some(at) = fact["time"].as_i64() else {
            continue;
        };
        let Ok(date) = db.query_row("SELECT date(?1/1000,'unixepoch','localtime')", [at], |r| {
            r.get::<_, String>(0)
        }) else {
            continue;
        };
        if let Some(day) = days.iter_mut().find(|day| day["date"] == date) {
            let mut row = json!({"atUnixMs":at});
            if kind == "目标" {
                row["goal"] = json!(fact["text"]
                    .as_str()
                    .unwrap_or("")
                    .chars()
                    .take(96)
                    .collect::<String>());
            }
            if day["selfReported"][kind].is_null() {
                day["selfReported"][kind] = row;
            }
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    #[test]
    fn daily_projection_requires_opt_in_and_matches_report_days() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let db = crate::open(&root.join("sample.db")).unwrap();
        let file = pet_slot(root, &db, true).unwrap().unwrap();
        let mut report = json!({"days":[{"date":"2027-01-02"}]});
        let at: i64 = db
            .query_row("SELECT unixepoch('2027-01-02 07:00','utc')*1000", [], |r| {
                r.get(0)
            })
            .unwrap();
        let mut body = json!({"enabled":true,"coach":{"facts":[
            {"kind":"目标","text":"虚构目标","time":at},
            {"kind":"心情","text":"不可见","time":at},
            {"kind":"起床","time":at-86400000}
        ]}});
        write_slot(file.clone(), 0, body.clone()).unwrap();
        attach_daily(root, &db, &mut report);
        assert!(report["days"][0]["selfReported"].is_null());
        body["coach"]["externalCoach"] = json!(true);
        write_slot(file, 1, body).unwrap();
        attach_daily(root, &db, &mut report);
        assert_eq!(
            report["days"][0]["selfReported"],
            json!({"目标":{"goal":"虚构目标","atUnixMs":at}})
        );
    }
    #[test]
    fn pet_memory_is_separate_and_deletion_rejects_stale_writes() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let db = crate::open(&root.join("sample.db")).unwrap();
        assert!(pet_slot(root, &db, false).unwrap().is_none());
        let pet = pet_slot(root, &db, true).unwrap().unwrap();
        let data = json!({"memory":"synthetic-pet-memory"});
        assert_eq!(write_slot(pet.clone(), 0, data.clone()).unwrap(), 1);
        assert_eq!(load_at(root, &db).unwrap(), empty());
        assert_eq!(save_at(root, &db, 0, json!({"other":true})).unwrap(), 1);
        assert_eq!(read_slot(&pet).unwrap()["body"], data);
        let bytes = fs::read(&pet).unwrap();
        let marker = b"synthetic-pet-memory";
        assert!(!bytes.windows(marker.len()).any(|x| x == marker));
        assert_eq!(write_slot(pet.clone(), 1, Value::Null).unwrap(), 2);
        assert!(write_slot(pet.clone(), 1, data).is_err());
        assert_eq!(read_slot(&pet).unwrap()["body"], Value::Null);
        assert_eq!(load_at(root, &db).unwrap()["body"]["other"], true);
        fs::copy(slot(root, &db, false).unwrap().unwrap(), &pet).unwrap();
        assert!(read_slot(&pet).is_err());
    }
    #[test]
    fn isolated_and_revocable() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let db = crate::open(&root.join("sample.db")).unwrap();
        assert_eq!(load_at(root, &db).unwrap(), empty());
        assert!(!bound(&db).unwrap());
        let marker = "private-synthetic-marker";
        let body = json!({"observation":marker,"large":"x".repeat(70000)});
        assert_eq!(save_at(root, &db, 0, body.clone()).unwrap(), 1);
        assert_eq!(load_at(root, &db).unwrap()["body"], body);
        let file = slot(root, &db, false).unwrap().unwrap();
        let cipher = fs::read(&file).unwrap();
        assert!(!cipher.windows(marker.len()).any(|x| x == marker.as_bytes()));
        let other = Connection::open_in_memory().unwrap();
        assert_eq!(load_at(root, &other).unwrap(), empty());
        let exported: String = db
            .query_row("SELECT body FROM journal WHERE id=1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(exported, "null");
        // 即使复制整库也没有私有文件。
        let target = tempfile::tempdir().unwrap();
        db.backup(
            rusqlite::DatabaseName::Main,
            target.path().join("copy.db"),
            None,
        )
        .unwrap();
        let copy = Connection::open(target.path().join("copy.db")).unwrap();
        assert_eq!(load_at(target.path(), &copy).unwrap(), empty());
        assert_eq!(save_at(root, &db, 1, Value::Null).unwrap(), 2);
        assert!(save_at(root, &db, 1, body).is_err());
        assert_eq!(
            load_at(root, &db).unwrap(),
            json!({"revision":2,"body":null})
        );
    }
    #[test]
    fn rejects_wrong_slot_and_corrupt_data() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let db = Connection::open_in_memory().unwrap();
        let second = Connection::open_in_memory().unwrap();
        save_at(root, &db, 0, json!({"local":"sample"})).unwrap();
        let first = slot(root, &db, false).unwrap().unwrap();
        let file = slot(root, &second, true).unwrap().unwrap();
        fs::copy(&first, &file).unwrap();
        assert!(load_at(root, &second).is_err());
        fs::write(&file, b"invalid").unwrap();
        assert!(save_at(root, &second, 0, json!({})).is_err());
        assert_eq!(fs::read(file).unwrap(), b"invalid");
        db.execute("UPDATE private_binding SET token='..'", [])
            .unwrap();
        assert!(load_at(root, &db).is_err());
    }
}
