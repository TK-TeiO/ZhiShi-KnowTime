//! Only the main window can exchange encrypted libraries or legacy notes with the user's private repository.
use crate::{data_dir, R};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{Client, Response};
use serde_json::{json, Value};
use std::{path::PathBuf, process::Stdio, time::Duration};
use tokio::{io::AsyncWriteExt, process::Command, time::timeout};
use zeroize::Zeroizing;

const LIMIT: usize = 32 * 1024 * 1024;
const ROOT: &str = "zhishi/notes/";
const NETWORK: &str = "无法连接 GitHub，请检查网络。未确认的更改会在下次同步时重新核对。";
const LOGIN: &str = "请用仓库所有者的 GitHub 账号重新登录，然后重试。";
const INSTALL: &str =
    "请安装 Git for Windows，保留 Git Credential Manager 和 PATH 选项，再重启知时。";
const INVALID: &str = "仓库中的笔记目录或 GitHub 响应不完整，已停止本轮同步。";

fn main_only(window: &tauri::Window) -> R<()> {
    if window.label() != "main" {
        return Err("请在主窗口使用同步。".into());
    }
    Ok(())
}
fn name(s: &str) -> bool {
    (1..=100).contains(&s.len())
        && !matches!(s, "." | "..")
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}
fn repository(s: &str) -> R<(&str, &str)> {
    s.split_once('/')
        .filter(|(a, b)| name(a) && name(b) && !a.contains(['.', '_']))
        .ok_or_else(|| "请输入 GitHub 仓库地址或 用户名/仓库名。".into())
}
fn sha(s: &str) -> bool {
    s.len() == 40 && s.bytes().all(|c| c.is_ascii_hexdigit())
}
fn file_id(s: &str) -> bool {
    name(s) && !s.contains('.') && !matches!(s, "__proto__" | "constructor" | "prototype")
}

#[tauri::command]
pub fn github_hint(window: tauri::Window) -> R<String> {
    main_only(&window)?;
    let hint = std::fs::read_to_string(data_dir().map_err(|_| INVALID)?.join("github-repo.txt"))
        .unwrap_or_default();
    let repo = hint.trim();
    Ok(if repository(repo).is_ok() {
        repo.to_owned()
    } else {
        String::new()
    })
}

#[tauri::command]
pub fn github_open(window: tauri::Window, install: bool) -> R<()> {
    main_only(&window)?;
    let url = if install {
        "https://git-scm.com/download/win"
    } else {
        "https://github.com/new"
    };
    std::process::Command::new("explorer.exe")
        .arg(url)
        .spawn()
        .map_err(|_| format!("请在浏览器打开 {url}"))?;
    Ok(())
}

fn manager() -> R<PathBuf> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    for dir in std::env::split_paths(&path).filter(|d| d.is_absolute()) {
        if !dir.join("git.exe").is_file() {
            continue;
        }
        if let Some(root) = dir.parent() {
            for p in [
                root.join("mingw64/bin"),
                root.join("mingw32/bin"),
                dir.clone(),
            ] {
                let exe = p.join("git-credential-manager.exe");
                if exe.is_file() {
                    return Ok(exe);
                }
            }
        }
    }
    Err(INSTALL.into())
}

