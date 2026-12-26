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

// 两个版本可独立运行。读取位置到读写完成期间都持有此文件锁。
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
    if let Some(path) = location(base)? {
        return existing(&path);
    }
    // 兼容首次运行及旧版默认目录。用相对标记保持便携性，之后缺库不再自动建空库。
    let path = base.join(DB);
    let connection = if path.try_exists().map_err(err)? {
        existing(&path)?
    } else {
        open(&path)?
    };
    set_location(base, ".")?;
    Ok(connection)
}

pub fn db() -> R<Connection> {
    connect(&data_dir().map_err(err)?)
}

fn current_path() -> R<PathBuf> {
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

fn migrate(base: &Path, directory: &str, revision: i64) -> R<String> {
    let dir = Path::new(directory);
    if !dir.is_absolute() || !dir.is_dir() {
        return Err("请选择已有的本地文件夹。".into());
    }
    let target = dir.join(DB);
    for suffix in ["", "-wal", "-shm", "-journal"] {
        if dir
            .join(format!("{DB}{suffix}"))
            .try_exists()
            .map_err(err)?
        {
            return Err("该文件夹已有知时数据库或日志。为保护原记录，请选择其他文件夹。".into());
        }
    }
    let source = connect(base)?;
    check_revision(&source, revision)?;

    // SQLite 备份包含 WAL 中已提交的内容。验证副本后先发布文件，最后原子切换配置。
    let tmp = NamedTempFile::new_in(dir).map_err(err)?.into_temp_path();
    source.backup(DatabaseName::Main, &tmp, None).map_err(err)?;
    {
        let copy = existing(&tmp)?;
        check_revision(&copy, revision)?;
        let integrity: String = copy
            .query_row("PRAGMA quick_check", [], |row| row.get(0))
            .map_err(err)?;
        if integrity != "ok" {
            return Err("数据库副本校验失败，仍使用原位置。".into());
        }
    }
    tmp.persist_noclobber(&target).map_err(err)?;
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
