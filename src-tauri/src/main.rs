#![windows_subsystem = "windows"]
mod deepseek;
mod storage;
use base64::Engine;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::{env, path::PathBuf, time::Duration};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tokio::{io::AsyncWriteExt, process::Command};

type R<T> = Result<T, String>;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn open(path: &std::path::Path) -> R<Connection> {
    let db = Connection::open(path).map_err(err)?;
    db.busy_timeout(Duration::from_secs(5)).map_err(err)?;
    db.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS journal(id INTEGER PRIMARY KEY,revision INTEGER NOT NULL,body TEXT NOT NULL); INSERT OR IGNORE INTO journal VALUES(1,0,'null');").map_err(err)?;
    Ok(db)
}
fn data_dir() -> std::io::Result<PathBuf> {
    let exe = env::current_exe()?;
    Ok(exe.with_file_name("知时数据"))
}
pub static STORAGE_GATE: std::sync::Mutex<()> = std::sync::Mutex::new(());
fn save_to(c: &Connection, revision: i64, body: Value) -> R<i64> {
    if !body.is_object() {
        return Err("无效数据".into());
    }
    let count = c
        .execute(
            "UPDATE journal SET revision=revision+1,body=? WHERE id=1 AND revision=?",
            params![body.to_string(), revision],
        )
        .map_err(err)?;
    if count == 0 {
        return Err("另一个窗口已保存更改。请先导出当前记录，再重新打开。".into());
    }
    Ok(revision + 1)
}
#[tauri::command]
fn save(revision: i64, body: Value) -> R<i64> {
    let _guard = STORAGE_GATE.lock().map_err(err)?;
    let _file = storage::lock()?;
    save_to(&storage::db()?, revision, body)
}
#[tauri::command]
fn load() -> R<Value> {
    let _guard = STORAGE_GATE.lock().map_err(err)?;
    let _file = storage::lock()?;
    let (rev, s): (i64, String) = storage::db()?
        .query_row("SELECT revision,body FROM journal WHERE id=1", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .map_err(err)?;
    Ok(json!({"revision":rev,"body":serde_json::from_str::<Value>(&s).map_err(err)?}))
}
#[tauri::command]
async fn companion(app: tauri::AppHandle, on: bool) -> R<()> {
    if cfg!(feature = "lite") {
        return Err("本版本不含桌宠窗口".into());
    }
    if let Some(w) = app.get_webview_window("pet") {
        if on {
            w.show().map_err(err)?
        } else {
            w.close().map_err(err)?
        }
    } else if on {
        let w = WebviewWindowBuilder::new(&app, "pet", WebviewUrl::App("index.html#pet".into()))
            .data_directory(data_dir().map_err(err)?.join("WebView"))
            .title("知时 · deepseek1号机")
            .inner_size(320., 400.)
            .transparent(true)
            .decorations(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .shadow(false)
            .build()
            .map_err(err)?;
        if let Ok(Some(m)) = w.current_monitor() {
            let scale = m.scale_factor();
            let x = m.position().x + m.size().width as i32 - (340. * scale) as i32;
            let y = m.position().y + m.size().height as i32 - (465. * scale) as i32;
            let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
        }
    }
    Ok(())
}
fn find_codex() -> Option<PathBuf> {
    for dir in env::split_paths(&env::var_os("PATH")?) {
        if !dir.is_absolute() {
            continue;
        }
        for relative in ["codex.exe","node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe","node_modules/@openai/codex/vendor/x86_64-pc-windows-msvc/codex/codex.exe"]{
            let p=dir.join(relative);
            if p.is_file(){return Some(p)}
        }
    }
    None
}
#[tauri::command]
fn codex_found() -> bool {
    find_codex().is_some()
}

#[tauri::command]
async fn ask(
    provider: String,
    endpoint: String,
    model: String,
    key: String,
    prompt: String,
    image: String,
) -> R<String> {
    if prompt.len() > 150000 || image.len() > 8_000_000 {
        return Err("输入内容过长，请缩短文字或裁剪图片。".into());
    }
    if !image.is_empty() && !image.starts_with("data:image/png;base64,") {
        return Err("请选择 PNG 图片或粘贴截图".into());
    }
    if provider == "api" || provider == "deepseek" {
        let official = provider == "deepseek";
        // Never use an address supplied by the webview with a stored credential.
        let (endpoint, model, auth) = if official {
            (deepseek::ENDPOINT, deepseek::MODEL, deepseek::auth()?)
        } else {
            (
                endpoint.as_str(),
                model.as_str(),
                zeroize::Zeroizing::new(key),
            )
        };
        let url = reqwest::Url::parse(endpoint).map_err(|_| "请检查 API 地址")?;
        if url.scheme() != "https"
            && !(url.scheme() == "http"
                && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")))
        {
            return Err("远程 API 请使用 HTTPS".into());
        }
        let content = if image.is_empty() {
            json!(prompt)
        } else {
            json!([{"type":"text","text":prompt},{"type":"image_url","image_url":{"url":image}}])
        };
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(125))
            .build()
            .map_err(err)?;
        let mut r = client.post(url).json(
            &json!({"model":model,"messages":[{"role":"user","content":content}],"stream":false}),
        );
        if !auth.is_empty() {
            r = r.bearer_auth(auth.as_str());
        }
        let resp = r
            .send()
            .await
            .map_err(|_| "连接失败，请检查网络和 API 地址。")?;
        if !resp.status().is_success() {
            if official {
                return Err(deepseek::http_error(resp.status().as_u16()));
            }
            return Err(format!(
                "API 返回 {}，请检查地址、密钥与模型。",
                resp.status()
            ));
        }
        let v: Value = resp.json().await.map_err(|_| "无法解析 API 响应")?;
        return v["choices"][0]["message"]["content"]
            .as_str()
            .map(str::to_owned)
            .ok_or("请使用兼容 Chat Completions 的接口".into());
    }
    if provider != "codex" {
        return Err("未知的问答服务，请重新选择。".into());
    }
    let exe = find_codex().ok_or("未找到 Codex CLI，请安装并登录，或在设置里选择 API。")?;
    let dir = tempfile::tempdir_in(data_dir().map_err(err)?).map_err(err)?;
    let out = dir.path().join("answer.txt");
    let mut cmd = Command::new(exe);
    cmd.current_dir(dir.path())
        .kill_on_drop(true)
        .args([
            "exec",
            "--skip-git-repo-check",
            "--ephemeral",
            "--sandbox",
            "read-only",
            "--ignore-user-config",
            "--disable",
            "shell_tool",
            "--disable",
            "unified_exec",
            "--color",
            "never",
            "-o",
        ])
        .arg(&out);
    if !image.is_empty() {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(&image[22..])
            .map_err(err)?;
        let path = dir.path().join("clip.png");
        std::fs::write(&path, bytes).map_err(err)?;
        cmd.arg("-i").arg(path);
    }
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let mut process = cmd
        .args(["--", "-"])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(err)?;
    let mut input = process.stdin.take().ok_or("无法连接 Codex")?;
    input.write_all(prompt.as_bytes()).await.map_err(err)?;
    drop(input);
    let result = tokio::time::timeout(Duration::from_secs(150), process.wait_with_output())
        .await
        .map_err(|_| "回答超时，请稍后再试")?
        .map_err(err)?;
    if !result.status.success() {
        return Err(cli_error(&result.stderr, result.status.code()));
    }
    std::fs::read_to_string(out).map_err(err)
}
fn cli_error(stderr: &[u8], code: Option<i32>) -> String {
    // CLI diagnostics may include user text. Only expose known categories.
    let diagnostic = String::from_utf8_lossy(stderr).to_ascii_lowercase();
    let msg = if diagnostic.contains("usage_limit_reached")
        || diagnostic.contains("usage limit")
        || diagnostic.contains("quota exceeded")
    {
        "当前账号用量已达上限，请检查用量或切换问答服务。"
    } else if diagnostic.contains("unauthorized")
        || diagnostic.contains("not logged in")
        || diagnostic.contains("token expired")
    {
        "登录验证未通过，请在终端检查 codex login status。"
    } else if diagnostic.contains("unexpected argument") || diagnostic.contains("unknown feature") {
        "本机版本不支持当前启动参数，请检查 CLI 版本。"
    } else if diagnostic.contains("error sending request")
        || diagnostic.contains("connection refused")
    {
        "连接失败，请检查网络。"
    } else if diagnostic.contains("rate limit") || diagnostic.contains("too many requests") {
        "请求过于频繁，请稍后再试。"
    } else {
        "本次请求失败，请检查 CLI 登录、网络和用量，或在设置中选择其他服务。"
    };
    format!("Codex CLI（退出码 {}）{msg}", code.unwrap_or(-1))
}
fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            save,
            load,
            companion,
            ask,
            codex_found,
            deepseek::deepseek_status,
            deepseek::verify_deepseek,
            deepseek::remove_deepseek,
            storage::storage_info,
            storage::open_storage,
            storage::choose_storage,
            storage::change_storage
        ])
        .setup(|app| {
            let dir = data_dir()?;
            std::fs::create_dir_all(&dir)?;
            WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .data_directory(dir.join("WebView"))
                .build()?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.app_handle().exit(0)
            }
        })
        .run(tauri::generate_context!())
        .expect("无法启动知时");
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn persistence() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("test.db");
        let c = open(&p).unwrap();
        assert_eq!(save_to(&c, 0, json!({"test":"时间"})).unwrap(), 1);
        assert!(save_to(&c, 0, json!({"test":"旧"})).is_err());
        drop(c);
        let v: String = open(&p)
            .unwrap()
            .query_row("SELECT body FROM journal", [], |r| r.get(0))
            .unwrap();
        assert_eq!(v, json!({"test":"时间"}).to_string());
    }

    #[test]
    fn local_api_bridge() {
        use std::io::{BufRead, BufReader, Read, Write};
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!(
            "http://{}/v1/chat/completions",
            listener.local_addr().unwrap()
        );
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut reader = BufReader::new(&socket);
            let mut headers = String::new();
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                    break;
                }
                headers.push_str(&line.to_lowercase());
            }
            assert!(headers.contains("authorization: bearer local-test"));
            let length = headers
                .lines()
                .find_map(|line| line.strip_prefix("content-length: "))
                .unwrap()
                .parse::<usize>()
                .unwrap();
            let mut body = vec![0u8; length];
            reader.read_exact(&mut body).unwrap();
            let v: Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(v["messages"][0]["content"][0]["text"], "测试问题");
            assert_eq!(
                v["messages"][0]["content"][1]["image_url"]["url"],
                "data:image/png;base64,AA=="
            );
            let reply = json!({"choices":[{"message":{"content":"测试回答"}}]}).to_string();
            write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",reply.len(),reply).unwrap();
        });
        let result = tauri::async_runtime::block_on(ask(
            "api".into(),
            url,
            "fake".into(),
            "local-test".into(),
            "测试问题".into(),
            "data:image/png;base64,AA==".into(),
        ));
        assert_eq!(result.unwrap(), "测试回答");
        server.join().unwrap();
    }
}