// No shell, caller-controlled host, log output, or credentials in arguments.
async fn credential(owner: &str, interactive: bool) -> R<Zeroizing<String>> {
    let exe = manager()?;
    let command = || {
        let mut c = Command::new(&exe);
        c.current_dir(exe.parent().unwrap())
            .kill_on_drop(true)
            .stderr(Stdio::null())
            .env("GIT_TERMINAL_PROMPT", "0")
            .env_remove("GCM_TRACE")
            .env_remove("GIT_TRACE");
        #[cfg(windows)]
        c.creation_flags(0x08000000);
        c
    };
    let read = || async {
        let mut child = command()
            .args(["get", "--no-ui"])
            .env("GCM_INTERACTIVE", "never")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .ok()?;
        let mut input = child.stdin.take()?;
        input
            .write_all(format!("protocol=https\nhost=github.com\nusername={owner}\n\n").as_bytes())
            .await
            .ok()?;
        drop(input);
        let output = child.wait_with_output().await.ok()?;
        let buf = Zeroizing::new(output.stdout);
        if !output.status.success() {
            return None;
        }
        std::str::from_utf8(&buf)
            .ok()?
            .lines()
            .find_map(|line| line.strip_prefix("password="))
            .filter(|s| !s.is_empty())
            .map(|s| Zeroizing::new(s.to_owned()))
    };
    if let Some(key) = timeout(Duration::from_secs(15), read())
        .await
        .map_err(|_| LOGIN)?
    {
        return Ok(key);
    }
    if !interactive {
        return Err(LOGIN.into());
    }
    let ok = timeout(
        Duration::from_secs(180),
        command()
            .args(["github", "login", "--browser", "--username", owner])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .status(),
    )
    .await
    .map_err(|_| LOGIN)?
    .map_err(|_| INSTALL)?;
    if !ok.success() {
        return Err(LOGIN.into());
    }
    timeout(Duration::from_secs(15), read())
        .await
        .map_err(|_| LOGIN)?
        .ok_or_else(|| LOGIN.into())
}

fn failure(code: u16) -> String {
    let reason = match code {
        401 => LOGIN,
        403 | 429 => "请检查仓库权限、分支保护及 GitHub 请求限额，稍后再试。",
        404 => "未找到仓库或默认分支，请检查仓库名及登录账号。",
        409 | 422 => "远端版本已变化或分支拒绝写入。下次同步将重新核对，不会强制覆盖。",
        _ => NETWORK,
    };
    format!("{reason}（GitHub {code}）")
}
async fn checked(res: Response) -> R<Response> {
    if !res.status().is_success() {
        return Err(failure(res.status().as_u16()));
    }
    Ok(res)
}
async fn body(res: Response) -> R<Value> {
    checked(res).await?.json().await.map_err(|_| INVALID.into())
}
fn binding(meta: &Value, repo: &str) -> R<Value> {
    if meta["visibility"] != "private" || meta["private"] != true {
        return Err("仅支持私有仓库。请检查 GitHub 仓库的可见性。".into());
    }
    if meta["archived"] != false
        || meta["permissions"]["admin"] != true
        || meta["permissions"]["push"] != true
        || !meta["full_name"]
            .as_str()
            .is_some_and(|n| n.eq_ignore_ascii_case(repo))
    {
        return Err("请使用自己的、未归档且可写的 GitHub 私有仓库。".into());
    }
    let id = meta["id"].as_u64().ok_or(INVALID)?.to_string();
    let branch = meta["default_branch"]
        .as_str()
        .filter(|b| !b.is_empty() && b.split('/').all(name))
        .ok_or("默认分支名暂不支持。")?;
    Ok(json!({"repo":meta["full_name"],"repoId":id,"branch":branch}))
}

