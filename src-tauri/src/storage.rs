use super::{data_dir, err, open, R, STORAGE_GATE};
use rusqlite::{Connection, DatabaseName, OpenFlags};
use std::{
    fs::{self, File},
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;

const DB: &str = "zhishi.sqlite3";
const LOCATION: &str = "storage.path";
const BEFORE_UPGRADE: &str = "zhishi-before-0.2.0.sqlite3";

// 避免多个实例同时切换位置。读取位置到读写完成期间都持有此文件锁。
pub fn lock() -> R<File> {
    let base = data_dir().map_err(err)?;
    fs::create_dir_all(&base).map_err(err)?;
    let file = File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(base.join("storage.lock"))
        .map_err(err)?;
    file.lock().map_err(err)?;
    Ok(file)
}

fn location(base: &Path) -> R<Option<PathBuf>> {
    match fs::read_to_string(base.join(LOCATION)) {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(err(e)),
        Ok(dir) if dir == "." => Ok(Some(base.join(DB))),
        Ok(dir) if Path::new(&dir).is_absolute() => Ok(Some(Path::new(&dir).join(DB))),
        Ok(_) => Err("数据位置配置无效，请检查知时数据目录下的 storage.path。".into()),
    }
}

fn set_location(base: &Path, directory: &str) -> R<()> {
    let mut config = NamedTempFile::new_in(base).map_err(err)?;
    config.write_all(directory.as_bytes()).map_err(err)?;
    config.as_file().sync_all().map_err(err)?;
    config.persist(base.join(LOCATION)).map_err(err)?;
    Ok(())
}

fn existing(path: &Path) -> R<Connection> {
    Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE).map_err(|e| {
        format!(
            "无法打开数据库，请检查文件是否存在、磁盘是否已连接。\n{}\n{e}",
            path.display()
        )
    })
}

fn connect(base: &Path) -> R<Connection> {
    let configured = location(base)?;
    let path = configured.clone().unwrap_or_else(|| base.join(DB));
    let connection = if configured.is_some() || path.try_exists().map_err(err)? {
        existing(&path)?
    } else {
        // 即使首次运行也不可把残留日志关联到新建的空库。
        check_unused(base, DB)?;
        let mut created = open(&path)?;
        crate::coach::initialize_new_library(&mut created)?;
        created
    };
    protect_upgrade(&connection, &path).map_err(|e| {
        format!(
            "升级保护未完成，未写入新记录。请检查数据库目录和备份文件。\n{}\n{e}",
            path.display()
        )
    })?;
    if configured.is_none() {
        // 相对标记保持默认目录可搬移，之后缺库不再自动创建空库。
        set_location(base, ".")?;
    }
    Ok(connection)
}

