//! DeepSeek credentials never enter the journal or a caller-controlled endpoint.
use super::{data_dir, err, R};
use serde_json::Value;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::Duration,
};
use zeroize::Zeroizing;

pub const ENDPOINT: &str = "https://api.deepseek.com/chat/completions";
pub const MODEL: &str = "deepseek-flash";
const CATALOG: &str = "https://api.deepseek.com/models";

// Only a foreground knowledge chat can request an override. Other uses keep
// the provider default and never inherit a conversation's settings.
pub fn apply_effort(body: &mut Value, scope: &str, effort: Option<&str>) -> R<()> {
    if scope != "chat" {
        return Ok(());
    }
    match effort {
        None => {}
        Some("off") => body["thinking"] = serde_json::json!({"type":"disabled"}),
        Some(level @ ("low" | "high" | "max")) => {
            body["thinking"] = serde_json::json!({"type":"enabled"});
            body["reasoning_effort"] = Value::from(level);
        }
        Some(_) => return Err("请重新选择 DeepSeek 思考强度。".into()),
    }
    Ok(())
}
// 固定文件名。旧版的密钥只属于知识问答，桌宠没有回退路径。
fn key_name(scope: &str) -> R<&'static str> {
    match scope {
        "chat" => Ok("deepseek.dpapi"),
        "pet" => Ok("pet-deepseek.dpapi"),
        _ => Err("未知的服务用途，请重新选择。".into()),
    }
}
fn key_file(scope: &str) -> R<PathBuf> {
    Ok(data_dir().map_err(err)?.join(key_name(scope)?))
}

fn crypt(bytes: &[u8], protect: bool) -> R<Vec<u8>> {
    if bytes.is_empty() || bytes.len() > 65536 {
        return Err("无效的本地密钥文件，请重新设置。".into());
    }
    super::local_protection::protect(bytes, protect)
}

fn store_key(path: &Path, key: &str) -> R<()> {
    let ciphertext = crypt(key.as_bytes(), true)?;
    let mut tmp =
        tempfile::NamedTempFile::new_in(path.parent().ok_or("未找到密钥目录")?).map_err(err)?;
    tmp.write_all(&ciphertext).map_err(err)?;
    tmp.as_file().sync_all().map_err(err)?;
    tmp.persist(path)
        .map_err(|_| "保存失败，请检查程序目录的写入权限。")?;
    Ok(())
}
fn read_key(path: &Path) -> R<Zeroizing<String>> {
    let sealed =
        fs::read(path).map_err(|_| "请先在对应的服务设置中验证并保存 DeepSeek 密钥。")?;
    let key = String::from_utf8(crypt(&sealed, false)?).map_err(|_| "请重新设置密钥。")?;
    validate(&key)?;
    Ok(Zeroizing::new(key))
}
fn validate(value: &str) -> R<()> {
    if !(12..=512).contains(&value.len()) || !value.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("请输入完整的 API Key，不能包含空格或换行。".into());
    }
    Ok(())
}
pub fn auth(scope: &str) -> R<Zeroizing<String>> {
    read_key(&key_file(scope)?)
}

