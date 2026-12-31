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
pub(crate) fn pick_local(pdf: bool) -> R<Option<String>> {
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
                        | if pdf { windows::Win32::UI::Shell::FOS_FILEMUSTEXIST | windows::Win32::UI::Shell::FOS_DONTADDTORECENT } else { FOS_PICKFOLDERS }
                        | FOS_FORCEFILESYSTEM
                        | FOS_PATHMUSTEXIST
                        | FOS_NOCHANGEDIR,
                )
                .map_err(err)?;
            if pdf {
                use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
                picker.SetFileTypes(&[COMDLG_FILTERSPEC{pszName:w!("学习资料"),pszSpec:w!("*.pdf;*.pptx;*.docx;*.md;*.markdown;*.epub")}]).map_err(err)?;
                picker.SetTitle(w!("选择要复制到书架的资料")).map_err(err)?;
            } else {
                picker.SetTitle(w!("选择知时数据文件夹")).map_err(err)?;
            }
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
    return tauri::async_runtime::spawn_blocking(||pick_local(false))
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

const COPY_DIR: &str = "知时恢复副本";
const MAX_BACKUP: usize = 128 * 1024 * 1024;

// The webview projects every nested field. Independently restrict routing/configuration
// at the IPC boundary, including per-thread settings, before creating anything.
fn validate_backup(body: &str) -> R<()> {
    use serde_json::Value;
    fn no_settings(value: &Value, dictionary: bool) -> bool {
        match value {
            Value::Array(items) => items.iter().all(|v| no_settings(v, false)),
            Value::Object(map) => map.iter().all(|(k, v)| {
                // Section names and asset IDs are arbitrary user content.
                if dictionary { return no_settings(v, false); }
                !matches!(k.as_str(),
                    "provider" | "model" | "apiModel" | "endpoint" | "apiKey" | "token" |
                    "chatCodex" | "petService" | "petCodex" | "aiRoutes" | "liveChoices" |
                    "librarySync" | "github" | "traits" | "memory" | "serviceLabel"
                ) && no_settings(v, matches!(k.as_str(), "sectionMaps" | "assets" | "moved" | "otherMoved"))
            }),
            _ => true,
        }
    }
    let invalid = || "学习备份格式无效或包含配置。".to_owned();
    if body.len() > MAX_BACKUP {
        return Err("备份超过 128 MiB。".into());
    }
    let data: Value = serde_json::from_str(body).map_err(|_| invalid())?;
    let root = data.as_object().ok_or_else(invalid)?;
    for (k, v) in root {
        let allowed = match k.as_str() {
            "book" | "task" => v.is_string(),
            "active" => v.is_null(),
            "sectionMaps" | "noteShelf" | "chat" | "bankDraft" => v.is_object(),
            "items" | "logs" | "notes" | "schedule" | "weekTemplates" | "filingRules"
            | "reviewCards" | "reviewScans" | "growth" | "bookPractice" | "questionBanks"
            | "bankPapers" | "bankReports" | "parkedBanks" | "activityTime" => v.is_array(),
            _ => false,
        };
        if !allowed { return Err(invalid()); }
    }
    let chat = data["chat"].as_object().ok_or_else(invalid)?;
    if !no_settings(&data, false)
        || !["items","logs","notes","book","task","active"].iter().all(|k| root.contains_key(*k))
        || !data["items"].as_array().is_some_and(|a| a.iter().any(|v| v["id"] == "base" && v["parent"] == ""))
        || !chat.keys().all(|k| matches!(k.as_str(), "threads" | "folders" | "selected"))
        || !data["chat"]["folders"].is_array() || !data["chat"]["selected"].is_string()
    {
        return Err(invalid());
    }
    for thread in data["chat"]["threads"].as_array().ok_or_else(invalid)? {
        if !thread.as_object().ok_or_else(invalid)?.keys().all(|k| matches!(
            k.as_str(), "id" | "title" | "updated" | "messages" | "folder" | "pinned" | "archived" | "bookmarks"
        )) || !thread["messages"].is_array() { return Err(invalid()); }
    }
    Ok(())
}

#[tauri::command]
pub async fn learning_copy_info(bytes: u64) -> R<serde_json::Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let exe = std::env::current_exe().map_err(err)?;
        let info = crate::copy_target::estimate(&exe, bytes, true)?;
        Ok(serde_json::json!({"count":info.count, "files":info.files, "required":info.required}))
    }).await.map_err(err)?
}