struct Api {
    client: Client,
    key: Zeroizing<String>,
    url: String,
    target: Value,
}
impl Api {
    async fn connect(repo: &str, interactive: bool, expected: Option<&Value>) -> R<Self> {
        let (owner, _) = repository(repo)?;
        let key = credential(owner, interactive).await?;
        let client = Client::builder()
            .user_agent("Zhishi-Notes")
            .timeout(Duration::from_secs(75))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| NETWORK)?;
        let url = format!("https://api.github.com/repos/{repo}");
        let meta = body(
            client
                .get(&url)
                .bearer_auth(key.as_str())
                .send()
                .await
                .map_err(|_| NETWORK)?,
        )
        .await?;
        let target = binding(&meta, repo)?;
        if expected.is_some_and(|v| *v != target) {
            return Err("仓库身份或默认分支已变化。请断开连接后重新核对。".into());
        }
        Ok(Self {
            client,
            key,
            url,
            target,
        })
    }
    async fn bound(target: &Value) -> R<Self> {
        Self::connect(target["repo"].as_str().ok_or(INVALID)?, false, Some(target)).await
    }
    fn branch(&self) -> &str {
        self.target["branch"].as_str().unwrap()
    }
    async fn get(&self, path: &str) -> R<Response> {
        self.client
            .get(format!("{}{path}", self.url))
            .bearer_auth(self.key.as_str())
            .send()
            .await
            .map_err(|_| NETWORK.into())
    }
    async fn scan(&self) -> R<Value> {
        let r = self
            .get(&format!("/git/trees/{}?recursive=1", self.branch()))
            .await?;
        // A brand new repository has no Git tree. Confirm this separately.
        if matches!(r.status().as_u16(), 409 | 404)
            && self.get("/commits?per_page=1").await?.status().as_u16() == 409
        {
            return Ok(json!({"files":{},"library":null}));
        }
        let tree = body(r).await?;
        Ok(json!({"files":files(&tree)?,"library":vault_sha(&tree)?}))
    }
}
fn files(tree: &Value) -> R<Value> {
    if tree["truncated"] != false {
        return Err(INVALID.into());
    }
    let mut files = json!({});
    for item in tree["tree"].as_array().ok_or(INVALID)? {
        let path = item["path"].as_str().ok_or(INVALID)?;
        if matches!(path, "zhishi" | "zhishi/notes") && item["type"] != "tree" {
            return Err(INVALID.into());
        }
        let Some(id) = path.strip_prefix(ROOT).and_then(|s| s.strip_suffix(".zsn")) else {
            continue;
        };
        if !file_id(id)
            || item["mode"] != "100644"
            || item["type"] != "blob"
            || !item["sha"].as_str().is_some_and(sha)
            || item["size"].as_u64().is_none_or(|v| v > LIMIT as u64)
            || !files[id].is_null()
        {
            return Err(INVALID.into());
        }
        files[id] = item["sha"].clone();
    }
    Ok(files)
}
#[tauri::command]
pub async fn github_scan(
    window: tauri::Window,
    repo: String,
    interactive: bool,
    expected: Option<Value>,
) -> R<Value> {
    main_only(&window)?;
    let api = Api::connect(&repo, interactive, expected.as_ref()).await?;
    let mut result = api.scan().await?;
    result["target"] = api.target;
    Ok(result)
}
#[tauri::command]
pub async fn github_read(
    window: tauri::Window,
    target: Value,
    hash: String,
    library: Option<bool>,
) -> R<String> {
    main_only(&window)?;
    if !sha(&hash) {
        return Err(INVALID.into());
    }
    let api = Api::bound(&target).await?;
    let mut res = checked(
        api.client
            .get(format!("{}/git/blobs/{hash}", api.url))
            .header("Accept", "application/vnd.github.raw+json")
            .bearer_auth(api.key.as_str())
            .send()
            .await
            .map_err(|_| NETWORK)?,
    )
    .await?;
    let mut data = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| NETWORK)? {
        if data.len() + chunk.len()
            > if library == Some(true) {
                MAX_VAULT
            } else {
                LIMIT
            }
        {
            return Err(INVALID.into());
        }
        data.extend_from_slice(&chunk);
    }
    String::from_utf8(data).map_err(|_| INVALID.into())
}
const VAULT: &str = "zhishi/library-v2.zse";
const MAX_VAULT: usize = 64 * 1024 * 1024;
fn vault_sha(tree: &Value) -> R<Value> {
    let mut result = Value::Null;
    for item in tree["tree"].as_array().ok_or(INVALID)? {
        if item["path"] == VAULT {
            if !result.is_null()
                || item["type"] != "blob"
                || item["mode"] != "100644"
                || !item["sha"].as_str().is_some_and(sha)
                || item["size"]
                    .as_u64()
                    .is_none_or(|n| n == 0 || n > MAX_VAULT as u64)
            {
                return Err("加密资料包格式或大小异常。".into());
            }
            result = item["sha"].clone();
        }
    }
    Ok(result)
}
fn valid_vault(raw: &str) -> bool {
    if raw.len() > MAX_VAULT {
        return false;
    }
    let Ok(v) = serde_json::from_str::<Value>(raw) else {
        return false;
    };
    let base64 = |s: &str| {
        s.bytes()
            .all(|x| x.is_ascii_alphanumeric() || matches!(x, b'+' | b'/' | b'='))
    };
    v.as_object().is_some_and(|m| m.len() == 3)
        && v["format"] == "zhishi-v2"
        && v["iv"].as_str().is_some_and(|s| s.len() == 16 && base64(s))
        && v["cipher"]
            .as_str()
            .is_some_and(|s| s.len() >= 24 && base64(s))
}
#[tauri::command]
pub async fn github_put_library(
    window: tauri::Window,
    target: Value,
    previous: Option<String>,
    raw: String,
) -> R<String> {
    main_only(&window)?;
    if !valid_vault(&raw) || previous.as_deref().is_some_and(|s| !sha(s)) {
        return Err("只能提交加密的知时资料包。".into());
    }
    let api = Api::bound(&target).await?;
    let author = json!({"name":"Zhishi Sync","email":"noreply@localhost"});
    let mut data = json!({"message":"Sync encrypted library","content":STANDARD.encode(raw),"author":author,"committer":author});
    if let Some(hash) = previous {
        data["sha"] = json!(hash);
        data["branch"] = json!(api.branch());
    }
    let res = api
        .client
        .put(format!("{}/contents/{VAULT}", api.url))
        .bearer_auth(api.key.as_str())
        .json(&data)
        .send()
        .await
        .map_err(|_| NETWORK)?;
    if matches!(res.status().as_u16(), 409 | 422) {
        return Err("仓库可能已更新或拒绝写入。请重新同步，不会强制覆盖。".into());
    }
    body(res).await?["content"]["sha"]
        .as_str()
        .filter(|s| sha(s))
        .map(str::to_owned)
        .ok_or_else(|| INVALID.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires a private repository and a Git Credential Manager login"]
    fn inspect_private_repository_read_only() {
        let repo = std::env::var("ZHISHI_TEST_REPO").unwrap();
        tauri::async_runtime::block_on(async {
            let api = Api::connect(&repo, false, None).await.unwrap();
            assert!(api.scan().await.unwrap().is_object());
        });
    }
    #[test]
    fn restricted_names_and_binding() {
        for bad in [
            "https://host/owner/repo",
            "owner/repo/extra",
            "x/..",
            "bad\nhost/a",
            "x/a?key",
            "a/@b",
        ] {
            assert!(repository(bad).is_err());
        }
        let mut m = json!({"full_name":"test/notes","private":true,"visibility":"private","archived":false,"permissions":{"push":true,"admin":true},"id":123,"default_branch":"main"});
        assert!(binding(&m, "test/NOTES").is_ok());
        assert!(binding(&m, "other/notes").is_err());
        m["visibility"] = json!("public");
        assert!(binding(&m, "test/notes").is_err());
        m["visibility"] = json!("private");
        m["permissions"]["push"] = json!(false);
        assert!(binding(&m, "test/notes").is_err());
    }
    #[test]
    fn encrypted_file_has_a_fixed_path_and_schema() {
        let mut tree = json!({"tree":[{"path":VAULT,"mode":"100644","type":"blob","size":99,"sha":"b".repeat(40)}]});
        assert_eq!(vault_sha(&tree).unwrap(), "b".repeat(40));
        tree["tree"][0]["mode"] = json!("120000");
        assert!(vault_sha(&tree).is_err());
        tree["tree"][0]["mode"] = json!("100644");
        tree["tree"][0]["size"] = json!(MAX_VAULT + 1);
        assert!(vault_sha(&tree).is_err());
        let mut sealed = json!({"format":"zhishi-v2","iv":"a".repeat(16),"cipher":"b".repeat(64)});
        assert!(valid_vault(&sealed.to_string()));
        sealed["debug"] = json!("extra");
        assert!(!valid_vault(&sealed.to_string()));
        assert!(!valid_vault(r#"{"format":"zhishi-note"}"#));
    }
    #[test]
    fn reject_partial_trees_and_non_files() {
        let mut tree = json!({"truncated":false,"tree":[{"path":"README.md"},{"path":"zhishi/notes/abc.zsn","mode":"100644","type":"blob","size":30,"sha":"a".repeat(40)}]});
        assert_eq!(files(&tree).unwrap()["abc"], "a".repeat(40));
        tree["truncated"] = json!(true);
        assert!(files(&tree).is_err());
        tree["truncated"] = json!(false);
        tree["tree"][1]["mode"] = json!("120000");
        assert!(files(&tree).is_err());
    }
}
