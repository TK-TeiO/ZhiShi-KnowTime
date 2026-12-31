//! A local shelf. Only content identifiers cross the IPC boundary, never paths.
use super::{data_dir, err, R};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::ipc::{InvokeBody, Request, Response};
use tempfile::NamedTempFile;

fn root() -> R<PathBuf> {
    let path = data_dir().map_err(err)?.join("学习资料");
    fs::create_dir_all(&path).map_err(err)?;
    Ok(path)
}
fn db() -> R<Connection> {
    let c = Connection::open(root()?.join("shelf.sqlite3")).map_err(err)?;
    c.busy_timeout(std::time::Duration::from_secs(4))
        .map_err(err)?;
    c.execute_batch("PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS books(id TEXT PRIMARY KEY,title TEXT,size INTEGER,pages INTEGER,pos TEXT,visited INTEGER);
 CREATE TABLE IF NOT EXISTS book_formats(book TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,format TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS book_ink(book TEXT REFERENCES books(id) ON DELETE CASCADE,n INTEGER,strokes TEXT NOT NULL,PRIMARY KEY(book,n));
 CREATE TABLE IF NOT EXISTS book_chapters(book TEXT REFERENCES books(id) ON DELETE CASCADE,n INTEGER,title TEXT NOT NULL,PRIMARY KEY(book,n));
 CREATE TABLE IF NOT EXISTS pages(book TEXT REFERENCES books(id) ON DELETE CASCADE,n INTEGER,kind TEXT,runs TEXT,plain TEXT,PRIMARY KEY(book,n));").map_err(err)?;
    Ok(c)
}
fn content_id(hash: Sha256) -> String {
    hash.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

// Hash exactly the bytes written, without reading an entire textbook into memory.
fn verified_copy(source: impl Read, output: impl Write, size: u64, id: &str) -> R<bool> {
    checked_transfer(source, output, size, id, |_| Ok(()))
}

fn checked_transfer(mut source: impl Read, mut output: impl Write, size: u64, id: &str,
                    mut progress: impl FnMut(u64) -> R<()>) -> R<bool> {
    let mut hash = Sha256::new();
    let mut buffer = vec![0; 256 * 1024];
    let mut total = 0;
    loop {
        let n = source.read(&mut buffer).map_err(err)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > size {
            return Ok(false);
        }
        output.write_all(&buffer[..n]).map_err(err)?;
        hash.update(&buffer[..n]);
        progress(total)?;
    }
    Ok(total == size && content_id(hash).eq_ignore_ascii_case(id))
}

enum Imported {
    Created,
    Unchanged,
    Repaired(String),
}

// A repeated import preserves the existing book row, annotations and links.
// Never discard a damaged copy or hide an I/O failure as ordinary duplication.
fn install_copy(file: NamedTempFile, path: &Path, size: u64, id: &str) -> R<Imported> {
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            file.persist_noclobber(path).map_err(err)?;
            return Ok(Imported::Created);
        }
        Err(e) => return Err(err(e)),
        Ok(meta) if !meta.is_file() || meta.len() > 1024 * 1024 * 1024 => {
            return Err("已有书架路径异常，未替换。请先检查该文件。".into());
        }
        Ok(_) => {}
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(1 | 4); // FILE_SHARE_READ | FILE_SHARE_DELETE, exclude writers
    }
    let mut current = options.open(path).map_err(err)?;
    if verified_copy(&mut current, std::io::sink(), size, id)? {
        return Ok(Imported::Unchanged);
    }
    file.as_file().sync_all().map_err(err)?;
    let mut staged = file.reopen().map_err(err)?;
    staged.rewind().map_err(err)?;
    if !verified_copy(staged, std::io::sink(), size, id)? {
        return Err("新导入的原件校验失败，未替换书架副本。".into());
    }
    let mut previous = tempfile::Builder::new()
        .prefix(&format!("异常副本-{id}-"))
        .suffix(".bak")
        .tempfile_in(path.parent().ok_or("无效书架路径")?)
        .map_err(err)?;
    current.rewind().map_err(err)?;
    let length = current.metadata().map_err(err)?.len();
    if std::io::copy(&mut current, &mut previous).map_err(err)? != length {
        return Err("异常副本未能完整保留，已停止修复。".into());
    }
    previous.as_file().sync_all().map_err(err)?;
    let (_, saved) = previous.keep().map_err(err)?;
    let name = saved.file_name().ok_or("无效留存文件名")?.to_string_lossy();
    drop(current);
    file.persist(path)
        .map_err(|e| format!("替换书架副本失败。旧内容已另存为 {name}。{e}"))?;
    Ok(Imported::Repaired(name.into_owned()))
}

#[cfg(test)]
mod backup_tests {
    use super::*;

    #[test]
    fn migration_checks_every_chunk_and_propagates_write_failure() {
        let mut data = vec![1u8; 300_000];
        let size = data.len() as u64;
        let id = content_id(Sha256::new().chain_update(&data));
        let mut copied = Vec::new();
        assert!(verified_copy(data.as_slice(), &mut copied, size, &id).unwrap());
        assert_eq!(copied, data);
        assert!(verified_copy(data.as_slice(), &mut [0u8; 1][..], size, &id).is_err());
        data[299_999] = 2;
        assert!(!verified_copy(data.as_slice(), std::io::sink(), size, &id).unwrap());
        assert!(!verified_copy(data.as_slice(), std::io::sink(), size - 1, &id).unwrap());
    }

    #[test]
    fn damaged_import_is_retained_before_repair_and_invalid_input_is_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("example.md");
        let id = content_id(Sha256::new().chain_update(b"abc"));
        let install = |data: &[u8]| {
            let mut file = NamedTempFile::new_in(dir.path()).unwrap();
            file.write_all(data).unwrap();
            install_copy(file, &path, 3, &id)
        };
        fs::write(&path, b"xyz").unwrap();
        assert!(install(b"bad").is_err());
        assert_eq!(fs::read(&path).unwrap(), b"xyz");
        let Imported::Repaired(name) = install(b"abc").unwrap() else {
            panic!("expected a retained copy");
        };
        assert_eq!(fs::read(&path).unwrap(), b"abc");
        assert_eq!(fs::read(dir.path().join(name)).unwrap(), b"xyz");
        assert!(matches!(install(b"abc").unwrap(), Imported::Unchanged));
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
    }
}

