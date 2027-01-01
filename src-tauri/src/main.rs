#![windows_subsystem = "windows"]
mod brand;
mod chat_models;
mod chat_stream;
mod coach;
mod codex_reply;
mod codex_stream;
mod provider_api;
mod github;
mod local_protection;
mod official;
mod mcp_setup;
mod moss;
mod qwen_tts;
#[cfg(windows)]
mod qwen_setup;
mod custom_service;
mod model_options;
mod service_info;
mod note_open;
mod note_recovery;
mod pet_codex;
mod private_store;
mod speech;
mod storage;
mod copy_target;
mod textbooks;
mod bank_download;
mod bank_store;
mod past_papers;
mod resource_publish;
mod sync_device;
#[cfg(windows)]
mod voice;
use base64::Engine;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::{env, path::PathBuf, time::Duration};
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tokio::process::Command;

type Notify = std::sync::Arc<dyn Fn(Value) + Send + Sync>;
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
#[cfg(test)]
fn save_to(c: &Connection, revision: i64, body: Value) -> R<i64> {
    save_snapshot(c,revision,body,true,false)
}
// Compact entries are [previous array index, stable id]. They never reach disk.
fn resolve_notes(body: &mut Value, prior: &Value) -> R<bool> {
    let invalid = "无法对照上次保存的笔记，已停止写入。";
    let old = prior["notes"].as_array().ok_or(invalid)?;
    let next = body["notes"].as_array_mut().ok_or(invalid)?;
    let mut changed = old.len() != next.len();
    for (i, entry) in next.iter_mut().enumerate() {
        if entry.is_object() {
            changed = true;
            continue;
        }
        let pair = entry.as_array().filter(|p| p.len() == 2).ok_or(invalid)?;
        let index = pair[0].as_u64().and_then(|n| usize::try_from(n).ok()).ok_or(invalid)?;
        let id = pair[1].as_str().filter(|s| !s.is_empty()).ok_or(invalid)?;
        let note = old.get(index).filter(|n| n["id"].as_str() == Some(id)).ok_or(invalid)?;
        changed |= index != i;
        *entry = note.clone();
    }
    Ok(changed)
}
fn save_snapshot(c:&Connection, revision:i64, mut body:Value, notes_changed:bool, compact:bool)->R<i64>{
    if !body.is_object() {
        return Err("无效数据".into());
    }
    let tx = c.unchecked_transaction().map_err(err)?;
    if notes_changed || compact {
        let (actual, raw): (i64, String) = tx.query_row(
            "SELECT revision,body FROM journal WHERE id=1", [], |r| Ok((r.get(0)?, r.get(1)?)),
        ).map_err(err)?;
        if actual != revision {
            return Err("另一个窗口已保存更改。请先导出当前记录，再重新打开。".into());
        }
        let prior = serde_json::from_str(&raw).map_err(err)?;
        if !compact || resolve_notes(&mut body, &prior)? {
            note_recovery::archive(&tx, &prior, &body)?;
        }
    }
    bank_store::store(&tx, revision, &mut body)?;
    let count = tx
        .execute(
            "UPDATE journal SET revision=revision+1,body=? WHERE id=1 AND revision=?",
            params![body.to_string(), revision],
        )
        .map_err(err)?;
    if count == 0 {
        return Err("另一个窗口已保存更改。请先导出当前记录，再重新打开。".into());
    }
    tx.commit().map_err(err)?;
    Ok(revision + 1)
}
#[tauri::command]
fn save(revision: i64, body: Value, notes_changed: Option<bool>) -> R<i64> {
    let _guard = STORAGE_GATE.lock().map_err(err)?;
    let _file = storage::lock()?;
    save_snapshot(&storage::db()?, revision, body,notes_changed.unwrap_or(true),false)
}
#[tauri::command]
async fn save_compact(revision: i64, body: Value) -> R<i64> {
    let _guard = STORAGE_GATE.lock().map_err(err)?;
    let _file = storage::lock()?;
    save_snapshot(&storage::db()?, revision, body, true, true)
}
#[tauri::command]
async fn load() -> R<Value> {
    let _guard = STORAGE_GATE.lock().map_err(err)?;
    let _file = storage::lock()?;
    let db = storage::db()?;
    let (rev, s): (i64, String) = db
        .query_row("SELECT revision,body FROM journal WHERE id=1", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .map_err(err)?;
    let mut body = serde_json::from_str::<Value>(&s).map_err(err)?;
    let rev = bank_store::split_inline(&db, rev, &mut body)?;
    let directory = if body["storedBankIds"].is_array() {
        bank_store::directory(&db)?
    } else {
        Value::Null
    };
    Ok(json!({"revision":rev,"body":body,"directory":directory}))
}
#[tauri::command]
async fn companion(app: tauri::AppHandle, on: bool) -> R<()> {
    if let Some(w) = app.get_webview_window("pet") {
        if on {
            w.show().map_err(err)?
        } else {
            w.close().map_err(err)?
        }
    } else if on {
        let w = WebviewWindowBuilder::new(&app, "pet", WebviewUrl::App("index.html#pet".into()))
            .data_directory(data_dir().map_err(err)?.join("WebView"))
            .title("知时 · 桌面伙伴")
            // The isolated test copy validates the child window without covering the desktop.
            .visible(env::args_os().nth(1).as_deref() != Some(std::ffi::OsStr::new("--test-window")))
            .focused(false)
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
async fn codex_status() -> &'static str {
    let Some(exe) = find_codex() else {
        return "missing";
    };
    let mut cmd = Command::new(exe);
    cmd.kill_on_drop(true)
        .args(["login", "status"])
        .stdin(std::process::Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    match tokio::time::timeout(Duration::from_secs(8), cmd.output()).await {
        Ok(Ok(output)) if output.status.success() => "ready",
        Ok(Ok(output))
            if String::from_utf8_lossy(&output.stderr)
                .to_ascii_lowercase()
                .contains("not logged in")
                || String::from_utf8_lossy(&output.stdout)
                    .to_ascii_lowercase()
                    .contains("not logged in") =>
        {
            "signed_out"
        }
        _ => "unknown",
    }
}

#[tauri::command]
async fn test_codex(pet_codex: Option<Value>) -> R<()> {
    let reply = run_codex(
        "请仅回复 OK，不要使用工具。".into(),
        "",
        codex_reply::Request::short(),
        pet_codex,
        None,
    )
    .await?;
    if reply.trim().is_empty() {
        return Err("连接成功但未收到回答，请再试一次。".into());
    }
    Ok(())
}
#[tauri::command]
fn stop_codex(request_id: u32) -> bool {
    codex_reply::stop(request_id)
}

#[tauri::command]
fn stop_pet_request(request_id: u32) -> bool {
    codex_reply::stop(request_id)
}

#[tauri::command]
async fn ask(
    webview: tauri::Webview,
    progress: Option<tauri::ipc::JavaScriptChannelId>,
    pet_codex: Option<Value>,
    chat_codex: Option<Value>,
    deepseek_effort: Option<String>,
    kimi_effort: Option<String>,
    glm_thinking: Option<bool>,
    openrouter_effort: Option<String>,
    profile_rev: Option<String>,
    scope: String,
    provider: String,
    endpoint: String,
    model: String,
    key: String,
    prompt: String,
    image: String,
) -> R<String> {
    if !matches!(scope.as_str(), "chat" | "pet") {
        return Err("问答用途无效，已取消发送。".into());
    }
    if prompt.len() > 150000 || image.len() > 8_000_000 {
        return Err("输入内容过长，请缩短文字或裁剪图片。".into());
    }
    if !image.is_empty() && !image.starts_with("data:image/png;base64,") {
        return Err("请选择 PNG 图片或粘贴截图".into());
    }
    let mut send: Option<Notify> = None;
    let request = match (scope.as_str(), progress) {
        ("pet", Some(id)) => {
            let channel = id.channel_on::<_, &'static str>(webview);
            codex_reply::Request::pet(channel.id(), move |stage| {
                let _ = channel.send(stage);
            })?
        }
        ("chat", Some(id)) => {
            let channel = id.channel_on::<_, Value>(webview);
            let id = channel.id();
            let notify: Notify = std::sync::Arc::new(move |event| {
                let _ = channel.send(event);
            });
            send = Some(notify.clone());
            codex_reply::Request::chat(id, move |stage| notify(json!(stage)))?
        }
        ("chat", None) if provider == "codex" => return Err("缺少问答通道，请重启知时。".into()),
        _ => codex_reply::Request::short(),
    };
    if provider == "codex" {
        let mut selected = None;
        if let Some(notify) = send {
            let exe = find_codex().ok_or("未找到 Codex CLI，请安装并登录，或在设置里选择 API。")?;
            if let Some(choice) = chat_codex {
                selected = Some(request.setup(chat_models::Choice::resolve(choice)).await??);
            }
            let dir = tempfile::Builder::new()
                .prefix("zhishi-qa-")
                .tempdir()
                .map_err(|_| "无法创建本机临时问答目录。")?;
            if let Some(server) = request
                .setup(codex_stream::Server::connect(&exe, dir.path()))
                .await?
            {
                return request.api(server.answer(prompt, &image, notify, selected)).await;
            }
            notify(json!("compatibility"));
        }
        let choice = if scope == "pet" { pet_codex } else { None };
        return run_codex(prompt, &image, request, choice, selected).await;
    }
    let effort = match provider.as_str() {
        "deepseek" => deepseek_effort,
        "kimi" => kimi_effort,
        "glm" | "glm-vision" => glm_thinking.map(|on| if on { "enabled" } else { "disabled" }.to_owned()),
        "openrouter" => openrouter_effort,
        _ => None,
    };
    request
        .api(ask_api(
            scope, provider, endpoint, model, key, prompt, image, send, effort,
            profile_rev,
        ))
        .await
}

async fn ask_api(
    scope: String,
    provider: String,
    endpoint: String,
    model: String,
    key: String,
    prompt: String,
    image: String,
    send: Option<Notify>,
    effort: Option<String>,
    profile_rev: Option<String>,
) -> R<String> {
    let profile = if provider.starts_with("svc-") {
        Some(custom_service::resolve(&provider,"chat",profile_rev.as_deref().unwrap_or(""))?)
    } else { None };
    let official = if let Some(ref p) = profile {
        p.info["official"].as_str().map(provider_api::Provider::resolve).transpose()?
    } else if provider == "api" {
        None
    } else {
        Some(provider_api::Provider::resolve(&provider)?)
    };
    // Never use an address supplied by the webview with a stored credential.
    let (endpoint, model, auth) = if let Some(ref p) = profile {
        (p.info["endpoint"].as_str().ok_or("服务地址无效")?,
         p.info["model"].as_str().ok_or("模型无效")?, p.key.clone())
    } else if let Some(api) = official {
        (api.endpoint(), api.model(), api.auth("chat")?)
    } else {
        (
            endpoint.as_str(),
            model.as_str(),
            zeroize::Zeroizing::new(key),
        )
    };
    let settings = if let Some(ref p) = profile {
        p.info["options"].clone()
    } else if official.is_some() {
        custom_service::official_options(&provider)?
    } else { Value::Null };
    let options = model_options::validate(&settings,"chat",official,model)?;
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
    let builder = reqwest::Client::builder();
    let builder = if custom_service::local(&url) { builder.no_proxy() } else { builder };
    let streaming = send.is_some() && options["stream"] != false;
    let timeout = options["timeout"].as_u64();
    let client = builder.redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(30))
        .read_timeout(Duration::from_secs(timeout.unwrap_or(125)))
        .timeout(Duration::from_secs(timeout.unwrap_or(if streaming { 900 } else { 125 })))
        .build()
        .map_err(err)?;
    let mut body = json!({"model":model,"messages":[{"role":"user","content":content}],"stream":streaming});
    let level = if send.is_some() { effort.as_deref() } else { None };
    model_options::apply(&mut body,&options,official,model,&scope,level,!image.is_empty())?;
    let mut r = client.post(url).json(&body);
    if !auth.is_empty() {
        r = r.bearer_auth(auth.as_str());
    }
    if let Some(notify) = &send {
        notify(json!("waiting"));
    }
    let resp = r
        .send()
        .await
        .map_err(|_| "连接失败，请检查网络和 API 地址。")?;
    if !resp.status().is_success() {
        if let Some(api) = official.filter(|p| p.adapts(model)) {
            return Err(api.http_error(resp.status().as_u16()));
        }
        return Err(format!(
            "API 返回 {}，请检查地址、密钥与模型。",
            resp.status()
        ));
    }
    if let Some(notify) = send.filter(|_| streaming) {
        return chat_stream::read(resp, notify).await;
    }
    let v: Value = resp.json().await.map_err(|_| "无法解析 API 响应")?;
    v["choices"][0]["message"]["content"]
        .as_str()
        .map(str::to_owned)
        .ok_or("请使用兼容 Chat Completions 的接口".into())
}

async fn run_codex(
    prompt: String,
    image: &str,
    request: codex_reply::Request,
    choice: Option<Value>,
    selected: Option<chat_models::Choice>,
) -> R<String> {
    let exe = find_codex().ok_or("未找到 Codex CLI，请安装并登录，或在设置里选择 API。")?;
    let dir = tempfile::Builder::new()
        .prefix("zhishi-qa-")
        .tempdir()
        .map_err(|_| "无法创建本机临时问答目录，请检查磁盘与权限。")?;
    let out = dir.path().join("answer.txt");
    let mut cmd = Command::new(exe);
    cmd.current_dir(dir.path())
        .kill_on_drop(true)
        .args([
            "exec",
            "--skip-git-repo-check",
            "--ephemeral",
            "--json",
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
    if let Some(selected) = selected {
        selected.apply_exec(&mut cmd);
    } else {
        pet_codex::configure(&mut cmd, choice)?;
    }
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
    let process = cmd
        .args(["--", "-"])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(err)?;
    codex_reply::receive(process, dir, prompt, request).await
}
fn cli_error(stderr: &[u8], events: &[u8], code: Option<i32>) -> String {
    // Only interpret failure events. A user question or normal reply can contain any of these keywords.
    let mut message = String::new();
    for line in events.split(|b| *b == b'\n') {
        if let Ok(event) = serde_json::from_slice::<Value>(line) {
            let reason = match event["type"].as_str() {
                Some("turn.failed") => &event["error"]["message"],
                Some("error") => &event["message"],
                _ => continue,
            };
            if let Some(s) = reason.as_str() {
                message = s.to_ascii_lowercase();
            }
        }
    }
    if message.is_empty() {
        let log = String::from_utf8_lossy(stderr);
        message = log
            .lines()
            .rev()
            .filter(|line| {
                let lower = line.to_ascii_lowercase();
                !lower.contains("failed to load skill")
                    && !lower.contains("shell_snapshot")
                    && !lower.contains("ignoring file:")
                    && (lower.contains("error")
                        || lower.contains("failed")
                        || lower.contains("unauthorized")
                        || lower.contains("not logged in")
                        || lower.contains("unknown feature")
                        || lower.contains("limit")
                        || lower.contains("os error"))
            })
            .take(5)
            .collect::<Vec<_>>()
            .join("\n")
            .to_ascii_lowercase();
    }
    let has = |terms: &[&str]| terms.iter().any(|t| message.contains(t));
    let msg = if has(&[
        "usage_limit_reached",
        "usage limit",
        "quota exceeded",
        "insufficient_quota",
        "out of credits",
    ]) {
        "账号用量已达上限，请检查用量或切换服务。"
    } else if has(&[
        "401",
        "unauthorized",
        "not logged in",
        "token expired",
        "refresh_token",
        "authentication failed",
        "sign in again",
        "invalid_api_key",
    ]) {
        "登录已失效或未通过验证。请在终端运行 codex login 后重新检查登录。"
    } else if has(&["403", "forbidden", "access denied by"]) {
        "服务拒绝访问，请检查当前账号权限和网络。"
    } else if has(&[
        "unknown feature",
        "unexpected argument",
        "unrecognized option",
        "invalid value for",
    ]) {
        "本机 CLI 不支持当前启动参数，请检查安装版本。"
    } else if has(&[
        "os error 5",
        "permission denied",
        "access is denied",
        "拒绝访问",
    ]) {
        "本机拒绝访问。请检查知时与 Codex 的运行权限和临时目录。"
    } else if has(&["429", "rate limit", "too many requests"]) {
        "请求过于频繁，请稍后重试。"
    } else if has(&[
        "context_length",
        "context window",
        "too many tokens",
        "input too long",
    ]) {
        "对话上下文过长，请精简问题或取消附带记录。"
    } else if has(&[
        "model_not_found",
        "unsupported model",
        "model is not supported",
        "model is not available",
        "does not support",
    ]) {
        "当前账号无法使用所选模型或输入格式，请检查 CLI 模型支持。"
    } else if has(&[
        "502",
        "503",
        "504",
        "500 internal",
        "server_error",
        "overloaded",
    ]) {
        "上游服务暂时不可用，请稍后重试。"
    } else if has(&[
        "error sending request",
        "connection",
        "connect error",
        "stream disconnected",
        "timed out",
        "timeout",
        "certificate",
        "dns",
        "websocket",
        "network",
        "transport error",
        "stream closed",
        "stream ended",
        "retry limit",
    ]) {
        "连接中断或超时。请检查网络，在右侧齿轮中测试连接后重试。"
    } else {
        "没有收到有效回答。请点右侧齿轮检查登录并测试连接，原问题已保留。"
    };
    format!(
        "Codex CLI（退出码 {}）{msg}",
        code.map(|n| n.to_string()).unwrap_or_else(|| "未知".into())
    )
}

// 只检查本地文件，进入设置不初始化引擎或采集设备。
#[tauri::command]
fn voice_status() -> Value {
    #[cfg(windows)]
    return voice::status();
    #[cfg(not(windows))]
    json!({"asr":false})
}

#[tauri::command]
fn install_voice(window: tauri::WebviewWindow, cancel: bool, model: Option<String>) -> R<()> {
    if window.label() != "main" {return Err("请在知时主窗口操作。".into());}
    #[cfg(windows)]
    {
        if cancel { voice::install::cancel(); return Ok(()); }
        if let Some(id) = model.as_deref() {
            return voice::install::packs::start_optional(id);
        }
        voice::install::start()
    }
    #[cfg(not(windows))]
    Err("本机听写仅支持 Windows。".into())
}

#[tauri::command]
fn voice_select(window: tauri::WebviewWindow, model: String) -> R<()> {
    if window.label() != "main" {
        return Err("请在主窗口选择模型".into());
    }
    #[cfg(windows)]
    return voice::host::choose(model);
    #[cfg(not(windows))]
    Err("仅支持 Windows".into())
}

#[tauri::command]
async fn voice_input(
    pcm: String, terms: Option<Vec<String>>, preview: Option<bool>, warm: Option<bool>
) -> R<String> {
    let warm = warm.unwrap_or(false);
    let terms = terms.unwrap_or_default();
    if terms.len() > 12 || terms.iter().any(|s| s.len() > 64) {
        return Err("热词过长".into());
    }
    if pcm.len() > 720000 {
        return Err("语句太长，请分几句说。".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(pcm)
        .map_err(|_| "音频格式错误")?;
    if (!warm && bytes.len() < 3200) || bytes.len() % 2 != 0 {
        return Err("无效的音频长度。".into());
    }
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || {
        voice::host::recognize(&bytes, terms, preview.unwrap_or(false), warm)
    })
        .await
        .map_err(err)?;
    #[cfg(not(windows))]
    Err("本地听写仅支持 Windows。".into())
}

#[tauri::command]
fn app_version_status() -> serde_json::Value {
    let version = env!("CARGO_PKG_VERSION");
    let state = std::env::current_exe().ok().and_then(|path| {
        let file = path.with_extension("update-status");
        if std::fs::metadata(&file).ok()?.len() > 128 { return None; }
        std::fs::read_to_string(file).ok()
    }).unwrap_or_default();
    let status = match state.trim().split_once(' ') {
        Some(("ok", v)) if v == version => "ok",
        Some((s @ ("pending" | "busy" | "restored" | "failed"), _)) => s,
        _ => "none",
    };
    serde_json::json!({"version":version, "status":status})
}

fn main() {
    #[cfg(windows)]
    if env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--asr-worker")) {
        if let Err(reason) = voice::native::worker() {
            eprintln!("{reason}");
            std::process::exit(70);
        }
        return;
    }
    if let Some(status) = coach::handle_args() {
        std::process::exit(status);
    }
    let paths = note_open::arguments(env::args_os().skip(1));
    #[cfg(windows)]
    let receiver = if env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--card-examples")) {
        None
    } else {
        match note_open::windows_ipc::claim(&paths) {
            Some(server) => Some(server),
            None => return,
        }
    };
    tauri::Builder::default()
        .manage(note_open::Inbox::new(paths))
        .invoke_handler(tauri::generate_handler![
            textbooks::book_pick,
            bank_store::load_bank,
            bank_store::cache_bank,
            bank_store::bank_search_text,
            past_papers::fetch_paper,
            past_papers::unpack_paper,
            bank_download::download_question_bank,
            bank_download::download_resource,
            resource_publish::publish_resource,
            textbooks::book_copy,
            textbooks::book_data,
            textbooks::book_range,
            textbooks::book_part,
            textbooks::book_ocr,
            app_version_status,
            note_open::next_note_file,
            brand::set_brand_icon,
            official::official,
            coach::coach_settings,
            coach::coach_preview,
            coach::inbox::note_inbox,
            coach::materials::material_access,
            coach::inbox::chat_note_draft,
            mcp_setup::note_mcp_setup,
            save,
            save_compact,
            note_recovery::note_recovery,
            load,
            companion,
            ask,
            stop_codex,
            stop_pet_request,
            qwen_tts::tts_pack,
            qwen_tts::read_qwen,
            qwen_tts::stop_qwen,
            voice_status,
            install_voice,
            voice_select,
            voice_input,
            speech::speech_profile,
            speech::transcribe_clip,
            custom_service::custom_service,
            service_info::service_info,
            custom_service::synthesize_custom,
            moss::moss_profile,
            moss::read_english,
            moss::pet::pet_moss_voices,
            moss::pet::pet_moss_reply,
            codex_status,
            test_codex,
            chat_models::chat_codex_models,
            pet_codex::pet_models,
            provider_api::provider_status,
            provider_api::verify_provider,
            provider_api::remove_provider,
            github::github_hint,
            github::github_open,
            github::github_scan,
            github::github_read,
            github::github_put_library,
            sync_device::sync_key,
            sync_device::sync_poll,
            sync_device::sync_reply,
            private_store::trait_load,
            private_store::trait_save,
            private_store::pet_memory_load,
            private_store::pet_memory_save,
            storage::storage_info,
            storage::open_storage,
            storage::choose_storage,
            storage::restore_library_backup,
            storage::learning_copy_info,
            storage::cancel_learning_copy,
            storage::copy_learning_library,
            storage::change_storage
        ])
        .setup(move |app| {
            let dir = data_dir()?;
            std::fs::create_dir_all(&dir)?;
            // Isolated read-only example window. It never loads the user's library.
            if env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--card-examples")) {
                WebviewWindowBuilder::new(app, "examples", WebviewUrl::App("index.html".into()))
                    .initialization_script("location.hash = 'card-examples';")
                    .data_directory(dir.join("ExampleWebView"))
                    .title("知时制卡示例")
                    .inner_size(940.0, 740.0)
                    .on_document_title_changed(|window, title| {
                        if title.starts_with("知时制卡示例") {
                            let _ = window.set_title(&title);
                        }
                    })
                    .build()?;
                return Ok(());
            }
            // The test runner copies the candidate to its own empty directory. A flag on
            // a normal installation must never hide the user's window or select a test DB.
            let test_window = env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--test-window"));
            if test_window {
                if env::current_exe()?.file_name() != Some(std::ffi::OsStr::new("zhishi-ui-test.exe"))
                    || std::fs::read(dir.join("storage.path"))? != b"."
                    || !dir.join("zhishi.sqlite3").is_file()
                {
                    return Err("请使用独立的验证副本".into());
                }
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(300));
                    handle.exit(2);
                });
            }
            WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .visible(!test_window)
                .focused(!test_window)
                .data_directory(dir.join("WebView"))
                .on_page_load(|_, payload| {
                    #[cfg(windows)]
                    if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                        official::discard();
                    }
                })
                .build()?;
            #[cfg(windows)]
            if let Some(server) = receiver {
                note_open::windows_ipc::listen(server, app.handle().clone(), test_window);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                match window.label() {
                    "main" => {
                        qwen_tts::shutdown();
                        #[cfg(windows)]
                        official::discard();
                        window.app_handle().exit(0);
                    }
                    "pet" => {
                        let _ = window.app_handle().emit("pet-closed", ());
                    }
                    _ => {}
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("无法启动知时");
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cli_reports_failure_category_without_private_text() {
        let json = br#"{"type":"item.completed","item":{"text":"usage limit"}}
{"type":"error","message":"retry websocket"}
{"type":"turn.failed","error":{"message":"401 Unauthorized PRIVATE_WORD"}}"#;
        let msg = cli_error(b"failed to load skill", json, Some(1));
        assert!(msg.contains("登录") && !msg.contains("PRIVATE_WORD"));
        assert!(
            cli_error(b"ERROR stream disconnected before completion", b"", Some(1))
                .contains("连接中断")
        );
        assert!(cli_error(b"error: unknown feature", b"", Some(1)).contains("参数"));
        assert!(cli_error(b"ERROR: usage limit", b"", Some(1)).contains("用量"));
        assert!(!cli_error(b"ERROR: PRIVATE_WORD", b"", Some(1)).contains("PRIVATE_WORD"));
    }
    #[test]
    #[ignore = "仅在本机明确测试时运行，会消耗少量 Codex 用量"]
    fn desktop_codex_smoke() {
        tauri::async_runtime::block_on(async {
            assert_eq!(codex_status().await, "ready");
            test_codex(None).await.unwrap();
        });
    }
    #[test]
    fn persistence_compact_notes() {
        let c = open(std::path::Path::new(":memory:")).unwrap();
        let a = json!({"id":"a","kind":"知识笔记","text":"甲","document":{"picture":"原图"}});
        let b = json!({"id":"b","kind":"知识笔记","text":"乙"});
        save_to(&c, 0, json!({"notes":[a,b]})).unwrap();
        let save_refs = |rev, refs| save_snapshot(&c, rev, json!({"notes":refs,"noteShelf":{"recent":["b"]}}), true, true);
        let both = json!([[0,"a"],[1,"b"]]);
        assert_eq!(save_refs(1, both.clone()).unwrap(), 2);
        assert!(save_refs(1, both).is_err());
        for malformed in [json!([[0,"b"]]),json!([[2,"a"]]),json!([null]),json!([[0]])] {
            assert!(save_refs(2, malformed).is_err());
        }
        let read = || -> Value {
            let raw:String = c.query_row("SELECT body FROM journal",[],|r| r.get(0)).unwrap();
            serde_json::from_str(&raw).unwrap()
        };
        assert_eq!(read(),json!({"notes":[a,b],"noteShelf":{"recent":["b"]}}));
        let mut edited = b.clone();
        edited["text"] = json!("乙改");
        assert_eq!(save_refs(2,json!([edited,[0,"a"]])).unwrap(),3);
        assert_eq!(read()["notes"],json!([edited,a]));
        assert_eq!(save_refs(3,json!([[0,"b"]])).unwrap(),4);
        assert_eq!(read()["notes"],json!([edited]));
        for (kind, note) in [("version",b),("trash",a)] {
            let raw:String = c.query_row("SELECT content FROM note_recovery WHERE kind=?",[kind],|r| r.get(0)).unwrap();
            assert_eq!(serde_json::from_str::<Value>(&raw).unwrap(),note);
        }
        assert_eq!(c.query_row("SELECT COUNT(*) FROM note_recovery",[],|r|r.get::<_,i64>(0)).unwrap(),2);
    }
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

    // The server refuses to deliver the second part until the UI callback sees
    // the first, so buffering an entire reply would fail this test.
    #[test]
    fn first_piece_arrives_before_the_response_is_finished() {
        use std::{
            io::{BufRead, BufReader, Read, Write},
            net::TcpListener,
            sync::mpsc,
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!(
            "http://{}/v1/chat/completions",
            listener.local_addr().unwrap()
        );
        let (tx, rx) = mpsc::channel();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(4)))
                .unwrap();
            let mut reader = BufReader::new(&socket);
            let mut length = 0;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                    break;
                }
                if let Some(n) = line.to_lowercase().strip_prefix("content-length:") {
                    length = n.trim().parse().unwrap();
                }
            }
            let mut body = vec![0; length];
            reader.read_exact(&mut body).unwrap();
            let value: Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(value["stream"], true);
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n").unwrap();
            for word in ["上", "下"] {
                write!(
                    socket,
                    "data: {}\r\n\r\n",
                    json!({"choices":[{"delta":{"content":word}}]})
                )
                .unwrap();
                socket.flush().unwrap();
                assert_eq!(rx.recv_timeout(Duration::from_secs(4)).unwrap(), word);
            }
            socket.write_all(b"data: [DONE]\n\n").unwrap();
        });
        let reply = tauri::async_runtime::block_on(ask_api(
            "chat".into(),
            "api".into(),
            url,
            "demo".into(),
            String::new(),
            "test".into(),
            String::new(),
            Some(std::sync::Arc::new(move |v| {
                if let Some(s) = v["delta"].as_str() {
                    tx.send(s.to_owned()).unwrap();
                }
            })),
            None,
            None,
        ));
        server.join().unwrap();
        assert_eq!(reply.unwrap(), "上下");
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
        let result = tauri::async_runtime::block_on(ask_api(
            "pet".into(),
            "api".into(),
            url,
            "fake".into(),
            "local-test".into(),
            "测试问题".into(),
            "data:image/png;base64,AA==".into(),
            None,
            None,
            None,
        ));
        assert_eq!(result.unwrap(), "测试回答");
        server.join().unwrap();
    }
}