// 版本标记随数据库一起迁移。只有备份已安全发布或库尚无记录时才写入。
fn protect_upgrade(source: &Connection, path: &Path) -> R<()> {
    let version: i64 = source
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(err)?;
    if version >= 2 {
        return Ok(());
    }
    let (revision, empty): (i64, bool) = source
        .query_row(
            "SELECT revision, body='null' FROM journal WHERE id=1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(err)?;
    if !empty {
        let target = path.with_file_name(BEFORE_UPGRADE);
        if target.try_exists().map_err(err)? {
            // 兼容上次刚完成原子发布就退出的情况。不同或损坏的同名文件绝不覆盖。
            validate_prior_copy(source, &target, revision).map_err(|_| {
                format!(
                    "已有同名备份无法确认一致。请先将 {} 移至其他文件夹，再重新打开知时。",
                    target.display()
                )
            })?;
        } else {
            let dir = path.parent().ok_or("无法确定数据库目录")?;
            check_unused(dir, BEFORE_UPGRADE)?;
            verified_copy(source, dir, &target, revision)?;
        }
    }
    let tx = source.unchecked_transaction().map_err(err)?;
    check_revision(&tx, revision)?;
    tx.pragma_update(None, "user_version", 2).map_err(err)?;
    tx.commit().map_err(err)
}

fn validate_prior_copy(source: &Connection, target: &Path, revision: i64) -> R<()> {
    let copy =
        Connection::open_with_flags(target, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(err)?;
    verify(&copy, revision)?;
    let body: String = source
        .query_row("SELECT body FROM journal WHERE id=1", [], |row| row.get(0))
        .map_err(err)?;
    copy.query_row(
        "SELECT 1 FROM journal WHERE id=1 AND body=?1",
        [body],
        |_| Ok(()),
    )
    .map_err(err)
}

pub fn db() -> R<Connection> {
    connect(&data_dir().map_err(err)?)
}

pub(crate) fn current_path() -> R<PathBuf> {
    let base = data_dir().map_err(err)?;
    Ok(location(&base)?.unwrap_or_else(|| base.join(DB)))
}

#[tauri::command]
pub fn storage_info() -> R<String> {
    Ok(current_path()?.display().to_string())
}

#[tauri::command]
pub fn open_storage() -> R<()> {
    let path = current_path()?;
    let dir = path
        .parent()
        .filter(|p| p.is_dir())
        .ok_or("找不到数据文件夹，请检查磁盘连接。")?;
    std::process::Command::new("explorer.exe")
        .arg(dir)
        .spawn()
        .map_err(err)?;
    Ok(())
}

#[cfg(windows)]
fn pick_folder() -> R<Option<String>> {
    use windows::{
        core::{w, HRESULT},
        Win32::{
            Foundation::ERROR_CANCELLED,
            System::Com::{
                CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize,
                CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
            },
            UI::Shell::{
                FileOpenDialog, IFileOpenDialog, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR,
                FOS_PATHMUSTEXIST, FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
            },
        },
    };

    // COM 的初始化、对话框的释放和反初始化必须在同一线程，错误与取消也要清理。
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(err)?;
        let result = (|| {
            let picker: IFileOpenDialog =
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).map_err(err)?;
            let options = picker.GetOptions().map_err(err)?;
            picker
                .SetOptions(
                    options
                        | FOS_PICKFOLDERS
                        | FOS_FORCEFILESYSTEM
                        | FOS_PATHMUSTEXIST
                        | FOS_NOCHANGEDIR,
                )
                .map_err(err)?;
            picker.SetTitle(w!("选择知时数据文件夹")).map_err(err)?;
            if let Err(e) = picker.Show(None) {
                if e.code() == HRESULT::from_win32(ERROR_CANCELLED.0) {
                    return Ok(None);
                }
                return Err(err(e));
            }
            let raw = picker
                .GetResult()
                .map_err(err)?
                .GetDisplayName(SIGDN_FILESYSPATH)
                .map_err(err)?;
            let path = raw.to_string();
            CoTaskMemFree(Some(raw.0.cast()));
            path.map(Some).map_err(err)
        })();
        CoUninitialize();
        result
    }
}

#[tauri::command]
pub async fn choose_storage() -> R<Option<String>> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(pick_folder)
        .await
        .map_err(err)?;
    #[cfg(not(windows))]
    Err("当前平台不支持选择文件夹。".into())
}

fn check_revision(c: &Connection, expected: i64) -> R<()> {
    let actual: i64 = c
        .query_row("SELECT revision FROM journal WHERE id=1", [], |row| {
            row.get(0)
        })
        .map_err(err)?;
    if actual != expected {
        return Err("另一个窗口已保存更改，请重新打开知时后再迁移。".into());
    }
    Ok(())
}

fn check_unused(dir: &Path, name: &str) -> R<()> {
    for suffix in ["", "-wal", "-shm", "-journal"] {
        let path = dir.join(format!("{name}{suffix}"));
        if path.try_exists().map_err(err)? {
            return Err(format!(
                "已存在数据库或日志 {}，为保护原记录，无法覆盖。",
                path.display()
            ));
        }
    }
    Ok(())
}

fn verify(copy: &Connection, revision: i64) -> R<()> {
    check_revision(copy, revision)?;
    let integrity: String = copy
        .query_row("PRAGMA quick_check", [], |row| row.get(0))
        .map_err(err)?;
    if integrity != "ok" {
        return Err("数据库副本校验失败。".into());
    }
    Ok(())
}

// SQLite 备份包含 WAL 中已提交的内容。校验成功后才原子发布，绝不覆盖同名文件。
fn verified_copy(source: &Connection, dir: &Path, target: &Path, revision: i64) -> R<()> {
    let tmp = NamedTempFile::new_in(dir).map_err(err)?.into_temp_path();
    source.backup(DatabaseName::Main, &tmp, None).map_err(err)?;
    verify(&existing(&tmp)?, revision)?;
    tmp.persist_noclobber(target).map_err(err)
}

