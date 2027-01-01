//! 本地学习监督。只有主窗口能改授权，外部工具始终按只读方式重新打开当前库。
use crate::storage;
use rusqlite::{Connection, OpenFlags, OptionalExtension};
use serde_json::{json, Value};
use std::{
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

#[path = "note_inbox.rs"]
pub mod inbox;
#[path = "material_access.rs"]
pub mod materials;
#[path = "study_sources.rs"]
mod sources;
#[path = "coach_mcp.rs"]
mod mcp;
#[path = "coach_report.rs"]
mod report;
#[cfg(test)]
#[path = "coach_tests.rs"]
mod tests;

type Result<T> = std::result::Result<T, &'static str>;
const UNAVAILABLE: &str = "学习库暂不可用，请确认知时已保存数据且存储位置可访问。";
const DENIED: &str = "学习监督接口未开启。请由用户在知时的「设置 → 隐私」中授权。";
const INVALID: &str = "参数有误，请按工具说明提供日期或查询范围。";

#[derive(Clone, Copy, Default)]
struct Access {
    enabled: bool,
    details: bool,
    reviews: bool,
}
impl Access {
    fn value(self) -> Value {
        json!({"enabled":self.enabled, "details":self.details, "reviews":self.reviews})
    }
    fn read(db: &Connection) -> Result<Self> {
        let exists:bool = db.query_row("SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE name='coach_access' AND type='table')", [], |row|row.get(0)).map_err(|_|UNAVAILABLE)?;
        if !exists {
            return Ok(Self::default());
        }
        db.query_row(
            "SELECT enabled=1, details=1, reviews=1 FROM coach_access WHERE id=1",
            [],
            |row| {
                let enabled = row.get::<_, bool>(0)?;
                Ok(Self {
                    enabled,
                    details: enabled && row.get(1)?,
                    reviews: enabled && row.get(2)?,
                })
            },
        )
        .optional()
        .map(|a| a.unwrap_or_default())
        .map_err(|_| UNAVAILABLE)
    }
    // 单独存储授权。普通学习库 JSON 的导出、恢复与旧客户端的整库保存不会改动它。
    fn save(self, db: &mut Connection) -> Result<()> {
        let tx = db.transaction().map_err(|_| UNAVAILABLE)?;
        tx.execute_batch("CREATE TABLE IF NOT EXISTS coach_access(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL,details INTEGER NOT NULL,reviews INTEGER NOT NULL)").map_err(|_|UNAVAILABLE)?;
        tx.execute(
            "INSERT OR REPLACE INTO coach_access(id,enabled,details,reviews) VALUES(1,?1,?2,?3)",
            [
                self.enabled,
                self.enabled && self.details,
                self.enabled && self.reviews,
            ],
        )
        .map_err(|_| UNAVAILABLE)?;
        tx.commit().map_err(|_| UNAVAILABLE)
    }
}
/// 只在桌面程序创建全新学习库时初始化。已有库、导入和只读查询不改变授权。
pub(crate) fn initialize_new_library(db: &mut Connection) -> crate::R<()> {
    Access {
        enabled: true,
        details: true,
        reviews: true,
    }
    .save(db)
    .map_err(String::from)
}

fn open_read_only(path: &Path) -> Result<Connection> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|_| UNAVAILABLE)?;
    db.busy_timeout(Duration::from_millis(1200))
        .map_err(|_| UNAVAILABLE)?;
    db.execute_batch("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;")
        .map_err(|_| UNAVAILABLE)?;
    Ok(db)
}

#[tauri::command]
pub fn coach_settings(window: tauri::Window, update: Option<Value>) -> crate::R<Value> {
    if window.label() != "main" {
        return Err("请在知时主窗口更改授权。".into());
    }
    let _guard = crate::STORAGE_GATE.lock().map_err(|_| UNAVAILABLE)?;
    let _lock = storage::lock().map_err(|_| UNAVAILABLE)?;
    let path = storage::current_path().map_err(|_| UNAVAILABLE)?;
    if let Some(settings) = update {
        let flag = |key: &str| settings[key].as_bool().ok_or(INVALID);
        let access = Access {
            enabled: flag("enabled")?,
            details: flag("details")?,
            reviews: flag("reviews")?,
        };
        let mut db = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(|_| UNAVAILABLE)?;
        access.save(&mut db)?;
    }
    let access = Access::read(&open_read_only(&path)?)?;
    let exe = std::env::current_exe().map_err(|_| UNAVAILABLE)?;
    Ok(json!({"access":access.value(),"executable":exe}))
}

