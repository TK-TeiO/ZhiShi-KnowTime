//! User-initiated local setup. No shell, network listener or account tokens.
use serde_json::Value;
use std::{path::Path, process::Stdio, time::Duration};
use tokio::{io::AsyncWriteExt, process::Command};

fn child(path: &Path) -> Command {
    let mut cmd = Command::new(path);
    cmd.kill_on_drop(true)
        .stdin(Stdio::null())
        .stderr(Stdio::piped())
        .stdout(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd
}

const CONFIG_ERROR: &str = "无法核对 Codex 配置。请检查 CLI，或使用手动配置。";
const CONFLICT: &str = "Codex 已有不同或停用的 zhishi 配置。已保留原设置，请手动检查。";
const CHECK_ERROR: &str = "本机 MCP 未通过自检，请确认程序文件完整。";
const ARGS: &[&str] = &["--notes-mcp"];

fn matches_config(data: &[u8], exe: &Path) -> bool {
    let Ok(c) = serde_json::from_slice::<Value>(data) else {
        return false;
    };
    let t = &c["transport"];
    c["name"] == "zhishi"
        && c["enabled"] == true
        && t["type"] == "stdio"
        && t["args"] == serde_json::json!(ARGS)
        && t["command"].as_str().is_some_and(|p| Path::new(p) == exe)
}

async fn configured(cli: &Path, exe: &Path) -> Result<bool, &'static str> {
    let output = child(cli)
        .args(["mcp", "get", "zhishi", "--json"])
        .output()
        .await
        .map_err(|_| CONFIG_ERROR)?;
    if output.status.success() {
        return if matches_config(&output.stdout, exe) {
            Ok(true)
        } else {
            Err(CONFLICT)
        };
    }
    // Treat only the CLI's explicit absent-entry diagnostic as permission to add.
    if output.status.code() == Some(1)
        && String::from_utf8_lossy(&output.stderr).lines().last()
            == Some("Error: No MCP server named 'zhishi' found.")
    {
        return Ok(false);
    }
    Err(CONFIG_ERROR)
}

async fn register(exe: &Path) -> Result<&'static str, &'static str> {
    let cli = crate::find_codex().ok_or("未找到 Codex CLI，请展开手动配置。")?;
    if configured(&cli, exe).await? {
        return Ok("已注册到本机 Codex。请完全退出 Codex 后重开新会话，旧对话与官网不会自动获得工具。");
    }
    let result = child(&cli)
        .args(["mcp", "add", "zhishi", "--"])
        .arg(exe)
        .args(ARGS)
        .output()
        .await
        .map_err(|_| CONFIG_ERROR)?;
    if !result.status.success() || !configured(&cli, exe).await? {
        return Err(CONFIG_ERROR);
    }
    Ok("已添加到 Codex。重启客户端或新开会话后使用。")
}

async fn check(exe: &Path) -> Result<&'static str, &'static str> {
    let mut proc = child(exe)
        .args(ARGS)
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|_| CHECK_ERROR)?;
    let mut stdin = proc.stdin.take().ok_or(CHECK_ERROR)?;
    stdin.write_all(br#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","clientInfo":{"name":"zhishi-test","version":"1"},"capabilities":{}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
"#).await.map_err(|_| CHECK_ERROR)?;
    drop(stdin);
    let result = proc.wait_with_output().await.map_err(|_| CHECK_ERROR)?;
    if !result.status.success() {
        return Err(CHECK_ERROR);
    }
    let mut replies = serde_json::Deserializer::from_slice(&result.stdout).into_iter::<Value>();
    let init = replies.next().and_then(Result::ok).ok_or(CHECK_ERROR)?;
    let catalog = replies.next().and_then(Result::ok).ok_or(CHECK_ERROR)?;
    let tools = catalog["result"]["tools"].as_array().ok_or(CHECK_ERROR)?;
    if init["id"] != 1
        || !init["result"]["capabilities"]["tools"].is_object()
        || catalog["id"] != 2
        || ![
            "create_note",
            "append_note",
            "create_plan",
            "search_notes",
            "get_draft_status",
            "get_study_summary",
            "get_focus_history",
        ]
        .iter()
        .all(|name| tools.iter().any(|t| t["name"] == *name))
    {
        return Err(CHECK_ERROR);
    }
    Ok("知时服务握手成功，已列出 7 个工具。未检查外部客户端或写入草稿。")
}

#[tauri::command]
pub async fn note_mcp_setup(
    webview: tauri::Webview,
    add_codex: bool,
    inspect: Option<bool>,
) -> Result<&'static str, &'static str> {
    if webview.label() != "main" {
        return Err("仅限知时主窗口。");
    }
    static SETUP: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _lock = SETUP.try_lock().map_err(|_| "正在检查连接，请稍候。")?;
    let exe = std::env::current_exe().map_err(|_| CHECK_ERROR)?;
    tokio::time::timeout(Duration::from_secs(15), async {
        let reply = check(&exe).await?;
        if inspect == Some(true) {
            let cli = crate::find_codex().ok_or("知时握手成功，但未找到 Codex CLI。")?;
            if configured(&cli, &exe).await? {
                Ok("知时握手成功，本机 Codex 已注册到当前程序。若对话中找不到工具，请完全退出 Codex 并新开本机会话。此检查无法验证正在使用的会话。")
            } else {
                Ok("知时握手成功，但本机 Codex 尚未注册。请点「添加到 Codex」。")
            }
        } else if add_codex {
            register(&exe).await
        } else {
            Ok(reply)
        }
    })
    .await
    .map_err(|_| "连接检查超时，请重新核对配置。")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recognize_only_this_enabled_stdio_server() {
        let exe = Path::new("Sample App/知时.exe");
        let mut data = serde_json::json!({"name":"zhishi","enabled":true,"transport":{"type":"stdio","command":exe,"args":["--notes-mcp"]}});
        let matches = |d: &Value| matches_config(d.to_string().as_bytes(), exe);
        assert!(matches(&data));
        assert!(!matches_config(
            data.to_string().as_bytes(),
            Path::new("other.exe")
        ));
        data["enabled"] = false.into();
        assert!(!matches(&data));
        data["enabled"] = true.into();
        data["transport"]["args"][0] = "--study-mcp".into();
        assert!(!matches(&data));
        assert!(!matches_config(b"not json", exe));
    }
}