fn migrate(base: &Path, directory: &str, revision: i64) -> R<String> {
    let dir = Path::new(directory);
    if !dir.is_absolute() || !dir.is_dir() {
        return Err("请选择已有的本地文件夹。".into());
    }
    let target = dir.join(DB);
    check_unused(dir, DB)?;
    let source = connect(base)?;
    check_revision(&source, revision)?;
    verified_copy(&source, dir, &target, revision)?;
    set_location(base, directory)
        .map_err(|e| format!("副本已保存，位置切换失败，仍使用原数据库。{e}"))?;
    Ok(target.display().to_string())
}

#[tauri::command]
pub fn change_storage(directory: String, revision: i64) -> R<String> {
    let _guard = STORAGE_GATE.lock().map_err(err)?;
    let _file = lock()?;
    migrate(&data_dir().map_err(err)?, &directory, revision)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::save_to;
    use serde_json::json;

    #[test]
    fn coach_access_is_initialized_only_for_a_new_library() {
        let base = tempfile::tempdir().unwrap();
        let read = || {
            connect(base.path())
                .unwrap()
                .query_row(
                    "SELECT enabled,details,reviews FROM coach_access WHERE id=1",
                    [],
                    |row| {
                        Ok((
                            row.get::<_, i32>(0)?,
                            row.get::<_, i32>(1)?,
                            row.get::<_, i32>(2)?,
                        ))
                    },
                )
                .unwrap()
        };
        assert_eq!(read(), (1, 1, 1));
        connect(base.path())
            .unwrap()
            .execute("UPDATE coach_access SET reviews=0 WHERE id=1", [])
            .unwrap();
        assert_eq!(read(), (1, 1, 0));
        connect(base.path())
            .unwrap()
            .execute("UPDATE coach_access SET enabled=0,details=0 WHERE id=1", [])
            .unwrap();
        assert_eq!(read(), (0, 0, 0));
        let moved = tempfile::tempdir().unwrap();
        migrate(base.path(), moved.path().to_str().unwrap(), 0).unwrap();
        assert_eq!(read(), (0, 0, 0));
    }

    #[test]
    fn an_existing_library_without_access_is_not_silently_shared() {
        let base = tempfile::tempdir().unwrap();
        let db = open(&base.path().join(DB)).unwrap();
        save_to(&db, 0, json!({"notes":[]})).unwrap();
        drop(db);
        let db = connect(base.path()).unwrap();
        let tables: i64 = db
            .query_row(
                "SELECT count(*) FROM sqlite_schema WHERE name='coach_access'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(tables, 0);
    }

    #[test]
    fn backs_up_custom_location_once_including_wal() {
        let base = tempfile::tempdir().unwrap();
        let dir = tempfile::tempdir().unwrap();
        set_location(base.path(), dir.path().to_str().unwrap()).unwrap();
        let source = open(&dir.path().join(DB)).unwrap();
        let body = json!({"学习": "旧版示例"});
        save_to(&source, 0, body.clone()).unwrap();
        // 源连接保持打开，已提交的数据仍在 WAL 中。
        let current = connect(base.path()).unwrap();
        let target = dir.path().join(BEFORE_UPGRADE);
        assert!(!base.path().join(BEFORE_UPGRADE).exists());
        validate_prior_copy(&current, &target, 1).unwrap();
        save_to(&current, 1, json!({"学习":"新版示例"})).unwrap();
        check_revision(&connect(base.path()).unwrap(), 2).unwrap();
        let saved: String = existing(&target)
            .unwrap()
            .query_row("SELECT body FROM journal WHERE id=1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(saved, body.to_string());
    }

    #[test]
    fn new_database_does_not_get_an_upgrade_backup_after_saving_or_moving() {
        let base = tempfile::tempdir().unwrap();
        let dest = tempfile::tempdir().unwrap();
        save_to(&connect(base.path()).unwrap(), 0, json!({"新用户":true})).unwrap();
        migrate(base.path(), dest.path().to_str().unwrap(), 1).unwrap();
        check_revision(&connect(base.path()).unwrap(), 1).unwrap();
        assert!(!base.path().join(BEFORE_UPGRADE).exists());
        assert!(!dest.path().join(BEFORE_UPGRADE).exists());
    }

    #[test]
    fn preserves_conflicting_files_and_recovers_after_interrupted_upgrade() {
        let base = tempfile::tempdir().unwrap();
        let source = open(&base.path().join(DB)).unwrap();
        save_to(&source, 0, json!({"旧版":true})).unwrap();
        let target = base.path().join(BEFORE_UPGRADE);
        fs::write(&target, b"other file").unwrap();
        assert!(connect(base.path()).is_err());
        assert_eq!(fs::read(&target).unwrap(), b"other file");
        check_revision(&source, 1).unwrap();
        let version: i64 = source
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, 0);
        fs::rename(&target, base.path().join("other.txt")).unwrap();
        verified_copy(&source, base.path(), &target, 1).unwrap();
        // 备份已经落盘，但还没来得及写入版本标记。
        check_revision(&connect(base.path()).unwrap(), 1).unwrap();
        validate_prior_copy(&source, &target, 1).unwrap();
    }

    #[test]
    fn moving_library_keeps_note_versions_trash_and_local_reviews() {
        let base = tempfile::tempdir().unwrap();
        let dest = tempfile::tempdir().unwrap();
        let source = connect(base.path()).unwrap();
        let initial = json!({"notes":[
            {"kind":"知识笔记","id":"a","text":"问答初稿"},
            {"kind":"知识笔记","id":"b","text":"草图"}
        ]});
        let current = json!({
            "notes":[{"kind":"知识笔记","id":"a","text":"问答修订稿"}],
            "reviewCards":[{"id":"card","due":"2027-01-02","step":2,"attempts":3}],
            "noteShelf":{"stars":["a"],"recent":["a"]}
        });
        save_to(&source, 0, initial).unwrap();
        save_to(&source, 1, current.clone()).unwrap();
        let target = dest.path().to_str().unwrap();
        assert!(migrate(base.path(), target, 1).is_err());
        migrate(base.path(), target, 2).unwrap();
        let copy = connect(base.path()).unwrap();
        for db in [&copy, &source] {
            check_revision(db, 2).unwrap();
            let saved: String = db
                .query_row("SELECT body FROM journal WHERE id=1", [], |r| r.get(0))
                .unwrap();
            assert_eq!(serde_json::from_str::<serde_json::Value>(&saved).unwrap(), current);
            for (kind, expected) in [("version", "问答初稿"), ("trash", "草图")] {
                let raw: String = db
                    .query_row(
                        "SELECT content FROM note_recovery WHERE kind=?",
                        [kind],
                        |r| r.get(0),
                    )
                    .unwrap();
                let note: serde_json::Value = serde_json::from_str(&raw).unwrap();
                assert_eq!(note["text"], expected);
            }
        }
        save_to(&copy, 2, json!({"notes":[]})).unwrap();
        check_revision(&source, 2).unwrap();
        check_revision(&connect(base.path()).unwrap(), 3).unwrap();
    }

    #[test]
    fn copies_wal_and_switches_without_overwriting_old_records() {
        let base = tempfile::tempdir().unwrap();
        let dest = tempfile::tempdir().unwrap();
        let source = open(&base.path().join(DB)).unwrap();
        let body = json!({"学习": "示例"});
        save_to(&source, 0, body.clone()).unwrap();
        let directory = dest.path().to_str().unwrap();
        assert!(migrate(base.path(), directory, 0).is_err());
        assert!(!dest.path().join(DB).exists());
        migrate(base.path(), directory, 1).unwrap();
        let copy = connect(base.path()).unwrap();
        let saved: String = copy
            .query_row("SELECT body FROM journal WHERE id=1", [], |row| row.get(0))
            .unwrap();
        assert_eq!(saved, body.to_string());
        save_to(&copy, 1, json!({"新记录":true})).unwrap();
        assert!(migrate(base.path(), base.path().to_str().unwrap(), 2).is_err());
        check_revision(&source, 1).unwrap();
        check_revision(&connect(base.path()).unwrap(), 2).unwrap();
        drop(copy);
        fs::remove_file(dest.path().join(DB)).unwrap();
        assert!(connect(base.path()).is_err());
        assert!(!dest.path().join(DB).exists());
    }

    #[test]
    fn protects_existing_logs_and_missing_default_db() {
        let base = tempfile::tempdir().unwrap();
        let dest = tempfile::tempdir().unwrap();
        drop(connect(base.path()).unwrap());
        let log = dest.path().join(format!("{DB}-wal"));
        fs::write(&log, b"test").unwrap();
        assert!(migrate(base.path(), dest.path().to_str().unwrap(), 0).is_err());
        assert_eq!(fs::read(log).unwrap(), b"test");
        fs::remove_file(base.path().join(DB)).unwrap();
        assert!(connect(base.path()).is_err());
    }
}