enum CopyPhase { Running, Cancelled, Publishing }
static ACTIVE_COPY: std::sync::Mutex<Option<(String, CopyPhase)>> = std::sync::Mutex::new(None);
struct ShelfJob(tauri::ipc::Channel<serde_json::Value>);
impl ShelfJob {
    fn begin(id: String, progress: tauri::ipc::Channel<serde_json::Value>) -> R<Self> {
        let mut active = ACTIVE_COPY.lock().map_err(err)?;
        if active.is_some() { return Err("另一个迁移任务正在运行，请等它完成后再试。".into()); }
        *active = Some((id, CopyPhase::Running));
        Ok(Self(progress))
    }
    fn checkpoint(&self, publish: bool) -> R<()> {
        let mut active = ACTIVE_COPY.lock().map_err(err)?;
        let (_, phase) = active.as_mut().ok_or("迁移已经结束。")?;
        if matches!(phase, CopyPhase::Cancelled) { return Err("已取消备份。".into()); }
        if publish { *phase = CopyPhase::Publishing; }
        Ok(())
    }
}
impl Drop for ShelfJob {
    fn drop(&mut self) {
        if let Ok(mut active) = ACTIVE_COPY.lock() { *active = None; }
    }
}

#[tauri::command]
pub fn cancel_learning_copy(job: String) -> R<bool> {
    let mut active = ACTIVE_COPY.lock().map_err(err)?;
    if let Some((id, phase)) = active.as_mut() {
        if *id == job && matches!(phase, CopyPhase::Running) {
            *phase = CopyPhase::Cancelled;
            return Ok(true);
        }
    }
    Ok(false)
}

fn independent_copy(parent: &Path, body: &str, exe: &Path) -> R<String> {
    write_copy(parent, body, exe, None)
}

fn write_copy(parent:&Path,body:&str,exe:&Path,job:Option<&ShelfJob>)->R<String>{
    validate_backup(body)?;
    if !parent.is_absolute() || !parent.is_dir() {
        return Err("请选择已有的本地文件夹。".into());
    }
    let name = if job.is_some() {"知时学习迁移副本"}else{COPY_DIR};
    let info = crate::copy_target::estimate(exe, body.len() as u64, job.is_some())?;
    let root = crate::copy_target::create(parent, name, info.required, |root| {
        write_contents(root, body, exe, job)?;
        if let Some(job) = job { job.checkpoint(true)?; }
        Ok(())
    })?;
    Ok(root.join("知时.exe").display().to_string())
}