#[tauri::command]
pub fn coach_preview(window: tauri::Window) -> crate::R<Value> {
    if window.label() != "main" {
        return Err("只能在主窗口预览。".into());
    }
    query("zhishi_overview", &json!({})).map_err(String::from)
}

fn query(name: &str, args: &Value) -> Result<Value> {
    let path = storage::current_path().map_err(|_| UNAVAILABLE)?;
    let mut db = open_read_only(&path)?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| UNAVAILABLE)?
        .as_millis() as i64;
    snapshot(&mut db, name, args, now)
}

fn snapshot(db: &mut Connection, name: &str, args: &Value, now: i64) -> Result<Value> {
    // 读取授权和学习数据使用同一快照。每次调用结束后释放，不缓存授权或正文。
    let tx = db.transaction().map_err(|_| UNAVAILABLE)?;
    let access = Access::read(&tx)?;
    if !access.enabled {
        return Err(DENIED);
    }
    match name {
        "zhishi_day" | "zhishi_tasks" if !access.details => {
            return Err("任务明细未授权，请用 zhishi_overview 查询统计。")
        }
        "zhishi_review" if !access.reviews => {
            return Err("每日总结正文未授权，请用 zhishi_overview 查看是否已写。")
        }
        _ => {}
    }
    let mut output = report::build(&tx, name, args, now)?;
    if access.details && name == "zhishi_overview" {
        if let Ok(base) = crate::data_dir() {
            crate::private_store::attach_daily(&base, &tx, &mut output);
        }
    }
    output["schemaVersion"] = json!(1);
    output["asOfUnixMs"] = json!(now);
    output["access"] = access.value();
    Ok(output)
}

pub fn handle_args() -> Option<i32> {
    let mut args = std::env::args_os().skip(1);
    let flag = args.next()?;
    if flag == "--sync-mcp" {
        if args.next().is_some() {return Some(2)}
        return Some(if mcp::sync(std::io::stdin().lock(),std::io::stdout().lock()).is_ok(){0}else{1});
    }
    if flag == "--study-mcp" || flag == "--notes-mcp" {
        if args.next().is_some() {
            return Some(2);
        }
        return Some(
            if mcp::serve_mode(
                std::io::stdin().lock(),
                std::io::stdout().lock(),
                flag == "--notes-mcp",
            )
            .is_ok()
            {
                0
            } else {
                1
            },
        );
    }
    if flag != "--study-json" {
        return None;
    }
    let params: Vec<String> = args.map(|arg| arg.to_string_lossy().into_owned()).collect();
    let result = match params.as_slice() {
        [] => query("zhishi_overview", &json!({})),
        [name] if name == "help" => Ok(
            json!({"tools":mcp::tools(),"usage":"--study-json [today|yesterday|last7|last30|FROM TO|day [DATE]|review [DATE]|tasks [OFFSET]]"}),
        ),
        [name] if name == "tasks" => query("zhishi_tasks", &json!({})),
        [name, offset] if name == "tasks" => offset
            .parse::<usize>()
            .map_err(|_| INVALID)
            .and_then(|n| query("zhishi_tasks", &json!({"offset":n}))),
        [name, rest @ ..] if (name == "day" || name == "review") && rest.len() <= 1 => {
            let args = rest.first().map(|s| json!({"date":s})).unwrap_or(json!({}));
            query(
                if name == "day" {
                    "zhishi_day"
                } else {
                    "zhishi_review"
                },
                &args,
            )
        }
        [period] => query("zhishi_overview", &json!({"period":period})),
        [from, to] => query("zhishi_overview", &json!({"from":from,"to":to})),
        _ => Err(INVALID),
    };
    let (status, output) = match result {
        Ok(data) => (0, data),
        Err(message) => (1, json!({"error":message})),
    };
    let _ = serde_json::to_writer(std::io::stdout().lock(), &output);
    Some(status)
}
