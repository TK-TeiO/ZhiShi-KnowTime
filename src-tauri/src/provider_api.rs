//! Official API credentials never enter the journal or a caller-controlled endpoint.
use super::{data_dir, err, R};
use serde_json::Value;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::Duration,
};
use zeroize::Zeroizing;

#[derive(Clone, Copy)]
pub enum Provider {
    DeepSeek,
    Kimi,
}

impl Provider {
    pub fn resolve(id: &str) -> R<Self> {
        match id {
            "deepseek" => Ok(Self::DeepSeek),
            "kimi" => Ok(Self::Kimi),
            _ => Err("未知的官方问答服务。".into()),
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::DeepSeek => "DeepSeek",
            Self::Kimi => "Kimi",
        }
    }

    pub fn endpoint(self) -> &'static str {
        match self {
            Self::DeepSeek => "https://api.deepseek.com/chat/completions",
            Self::Kimi => "https://api.moonshot.cn/v1/chat/completions",
        }
    }

    fn catalog(self) -> &'static str {
        match self {
            Self::DeepSeek => "https://api.deepseek.com/models",
            Self::Kimi => "https://api.moonshot.cn/v1/models",
        }
    }

    pub fn model(self) -> &'static str {
        match self {
            Self::DeepSeek => "deepseek-flash",
            Self::Kimi => "kimi-k3.2-flash",
        }
    }

    // Only a chat may use the Kimi credential. No path is provided by the webview.
    fn key_name(self, scope: &str) -> R<&'static str> {
        match (self, scope) {
            (Self::DeepSeek, "chat") => Ok("deepseek.dpapi"),
            (Self::DeepSeek, "pet") => Ok("pet-deepseek.dpapi"),
            (Self::Kimi, "chat") => Ok("kimi.dpapi"),
            _ => Err("该服务不支持此用途，请重新选择。".into()),
        }
    }

    fn key_file(self, scope: &str) -> R<PathBuf> {
        Ok(data_dir().map_err(err)?.join(self.key_name(scope)?))
    }

    pub fn auth(self, scope: &str) -> R<Zeroizing<String>> {
        read_key(&self.key_file(scope)?)
    }

    pub fn apply_effort(self, body: &mut Value, scope: &str, effort: Option<&str>) -> R<()> {
        if matches!(self, Self::Kimi) {
            let level = effort.unwrap_or("low");
            if !matches!(level, "low" | "medium" | "high" | "xhigh" | "max") {
                return Err("请重新选择 Kimi 思考强度。".into());
            }
            body["reasoning_effort"] = Value::from(level);
            return Ok(());
        }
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

    pub fn http_error(self, status: u16) -> String {
        let reason = match status {
            401 => "认证失败。请检查 API Key 是否完整或已撤销。",
            402 => "账户可用余额不足，请在开放平台核对。",
            403 => "当前账户无权访问此接口，请检查账户权限和余额。",
            429 => "请求过于频繁或已达额度上限，请稍后再试。",
            500..=599 => "服务暂时不可用，请稍后重试。",
            _ => "请求失败，请检查模型和输入内容。",
        };
        format!("{reason}（{} {status}）", self.name())
    }

    fn check_catalog(self, body: &Value) -> R<()> {
        let list = body.get("data").and_then(Value::as_array).ok_or("无法解析官方模型列表。")?;
        let model = self.model();
        if !list.iter().any(|m| m["id"] == model) {
            return Err(format!("此账号的模型列表未包含 {model}，未更改密钥。"));
        }
        Ok(())
    }
}