fn write_contents(root:&Path,body:&str,exe:&Path,job:Option<&ShelfJob>)->R<()>{
    if let Some(job) = job {
        job.checkpoint(false)?;
        let _ = job.0.send(serde_json::json!({"phase":"journal"}));
    }
    let dir = root.join("知时数据");
    fs::create_dir(&dir).map_err(err)?;
    check_unused(&dir, DB)?;
    let tmp = NamedTempFile::new_in(&dir).map_err(err)?.into_temp_path();
    let db = existing(&tmp)?;
    db.execute_batch("CREATE TABLE journal(id INTEGER PRIMARY KEY,revision INTEGER NOT NULL,body TEXT NOT NULL); PRAGMA user_version=2;").map_err(err)?;
    db.execute("INSERT INTO journal VALUES(1,1,?1)", [body]).map_err(err)?;
    db.close().map_err(|(_, e)| err(e))?;
    {
        let reopened = Connection::open_with_flags(&tmp, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(err)?;
        verify(&reopened, 1)?;
        let same: bool = reopened.query_row("SELECT body=?1 FROM journal WHERE id=1", [body], |r| r.get(0)).map_err(err)?;
        if !same { return Err("恢复副本内容校验失败。".into()); }
    }
    if let Some(job) = job {
        job.checkpoint(false)?;
        let mut last = None;
        super::textbooks::copy_shelf(&dir, |done, count, copied, bytes| {
            job.checkpoint(false)?;
            let now = std::time::Instant::now();
            if done == count || last.is_none_or(|t| now.duration_since(t).as_millis() >= 120) {
                let _ = job.0.send(serde_json::json!({"phase":"shelf","done":done,"count":count,"copied":copied,"bytes":bytes}));
                last = Some(now);
            }
            Ok(())
        })?;
        job.checkpoint(false)?;
        let _ = job.0.send(serde_json::json!({"phase":"program"}));
    }
    // Publish the program last. Never copy the original user data directory.
    let mut program = NamedTempFile::new_in(root).map_err(err)?;
    let mut source = File::open(exe).map_err(err)?;
    let size = source.metadata().map_err(err)?.len();
    if size == 0 || std::io::copy(&mut source, &mut program).map_err(err)? != size {
        return Err("复制知时程序失败。".into());
    }
    program.as_file().sync_all().map_err(err)?;
    check_unused(&dir, DB)?;
    tmp.persist_noclobber(dir.join(DB)).map_err(err)?;
    let path = root.join("知时.exe");
    program.persist_noclobber(&path).map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn copy_learning_library(body:String,job:String,progress:tauri::ipc::Channel<serde_json::Value>)->R<Option<String>>{
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || {
        let testing=cfg!(debug_assertions)
            && std::env::args_os().nth(1).as_deref()==Some(std::ffi::OsStr::new("--test-window"))
            && std::env::current_exe().map_err(err)?.file_name()==Some(std::ffi::OsStr::new("zhishi-ui-test.exe"));
        let parent=if testing && std::env::var_os("ZHISHI_TEST_NATIVE_SHELF").is_none(){
            data_dir().map_err(err)?
        }else{
            let Some(choice)=pick_local(false)? else{return Ok(None)};
            if testing && Path::new(&choice).canonicalize().map_err(err)? != data_dir().map_err(err)?.canonicalize().map_err(err)? {
                return Err("测试只能选择临时学习库。".into());
            }
            PathBuf::from(choice)
        };
        let exe=std::env::current_exe().map_err(err)?;
        let job = ShelfJob::begin(job, progress)?;
        write_copy(&parent,&body,&exe,Some(&job)).map(Some)
    }).await.map_err(err)?;
    #[cfg(not(windows))]
    Err("目前仅支持 Windows 桌面版".into())
}

#[tauri::command]
pub async fn restore_library_backup(directory: String, body: String) -> R<String> {
    tauri::async_runtime::spawn_blocking(move || {
        independent_copy(Path::new(&directory), &body, &std::env::current_exe().map_err(err)?)
    }).await.map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::save_to;
    use serde_json::json;

    #[test]
    fn independent_backup_never_replaces_an_existing_library() {
        let tmp = tempfile::tempdir().unwrap();
        let parent = tmp.path();
        let exe = parent.join("知时.exe");
        fs::write(&exe, "fake binary").unwrap();
        let original = parent.join("知时数据");
        fs::create_dir(&original).unwrap();
        for file in [DB, LOCATION, "private"] { fs::write(original.join(file), "untouched").unwrap(); }
        let mut data = json!({"items":[{"id":"base","parent":""}],"book":"base","task":"base",
            "active":null,"logs":[],"notes":[],"chat":{"threads":[],"folders":[],"selected":""}});
        data["endpoint"] = json!("forbidden");
        assert!(independent_copy(parent, &data.to_string(), &exe).is_err());
        data.as_object_mut().unwrap().remove("endpoint");
        data["chat"]["threads"] = json!([{"messages":[],"provider":"forbidden"}]);
        assert!(independent_copy(parent, &data.to_string(), &exe).is_err());
        data["chat"]["threads"] = json!([]);
        data["notes"] = json!([{"document":{"pages":[{"endpoint":"forbidden"}]}}]);
        assert!(independent_copy(parent, &data.to_string(), &exe).is_err());
        data["notes"] = json!([]);
        assert!(!parent.join(COPY_DIR).exists());
        let body = data.to_string();
        let copy = independent_copy(parent, &body, &exe).unwrap();
        assert_eq!(fs::read_to_string(copy).unwrap(), "fake binary");
        let dir = parent.join(COPY_DIR).join("知时数据");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        assert!(independent_copy(parent, &body, &exe).is_err());
        let db = existing(&dir.join(DB)).unwrap();
        verify(&db, 1).unwrap();
        assert_eq!(db.query_row("PRAGMA user_version", [], |r| r.get::<_,i64>(0)).unwrap(), 2);
        assert_eq!(db.query_row("SELECT body FROM journal WHERE id=1", [], |r| r.get::<_,String>(0)).unwrap(), body);
        for file in [DB, LOCATION, "private"] {
            assert_eq!(fs::read_to_string(original.join(file)).unwrap(), "untouched");
        }
    }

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