// Estimate only the managed content. Leftover imports and repair backups are excluded.
pub(crate) fn shelf_size() -> R<(u64, u64, u64)> {
    db()?.query_row(
        "SELECT count(*), coalesce(sum(size),0), (SELECT page_count FROM pragma_page_count) *
         (SELECT page_size FROM pragma_page_size) FROM books",
        [], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?))
    ).map_err(err)
}

// Read the manifest from a compact snapshot, never recurse over the user's folder.
pub(crate) fn copy_shelf(dir: &Path, mut progress: impl FnMut(u64,u64,u64,u64) -> R<()>) -> R<()> {
    let target = dir.join("学习资料");
    fs::create_dir(&target).map_err(err)?;
    let path = target.join("shelf.sqlite3");
    db()?
        .backup(rusqlite::DatabaseName::Main, &path, None)
        .map_err(err)?;
    let snapshot = Connection::open(&path).map_err(err)?;
    snapshot.execute_batch("VACUUM").map_err(err)?;
    let (count, bytes): (u64,u64) = snapshot.query_row(
        "SELECT count(*), coalesce(sum(size),0) FROM books", [], |r| Ok((r.get(0)?,r.get(1)?))
    ).map_err(err)?;
    let mut copied = 0;
    progress(0,count,0,bytes)?;
    let mut query=snapshot.prepare("SELECT id,size,COALESCE(format,'PDF'),title FROM books LEFT JOIN book_formats ON books.id=book_formats.book").map_err(err)?;
    let rows = query
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, u64>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })
        .map_err(err)?;
    for (index,row) in rows.enumerate() {
        let (id, size, format, title) = row.map_err(err)?;
        if !matches!(format.as_str(), "PDF" | "PPTX" | "EPUB" | "MD" | "DOCX") {
            return Err("资料格式无效".into());
        }
        let source = pdf(&id)?.with_extension(format.to_ascii_lowercase());
        let meta = fs::symlink_metadata(&source)
            .map_err(|e| format!("无法读取《{title}》的书架副本，请检查文件或重新导入原件。{e}"))?;
        let damaged = || format!("《{title}》的书架副本校验失败，请重新导入同一原件后再备份。");
        if !meta.is_file() || meta.len() != size {
            return Err(damaged());
        }
        let mut output = NamedTempFile::new_in(&target).map_err(err)?;
        let input = fs::File::open(&source).map_err(err)?;
        if !checked_transfer(input, &mut output, size, &id, |written| {
            progress(index as u64,count,copied+written,bytes)
        })? {
            return Err(damaged());
        }
        output.as_file().sync_all().map_err(err)?;
        output
            .persist_noclobber(target.join(source.file_name().ok_or("资料文件名错误")?))
            .map_err(err)?;
        copied += size;
        progress(index as u64+1,count,copied,bytes)?;
    }
    Ok(())
}
fn pdf(id: &str) -> R<PathBuf> {
    if id.len() != 64 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("无效资料编号".into());
    }
    Ok(root()?.join(format!("{id}.pdf")))
}
fn raw<'a>(req: &'a Request<'_>) -> R<&'a [u8]> {
    match req.body() {
        InvokeBody::Raw(b) => Ok(b),
        _ => Err("需要二进制数据".into()),
    }
}
fn number(req: &Request, name: &str) -> R<u64> {
    req.headers()
        .get(name)
        .and_then(|v| v.to_str().ok()?.parse().ok())
        .ok_or_else(|| "分块参数错误".into())
}
struct Upload {
    format: &'static str,
    source: fs::File,
    file: NamedTempFile,
    hash: Sha256,
    offset: u64,
    token: u64,
}
static PENDING: Mutex<Option<Upload>> = Mutex::new(None);
#[tauri::command]
pub async fn book_pick(token: u64) -> R<Option<Value>> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || {
        // Only the existing disposable automation executable can substitute the picker.
        let fixture = cfg!(debug_assertions)
            && std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--test-window"))
            && std::env::current_exe().map_err(err)?.file_name()
                == Some(std::ffi::OsStr::new("zhishi-ui-test.exe"));
        let path = if fixture {
            let dir = data_dir().map_err(err)?;
            [
                "示例.epub",
                "示例.docx",
                "示例.md",
                "408 体验课件.pptx",
                "408 体验样书.pdf",
            ]
            .iter()
            .map(|name| dir.join(name))
            .find(|p| p.exists())
            .ok_or("缺少测试资料")?
        } else {
            let Some(choice) = super::storage::pick_local(true)? else {
                return Ok(None);
            };
            PathBuf::from(choice)
        };
        let mut source = fs::File::open(&path).map_err(err)?;
        let size = source.metadata().map_err(err)?.len();
        let mut magic = [0; 5];
        if size == 0 || size > 1024 * 1024 * 1024 {
            return Err("请选择不超过 1 GB 的非空文件".into());
        }
        source
            .read_exact(&mut magic[..size.min(5) as usize])
            .map_err(err)?;
        let extension = path
            .extension()
            .unwrap_or_default()
            .to_string_lossy()
            .to_ascii_lowercase();
        let format = match extension.as_str() {
            "pdf" if &magic == b"%PDF-" => "PDF",
            "pptx" if magic.starts_with(b"PK\x03\x04") => "PPTX",
            "docx" if magic.starts_with(b"PK\x03\x04") => "DOCX",
            "epub" if magic.starts_with(b"PK\x03\x04") => "EPUB",
            "md" | "markdown" if size <= 8 * 1024 * 1024 => "MD",
            "md" | "markdown" => return Err("Markdown 文件最大支持 8 MB".into()),
            _ => return Err("请选择未加密的 PDF、PPTX、DOCX、Markdown 或 EPUB。".into()),
        };
        source.rewind().map_err(err)?;
        let title = path.file_stem().unwrap_or_default().to_string_lossy();
        *PENDING.lock().map_err(err)? = Some(Upload {
            format,
            source,
            file: NamedTempFile::new_in(root()?).map_err(err)?,
            hash: Sha256::new(),
            offset: 0,
            token,
        });
        Ok(Some(json!({"title":title,"size":size,"format":format})))
    })
    .await
    .map_err(err)?;
    #[cfg(not(windows))]
    Err("目前仅支持 Windows 桌面版".into())
}
#[tauri::command]
pub async fn book_copy(token: u64, offset: u64) -> R<u64> {
    let mut pending = PENDING.lock().map_err(err)?;
    let u = pending
        .as_mut()
        .filter(|u| u.offset == offset && u.token == token)
        .ok_or("导入已中断，请重试")?;
    let mut bytes = vec![0; 4 * 1024 * 1024];
    let len = u.source.read(&mut bytes).map_err(err)?;
    if len == 0 || offset + len as u64 > 1024 * 1024 * 1024 {
        return Err("文件在复制时发生变化，请重试".into());
    }
    u.file.write_all(&bytes[..len]).map_err(err)?;
    u.hash.update(&bytes[..len]);
    u.offset += len as u64;
    Ok(u.offset)
}
fn open_copy(id: &str, format: &str) -> R<fs::File> {
    if let Some(raw) = id.strip_prefix("pending:") {
        let token = raw.parse::<u64>().map_err(err)?;
        let pending = PENDING.lock().map_err(err)?;
        pending
            .as_ref()
            .filter(|v| v.token == token && v.format == format)
            .ok_or("导入已中断")?
            .file
            .reopen()
            .map_err(err)
    } else {
        fs::File::open(pdf(id)?.with_extension(format.to_ascii_lowercase()))
            .map_err(|_| "书架副本不可用，请重新导入原文件".into())
    }
}
// Keep at most one package open. Re-reading the entire directory
// for every slide and relationship would make indexing quadratic.
#[cfg(windows)]
static DECK: Mutex<Option<(String, zip::ZipArchive<fs::File>)>> = Mutex::new(None);
fn release_deck(id: &str) -> R<()> {
    #[cfg(windows)]
    {
        let mut cache = DECK.lock().map_err(err)?;
        if cache.as_ref().is_some_and(|(key, _)| key == id) {
            *cache = None;
        }
    }
    Ok(())
}
// Read only the requested in-archive part. Never unpack paths to disk.
#[tauri::command]
pub async fn book_part(id: String, name: String, format: Option<String>) -> R<Response> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || {
        let format = format.as_deref().unwrap_or("PPTX");
        let allowed = match format {
            "PPTX" => name.starts_with("ppt/"),
            "DOCX" => name.starts_with("word/"),
            "EPUB" => true,
            _ => false,
        };
        if !allowed
            || name.len() > 512
            || name.contains(['\\', ':', '\0'])
            || name.split('/').any(|s| matches!(s, "" | "." | ".."))
        {
            return Err("无效的课件部件".into());
        }
        let lower = name.to_ascii_lowercase();
        let limit = if [".png", ".jpg", ".jpeg", ".gif", ".bmp", ".webp"]
            .iter()
            .any(|ext| lower.ends_with(ext))
        {
            20 * 1024 * 1024
        } else if [".xml", ".rels", ".opf", ".xhtml", ".html", ".htm", ".xht"]
            .iter()
            .any(|ext| lower.ends_with(ext))
        {
            8 * 1024 * 1024
        } else {
            return Err("不支持的文档部件".into());
        };
        let mut cache = DECK.lock().map_err(err)?;
        let slot = &mut *cache;
        if slot.as_ref().is_none_or(|(key, _)| key != &id) {
            let archive =
                zip::ZipArchive::new(open_copy(&id, format)?).map_err(|_| "无法读取文档压缩包")?;
            if archive.len() > 50000 {
                return Err("文档部件过多".into());
            }
            *slot = Some((id, archive));
        }
        let (_, archive) = slot.as_mut().ok_or("未打开文档")?;
        let Some(part) = archive.index_for_name(&name) else {
            return Ok(Response::new(Vec::<u8>::new()));
        };
        let entry = archive.by_index(part).map_err(|_| "文档部件损坏或已加密")?;
        if entry.size() > limit {
            return Err("文档部件过大".into());
        }
        let mut buf = Vec::new();
        entry.take(limit + 1).read_to_end(&mut buf).map_err(err)?;
        if buf.len() as u64 > limit {
            return Err("文档部件过大".into());
        }
        Ok(Response::new(buf))
    })
    .await
    .map_err(err)?;
    #[cfg(not(windows))]
    Err("目前仅支持 Windows 桌面版".into())
}
#[tauri::command]
pub async fn book_range(id: String, begin: u64, end: u64, markdown: Option<bool>) -> R<Response> {
    if end <= begin || end - begin > 8 * 1024 * 1024 {
        return Err("页数据范围无效".into());
    }
    let mut f = open_copy(
        &id,
        if markdown.unwrap_or(false) {
            "MD"
        } else {
            "PDF"
        },
    )?;
    f.seek(SeekFrom::Start(begin)).map_err(err)?;
    let mut buf = vec![0; (end - begin) as usize];
    f.read_exact(&mut buf).map_err(err)?;
    Ok(Response::new(buf))
}
fn normalized(text: &str) -> String {
    text.split_whitespace().collect::<String>().to_lowercase()
}
#[tauri::command]
pub async fn book_data(action: String, args: Value) -> R<Value> {
    let id = args["id"].as_str().unwrap_or("");
    if action == "release" {
        release_deck(id)?;
        return Ok(Value::Null);
    }
    let c = db()?;
    let n = args["n"].as_u64().unwrap_or(0);
    match action.as_str() {
        "list" => {
            let mut stmt=c.prepare("SELECT id,title,size,pages,pos,(SELECT COUNT(*) FROM pages WHERE book=id),COALESCE(format,'PDF') FROM books LEFT JOIN book_formats ON book_formats.book=books.id ORDER BY visited DESC,books.rowid DESC").map_err(err)?;
            let rows=stmt.query_map([],|r|Ok(json!({"id":r.get::<_,String>(0)?,"title":r.get::<_,String>(1)?,"size":r.get::<_,u64>(2)?,"pages":r.get::<_,u64>(3)?,"pos":serde_json::from_str::<Value>(&r.get::<_,String>(4)?).unwrap_or(Value::Null),"indexed":r.get::<_,u64>(5)?,"format":r.get::<_,String>(6)?}))).map_err(err)?;
            return Ok(Value::Array(rows.collect::<Result<_, _>>().map_err(err)?));
        }
        "cancel" | "import" => {
            let token = args["token"].as_u64().ok_or("无效的导入编号")?;
            release_deck(&format!("pending:{token}"))?;
            let mut pending = PENDING.lock().map_err(err)?;
            if pending.as_ref().map(|u| u.token) != args["token"].as_u64() {
                return Err("导入已中断".into());
            }
            let u = pending.take().ok_or("没有待导入文件")?;
            drop(pending);
            if action == "cancel" {
                return Ok(Value::Null);
            }
            if Some(u.offset) != args["size"].as_u64() || !(1..=50000).contains(&n) {
                return Err("文件不完整或超过 5 万页".into());
            }
            let key = content_id(u.hash);
            let path = pdf(&key)?.with_extension(u.format.to_ascii_lowercase());
            let title = args["title"]
                .as_str()
                .unwrap_or("教材")
                .chars()
                .take(220)
                .collect::<String>();
            let tx = c.unchecked_transaction().map_err(err)?;
            let added = tx
                .execute(
                    "INSERT OR IGNORE INTO books VALUES(?,?,?,?,'{}',unixepoch())",
                    params![key, title, u.offset, n],
                )
                .map_err(err)?;
            tx.execute(
                "INSERT OR IGNORE INTO book_formats VALUES(?,?)",
                params![key, u.format],
            )
            .map_err(err)?;
            release_deck(&key)?;
            let installed = install_copy(u.file, &path, u.offset, &key)?;
            if let Err(e) = tx.commit() {
                if added == 1 && matches!(installed, Imported::Created) {
                    let _ = fs::remove_file(&path);
                }
                return Err(err(e));
            }
            let retained = match installed {
                Imported::Repaired(name) => Some(name),
                _ => None,
            };
            return Ok(json!({"id":key,"duplicate":added==0,"retained":retained}));
        }
        "navigation" => {
            let mut q = c
                .prepare("SELECT n,title FROM book_chapters WHERE book=?")
                .map_err(err)?;
            let chapters = q
                .query_map([id], |r| {
                    Ok((r.get::<_, u32>(0)?.to_string(), Value::String(r.get(1)?)))
                })
                .map_err(err)?
                .collect::<Result<serde_json::Map<String, Value>, _>>()
                .map_err(err)?;
            let mut q = c
                .prepare("SELECT n FROM book_ink WHERE book=? AND strokes!='[]' ORDER BY n")
                .map_err(err)?;
            let ink = q
                .query_map([id], |r| r.get::<_, u32>(0))
                .map_err(err)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(err)?;
            return Ok(json!({"chapters":chapters,"ink":ink}));
        }
        "chapter" => {
            let title = args["title"].as_str().unwrap_or("").trim();
            if title.is_empty() {
                c.execute("DELETE FROM book_chapters WHERE book=? AND n=?", params![id, n]).map_err(err)?;
            } else if title.chars().count() > 120 || c.execute(
                "INSERT OR REPLACE INTO book_chapters SELECT id,?,? FROM books WHERE id=? AND ? BETWEEN 1 AND pages",
                params![n, title, id, n],
            ).map_err(err)? == 0 {
                return Err("目录标题或页码无效".into());
            }
        }
        "ink" => {
            let s: String = c
                .query_row(
                    "SELECT COALESCE((SELECT strokes FROM book_ink WHERE book=? AND n=?),'[]')",
                    params![id, n],
                    |r| r.get(0),
                )
                .map_err(err)?;
            return serde_json::from_str(&s).map_err(err);
        }
        "save_ink" => {
            let lines = args["lines"].as_array().ok_or("无效的笔迹")?;
            let s = args["lines"].to_string();
            if s.len() > 4_000_000 || lines.len() > 5000 {
                return Err("本页笔迹已达到上限，请撤销最近一笔".into());
            }
            if c.execute("INSERT OR REPLACE INTO book_ink SELECT id,?,? FROM books WHERE id=? AND ? BETWEEN 1 AND pages",params![n,s,id,n]).map_err(err)?==0{return Err("资料或页码不存在".into())}
        }
        "position" => {
            let pos = args["pos"].to_string();
            if pos.len() > 4096 {
                return Err("位置记录过大".into());
            }
            c.execute(
                "UPDATE books SET pos=?,visited=unixepoch() WHERE id=?",
                params![pos, id],
            )
            .map_err(err)?;
        }
        "put" => {
            let kind = args["kind"].as_str().ok_or("无效文字来源")?;
            let runs = args["runs"].as_array().ok_or("缺少位置")?;
            let text = runs
                .iter()
                .filter_map(|r| r[0].as_str())
                .collect::<String>();
            let data = args["runs"].to_string();
            if data.len() > 4_000_000
                || !matches!(kind, "ocr" | "text" | "scan" | "failed" | "corrected")
            {
                return Err("无法保存该页文字".into());
            }
            if c.execute("INSERT OR REPLACE INTO pages SELECT id,?,?,?,? FROM books WHERE id=? AND ? BETWEEN 1 AND pages",params![n,kind,data,normalized(&text),id,n]).map_err(err)?==0{return Err("书籍或页码无效".into())}
        }
        "page" => {
            let data = c.query_row(
                "SELECT runs FROM pages WHERE book=? AND n=?",
                params![id, n],
                |r| r.get::<_, String>(0),
            );
            return match data {
                Ok(s) => serde_json::from_str(&s).map_err(err),
                Err(rusqlite::Error::QueryReturnedNoRows) => Ok(json!([])),
                Err(e) => Err(err(e)),
            };
        }
        "titles" => {
            let mut q=c.prepare("SELECT n,substr(json_extract(runs,'$[0][0]'),1,50) FROM pages WHERE book=? AND kind='text' AND json_valid(runs)").map_err(err)?;
            let rows = q
                .query_map([id], |r| {
                    Ok((r.get::<_, u32>(0)?.to_string(), Value::String(r.get(1)?)))
                })
                .map_err(err)?;
            return Ok(Value::Object(rows.collect::<Result<_, _>>().map_err(err)?));
        }
        "status" => {
            let mut q = c
                .prepare("SELECT n,kind FROM pages WHERE book=?")
                .map_err(err)?;
            let rows = q
                .query_map([id], |r| {
                    Ok((r.get::<_, u32>(0)?.to_string(), Value::String(r.get(1)?)))
                })
                .map_err(err)?;
            return Ok(Value::Object(rows.collect::<Result<_, _>>().map_err(err)?));
        }
        "search" => {
            let term = normalized(args["term"].as_str().unwrap_or(""));
            if term.is_empty() {
                return Ok(json!([]));
            }
            let mut q=c.prepare("SELECT book,n,kind,substr(plain,max(1,instr(plain,?1)-16),60) FROM pages WHERE (?2='' OR book=?2) AND instr(plain,?1)>0 ORDER BY book,n LIMIT 201").map_err(err)?;
            let rows=q.query_map(params![term,id],|r|Ok(json!({"id":r.get::<_,String>(0)?,"n":r.get::<_,u32>(1)?,"kind":r.get::<_,String>(2)?,"excerpt":r.get::<_,String>(3)?}))).map_err(err)?;
            return Ok(Value::Array(rows.collect::<Result<_, _>>().map_err(err)?));
        }
        "remove" => {
            release_deck(id)?;
            let mut path = pdf(id)?;
            let tx = c.unchecked_transaction().map_err(err)?;
            let format: String = tx
                .query_row(
                    "SELECT COALESCE((SELECT format FROM book_formats WHERE book=?),'PDF')",
                    [id],
                    |r| r.get(0),
                )
                .map_err(err)?;
            if matches!(format.as_str(), "PPTX" | "DOCX" | "EPUB" | "MD") {
                path.set_extension(format.to_ascii_lowercase());
            }
            if tx
                .execute("DELETE FROM books WHERE id=?", [id])
                .map_err(err)?
                == 1
                && path.exists()
            {
                fs::remove_file(path).map_err(err)?
            }
            tx.commit().map_err(err)?;
        }
        _ => return Err("未知资料操作".into()),
    }
    Ok(Value::Null)
}