pub fn http_error(status: u16) -> String {
    match status {
        401 => "认证失败。请从 DeepSeek 开放平台复制完整 API Key，检查是否已撤销。",
        402 => "账户可用余额不足，请在 DeepSeek 开放平台核对。",
        403 => "当前账户无权访问此接口，请检查账户权限。",
        429 => "请求频率过高，请稍后再试。",
        500..=599 => "服务暂时不可用，请稍后重试。",
        _ => "请求失败，请检查模型和输入内容。",
    }
    .to_string()
        + &format!("（DeepSeek {status}）")
}
fn check_catalog(body: &Value) -> R<()> {
    let list = body
        .get("data")
        .and_then(Value::as_array)
        .ok_or("DeepSeek 返回的模型列表无法解析。")?;
    if !list.iter().any(|m| m["id"] == MODEL) {
        return Err(format!("此账号的模型列表未包含 {MODEL}，未更改密钥。"));
    }
    Ok(())
}
#[tauri::command]
pub fn deepseek_status(scope: String) -> R<bool> {
    let path = key_file(&scope)?;
    if !path.try_exists().map_err(err)? {
        return Ok(false);
    }
    read_key(&path).map(|_| true)
}
#[tauri::command]
pub async fn verify_deepseek(scope: String, key: String) -> R<()> {
    let path = key_file(&scope)?;
    let entered = Zeroizing::new(key);
    let previous;
    let key = if entered.trim().is_empty() {
        previous = read_key(&path)?;
        previous.as_str()
    } else {
        entered.trim()
    };
    validate(key)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(err)?;
    let res = client
        .get(CATALOG)
        .bearer_auth(key)
        .send()
        .await
        .map_err(|_| "无法连接 DeepSeek 官方接口，未更改密钥。")?;
    if !res.status().is_success() {
        return Err(http_error(res.status().as_u16()));
    }
    let body: Value = res.json().await.map_err(|_| "无法读取模型列表。")?;
    check_catalog(&body)?;
    if !entered.trim().is_empty() {
        store_key(&path, key)?
    }
    Ok(())
}
#[tauri::command]
pub fn remove_deepseek(scope: String) -> R<()> {
    match fs::remove_file(key_file(&scope)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            Err("无法清除本机保存的密钥。".into())
        }
        _ => Ok(()),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[cfg(windows)]
    fn encrypted_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("key.dpapi");
        let dummy = "local-test-only-credential";
        store_key(&path, dummy).unwrap();
        assert!(!fs::read(&path)
            .unwrap()
            .windows(dummy.len())
            .any(|s| s == dummy.as_bytes()));
        assert_eq!(read_key(&path).unwrap().as_str(), dummy);
        store_key(&path, "updated-test-value").unwrap();
        assert_eq!(read_key(&path).unwrap().as_str(), "updated-test-value");
        fs::write(&path, b"malformed").unwrap();
        assert!(read_key(&path).is_err());
    }
    #[test]
    fn scoped_credentials() {
        assert_eq!(key_name("chat").unwrap(), "deepseek.dpapi");
        assert_ne!(key_name("pet").unwrap(), key_name("chat").unwrap());
        assert!(key_name("").is_err());
        assert!(key_name("../other").is_err());
    }
    #[test]
    #[cfg(windows)]
    fn independent_keys() {
        let dir = tempfile::tempdir().unwrap();
        let chat = dir.path().join(key_name("chat").unwrap());
        let pet = dir.path().join(key_name("pet").unwrap());
        store_key(&chat, "sample-for-chat").unwrap();
        assert!(read_key(&pet).is_err());
        store_key(&pet, "sample-for-pet").unwrap();
        assert_eq!(read_key(&pet).unwrap().as_str(), "sample-for-pet");
        fs::remove_file(pet).unwrap();
        assert_eq!(read_key(&chat).unwrap().as_str(), "sample-for-chat");
    }
    #[test]
    fn chat_effort_is_explicit_and_scoped() {
        let original = serde_json::json!({"model":MODEL,"stream":true});
        let mut body = original.clone();
        apply_effort(&mut body, "pet", Some("off")).unwrap();
        apply_effort(&mut body, "chat", None).unwrap();
        assert_eq!(body, original);
        assert!(apply_effort(&mut body, "chat", Some("unknown")).is_err());
        apply_effort(&mut body, "chat", Some("off")).unwrap();
        assert_eq!(body["thinking"]["type"], "disabled");
        assert!(body.get("reasoning_effort").is_none());
        for level in ["low", "high", "max"] {
            let mut body = original.clone();
            apply_effort(&mut body, "chat", Some(level)).unwrap();
            assert_eq!(body["thinking"]["type"], "enabled");
            assert_eq!(body["reasoning_effort"], level);
            assert_eq!(body["model"], MODEL);
        }
    }
    #[test]
    fn catalog_and_errors() {
        assert!(check_catalog(&serde_json::json!({"data":[{"id":"deepseek-flash"}]})).is_ok());
        assert!(check_catalog(&serde_json::json!({"data":[]})).is_err());
        assert!(http_error(401).contains("认证失败"));
        assert!(http_error(402).contains("余额"));
        assert!(validate("abc\ninvalid-secret").is_err());
    }
}