fn settings(window: &tauri::WebviewWindow, provider: &str) -> R<Provider> {
    if window.label() != "main" {
        return Err("请在知时主窗口操作。".into());
    }
    Provider::resolve(provider)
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
        fs::read(path).map_err(|_| "请先在对应的服务设置中验证并保存密钥。")?;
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
#[tauri::command]
pub fn provider_status(window: tauri::WebviewWindow, provider: String, scope: String) -> R<bool> {
    let api = settings(&window, &provider)?;
    let path = api.key_file(&scope)?;
    if !path.try_exists().map_err(err)? {
        return Ok(false);
    }
    read_key(&path).map(|_| true)
}
#[tauri::command]
pub async fn verify_provider(window: tauri::WebviewWindow, provider: String, scope: String, key: String) -> R<()> {
    let api = settings(&window, &provider)?;
    let path = api.key_file(&scope)?;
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
        .get(api.catalog())
        .bearer_auth(key)
        .send()
        .await
        .map_err(|_| "无法连接官方接口，未更改密钥。")?;
    if !res.status().is_success() {
        return Err(api.http_error(res.status().as_u16()));
    }
    let body: Value = res.json().await.map_err(|_| "无法读取模型列表。")?;
    api.check_catalog(&body)?;
    if !entered.trim().is_empty() {
        store_key(&path, key)?
    }
    Ok(())
}
#[tauri::command]
pub fn remove_provider(window: tauri::WebviewWindow, provider: String, scope: String) -> R<()> {
    match fs::remove_file(settings(&window, &provider)?.key_file(&scope)?) {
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
        assert_eq!(Provider::DeepSeek.key_name("chat").unwrap(), "deepseek.dpapi");
        assert_ne!(Provider::DeepSeek.key_name("pet").unwrap(), Provider::DeepSeek.key_name("chat").unwrap());
        assert!(Provider::DeepSeek.key_name("").is_err());
        assert!(Provider::DeepSeek.key_name("../other").is_err());
    }
    #[test]
    #[cfg(windows)]
    fn independent_keys() {
        let dir = tempfile::tempdir().unwrap();
        let chat = dir.path().join(Provider::DeepSeek.key_name("chat").unwrap());
        let pet = dir.path().join(Provider::DeepSeek.key_name("pet").unwrap());
        store_key(&chat, "sample-for-chat").unwrap();
        assert!(read_key(&pet).is_err());
        store_key(&pet, "sample-for-pet").unwrap();
        assert_eq!(read_key(&pet).unwrap().as_str(), "sample-for-pet");
        fs::remove_file(pet).unwrap();
        assert_eq!(read_key(&chat).unwrap().as_str(), "sample-for-chat");
    }
    #[test]
    fn chat_effort_is_explicit_and_scoped() {
        let original = serde_json::json!({"model":Provider::DeepSeek.model(),"stream":true});
        let mut body = original.clone();
        Provider::DeepSeek.apply_effort(&mut body, "pet", Some("off")).unwrap();
        Provider::DeepSeek.apply_effort(&mut body, "chat", None).unwrap();
        assert_eq!(body, original);
        assert!(Provider::DeepSeek.apply_effort(&mut body, "chat", Some("unknown")).is_err());
        Provider::DeepSeek.apply_effort(&mut body, "chat", Some("off")).unwrap();
        assert_eq!(body["thinking"]["type"], "disabled");
        assert!(body.get("reasoning_effort").is_none());
        for level in ["low", "high", "max"] {
            let mut body = original.clone();
            Provider::DeepSeek.apply_effort(&mut body, "chat", Some(level)).unwrap();
            assert_eq!(body["thinking"]["type"], "enabled");
            assert_eq!(body["reasoning_effort"], level);
            assert_eq!(body["model"], Provider::DeepSeek.model());
        }
    }
    #[test]
    fn catalog_and_errors() {
        assert!(Provider::DeepSeek.check_catalog(&serde_json::json!({"data":[{"id":"deepseek-flash"}]})).is_ok());
        assert!(Provider::DeepSeek.check_catalog(&serde_json::json!({"data":[]})).is_err());
        assert!(Provider::DeepSeek.http_error(401).contains("认证失败"));
        assert!(Provider::DeepSeek.http_error(402).contains("余额"));
        assert!(validate("abc\ninvalid-secret").is_err());
    }

    #[test]
    fn kimi_is_chat_only_and_pinned_to_its_catalog() {
        let api = Provider::resolve("kimi").unwrap();
        assert_eq!(api.key_name("chat").unwrap(), "kimi.dpapi");
        assert!(api.key_name("pet").is_err());
        assert!(Provider::resolve("api").is_err());
        assert_eq!(api.endpoint(), "https://api.moonshot.cn/v1/chat/completions");
        assert_eq!(api.catalog(), "https://api.moonshot.cn/v1/models");
        let models = serde_json::json!({"data":[{"id":"kimi-k3.2-flash"}]});
        assert!(api.check_catalog(&models).is_ok());
        assert!(Provider::DeepSeek.check_catalog(&models).is_err());
        assert!(api.http_error(401).contains("Kimi"));
    }

    #[test]
    fn kimi_always_thinks_with_its_own_levels() {
        let api = Provider::Kimi;
        let mut body = serde_json::json!({});
        api.apply_effort(&mut body, "chat", None).unwrap();
        assert_eq!(body["reasoning_effort"], "low");
        for level in ["low", "medium", "high", "xhigh", "max"] {
            api.apply_effort(&mut body, "chat", Some(level)).unwrap();
            assert_eq!(body, serde_json::json!({"reasoning_effort":level}));
        }
        for unsupported in ["off", "ultra", ""] {
            assert!(api.apply_effort(&mut body, "chat", Some(unsupported)).is_err());
        }
    }
}