#[tauri::command]
pub async fn book_ocr(request: Request<'_>) -> R<Value> {
    let grouped = request.headers().get("grouped").is_some_and(|v| v == "1");
    let w = number(&request, "width")?;
    let h = number(&request, "height")?;
    let b = raw(&request)?;
    if !(1..=3600).contains(&w) || !(1..=3600).contains(&h) || b.len() != (w * h) as usize {
        return Err("识别图像尺寸错误".into());
    }
    #[cfg(windows)]
    {
        use windows::{
            Globalization::Language,
            Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap},
            Media::Ocr::OcrEngine,
            Security::Cryptography::CryptographicBuffer,
        };
        let lang = Language::CreateLanguage(&"zh-Hans-CN".into()).map_err(err)?;
        let engine = OcrEngine::TryCreateFromLanguage(&lang)
            .or_else(|_| OcrEngine::TryCreateFromUserProfileLanguages())
            .map_err(|_| "请先在 Windows 安装中文文字识别语言包")?;
        let bitmap = {
            let buf = CryptographicBuffer::CreateFromByteArray(b).map_err(err)?;
            SoftwareBitmap::CreateCopyFromBuffer(&buf, BitmapPixelFormat::Gray8, w as i32, h as i32)
                .map_err(err)?
        };
        let result = engine
            .RecognizeAsync(&bitmap)
            .map_err(err)?
            .await
            .map_err(err)?;
        let mut runs = vec![];
        for line in result.Lines().map_err(err)? {
            let mut words = Vec::new();
            for word in line.Words().map_err(err)? {
                let r = word.BoundingRect().map_err(err)?;
                words.push(json!([
                    word.Text().map_err(err)?.to_string(),
                    r.X / w as f32,
                    r.Y / h as f32,
                    r.Width / w as f32,
                    r.Height / h as f32
                ]));
            }
            if grouped {
                if !words.is_empty() { runs.push(Value::Array(words)); }
            } else {
                runs.extend(words);
            }
        }
        return Ok(Value::Array(runs));
    }
    #[cfg(not(windows))]
    Err("此平台暂不支持离线识别".into())
}
