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
    Glm,
    GlmVision,
    OpenRouter,
}

impl Provider {
    pub fn resolve(id: &str) -> R<Self> {
        match id {
            "deepseek" => Ok(Self::DeepSeek),
            "kimi" => Ok(Self::Kimi),
            "glm" => Ok(Self::Glm),
            "glm-vision" => Ok(Self::GlmVision),
            "openrouter" => Ok(Self::OpenRouter),
            _ => Err("未知的官方问答服务。".into()),
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::DeepSeek => "DeepSeek",
            Self::Kimi => "Kimi",
            Self::Glm | Self::GlmVision => "智谱",
            Self::OpenRouter => "OpenRouter",
        }
    }

    pub fn endpoint(self) -> &'static str {
        match self {
            Self::DeepSeek => "https://api.deepseek.com/chat/completions",
            Self::Kimi => "https://api.moonshot.cn/v1/chat/completions",
            Self::Glm | Self::GlmVision => "https://open.bigmodel.cn/api/paas/v4/chat/completions",
            Self::OpenRouter => "https://openrouter.ai/api/v1/chat/completions",
        }
    }

    fn catalog(self) -> Option<&'static str> {
        match self {
            Self::DeepSeek => Some("https://api.deepseek.com/models"),
            Self::Kimi => Some("https://api.moonshot.cn/v1/models"),
            Self::Glm | Self::GlmVision => None,
            Self::OpenRouter => Some("https://openrouter.ai/api/v1/models"),
        }
    }

    pub fn model(self) -> &'static str {
        match self {
            Self::DeepSeek => "deepseek-flash",
            Self::Kimi => "kimi-k3.2-flash",
            Self::Glm => "glm-4.7-flash",
            Self::GlmVision => "glm-4.6v-flash",
            Self::OpenRouter => "z-ai/glm-5.3:free",
        }
    }

    pub fn check_input(self, has_image: bool) -> R<()> {
        if has_image && matches!(self, Self::Glm | Self::OpenRouter) {
            return Err("当前模型只接收文字，请切换到看图模型或移除截图。".into());
        }
        Ok(())
    }

    // The two Zhipu models share one credential. No path is provided by the webview.
    fn key_name(self, scope: &str) -> R<&'static str> {
        match (self, scope) {
            (Self::DeepSeek, "chat") => Ok("deepseek.dpapi"),
            (Self::DeepSeek, "pet") => Ok("pet-deepseek.dpapi"),
            (Self::Kimi, "chat") => Ok("kimi.dpapi"),
            (Self::Glm | Self::GlmVision, "chat") => Ok("zhipu.dpapi"),
            (Self::OpenRouter, "chat") => Ok("openrouter.dpapi"),
            _ => Err("该服务不支持此用途，请重新选择。".into()),
        }
    }

    // Sharing only selects a credential. Pet cancellation, effort and fixed hosts
    // still use the original request context.
    pub fn credential_scope(self, scope: &str, shared_deepseek: bool) -> R<&str> {
        self.key_name(scope)?;
        match (self, scope, shared_deepseek) {
            (Self::DeepSeek, "pet", true) => Ok("chat"),
            (_, _, false) => Ok(scope),
            _ => Err("此服务不支持共用该凭据。".into()),
        }
    }

    fn key_file(self, scope: &str) -> R<PathBuf> {
        Ok(data_dir().map_err(err)?.join(self.key_name(scope)?))
    }

    pub fn auth(self, scope: &str) -> R<Zeroizing<String>> {
        read_key(&self.key_file(scope)?)
    }

    pub fn apply_effort(self, body: &mut Value, scope: &str, effort: Option<&str>) -> R<()> {
        self.key_name(scope)?;
        if matches!(self, Self::Glm | Self::GlmVision) {
            let mode = effort.unwrap_or("enabled");
            if !matches!(mode, "enabled" | "disabled") {
                return Err("请重新选择智谱思考模式。".into());
            }
            body["thinking"] = serde_json::json!({"type":mode});
            return Ok(());
        }
        if matches!(self, Self::OpenRouter) {
            let level = effort.unwrap_or("max");
            if !matches!(level, "low" | "high" | "max") {
                return Err("请重新选择 GLM-5.3 思考强度。".into());
            }
            body["reasoning"] = serde_json::json!({"effort":level});
            body["provider"] = serde_json::json!({"max_price":{"prompt":0,"completion":0,"request":0}});
            return Ok(());
        }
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
            404 | 503 if matches!(self, Self::OpenRouter) =>
                "暂时找不到可用的 GLM-5.3 免费线路，未切换到付费模型。",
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
        let entry = list.iter().find(|m| m["id"] == model)
            .ok_or_else(|| format!("模型列表未包含 {model}，未更改密钥。"))?;
        if matches!(self, Self::OpenRouter) {
            let price = &entry["pricing"];
            let free = |v: &Value| v.as_str() == Some("0") || v.as_u64() == Some(0);
            if !free(&price["prompt"]) || !free(&price["completion"])
                || price.get("request").is_some_and(|v| !free(v)) {
                return Err("无法确认 GLM-5.3 免费价格，未更改密钥。".into());
            }
        }
        Ok(())
    }

    async fn probe(self, request: reqwest::RequestBuilder) -> R<Value> {
        let res = request.send().await.map_err(|_| "无法连接官方接口，未更改密钥。")?;
        if !res.status().is_success() {
            return Err(self.http_error(res.status().as_u16()));
        }
        res.json().await.map_err(|_| "无法读取验证结果，未更改密钥。".into())
    }

    async fn verify(self, client: &reqwest::Client, key: &str) -> R<()> {
        let Some(catalog) = self.catalog() else {
            // One explicit, fixed text probe for the shared Zhipu account. No chat context.
            let response = self.probe(client.post(Self::Glm.endpoint()).bearer_auth(key)
                .json(&zhipu_probe())).await?;
            return check_zhipu_probe(&response);
        };
        let request = client.get(catalog);
        let request = if matches!(self, Self::OpenRouter) {
            // Its catalog is public and says nothing about whether the key works.
            let status = self.probe(client.get("https://openrouter.ai/api/v1/key")
                .bearer_auth(key)).await?;
            if !status["data"].is_object() || !status["error"].is_null() {
                return Err("未能验证 OpenRouter 密钥，未更改原配置。".into());
            }
            request
        } else {
            request.bearer_auth(key)
        };
        self.check_catalog(&self.probe(request).await?)
    }
}

fn zhipu_probe() -> Value {
    serde_json::json!({
        "model": Provider::Glm.model(), "stream":false, "max_tokens":16,
        "thinking":{"type":"disabled"},
        "messages":[{"role":"user","content":"仅回复 OK"}]
    })
}

fn check_zhipu_probe(response: &Value) -> R<()> {
    if !response["error"].is_null()
        || !response["choices"][0]["message"]["content"].as_str().is_some_and(|text| !text.trim().is_empty()) {
        return Err("智谱未返回有效的测试回答，未更改密钥。".into());
    }
    Ok(())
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
    api.verify(&client, key).await?;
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
        assert_eq!(Provider::DeepSeek.credential_scope("pet", true).unwrap(), "chat");
        assert_eq!(Provider::DeepSeek.credential_scope("pet", false).unwrap(), "pet");
        assert!(Provider::Kimi.credential_scope("pet", true).is_err());
        assert!(Provider::DeepSeek.credential_scope("chat", true).is_err());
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
        assert_eq!(api.catalog(), Some("https://api.moonshot.cn/v1/models"));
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

    #[test]
    fn glm_routes_share_only_the_zhipu_key() {
        let text = Provider::resolve("glm").unwrap();
        let vision = Provider::resolve("glm-vision").unwrap();
        let router = Provider::resolve("openrouter").unwrap();
        assert_eq!(text.model(), "glm-4.7-flash");
        assert_eq!(vision.model(), "glm-4.6v-flash");
        assert_eq!(text.endpoint(), "https://open.bigmodel.cn/api/paas/v4/chat/completions");
        assert_eq!(text.endpoint(), vision.endpoint());
        assert_eq!(router.endpoint(), "https://openrouter.ai/api/v1/chat/completions");
        assert_eq!(text.key_name("chat").unwrap(), vision.key_name("chat").unwrap());
        for api in [text, vision, router] {
            assert!(api.key_name("pet").is_err());
            assert!(api.key_name("notes").is_err());
            assert!(api.check_input(false).is_ok());
            assert!(api.apply_effort(&mut serde_json::json!({}), "pet", None).is_err());
        }
        for other in [Provider::Kimi, Provider::DeepSeek, text] {
            assert_ne!(router.key_name("chat").unwrap(), other.key_name("chat").unwrap());
        }
        assert!(text.check_input(true).is_err());
        assert!(router.check_input(true).is_err());
        assert!(vision.check_input(true).is_ok());
    }

    #[test]
    fn zhipu_verification_is_limited_to_an_explicit_text_probe() {
        let probe = zhipu_probe();
        assert_eq!(probe["model"], "glm-4.7-flash");
        assert_eq!(probe["messages"], serde_json::json!([{"role":"user","content":"仅回复 OK"}]));
        assert_eq!(probe["thinking"]["type"], "disabled");
        assert_eq!(probe["max_tokens"], 16);
        let mut reply = serde_json::json!({"choices":[{"message":{"content":"OK"}}]});
        assert!(check_zhipu_probe(&reply).is_ok());
        reply["error"] = serde_json::json!({"message":"do not show"});
        assert!(!check_zhipu_probe(&reply).unwrap_err().contains("do not show"));
        assert!(check_zhipu_probe(&serde_json::json!({})).is_err());
    }

    #[test]
    fn glm_efforts_use_service_specific_parameters() {
        for api in [Provider::Glm, Provider::GlmVision] {
            for mode in ["enabled", "disabled"] {
                let mut body = serde_json::json!({});
                api.apply_effort(&mut body, "chat", Some(mode)).unwrap();
                assert_eq!(body, serde_json::json!({"thinking":{"type":mode}}));
            }
            assert!(api.apply_effort(&mut serde_json::json!({}), "chat", Some("max")).is_err());
        }
        let api = Provider::OpenRouter;
        for level in [None, Some("low"), Some("high"), Some("max")] {
            let mut body = serde_json::json!({"model":api.model()});
            api.apply_effort(&mut body, "chat", level).unwrap();
            assert_eq!(body, serde_json::json!({
                "model":"z-ai/glm-5.3:free", "reasoning":{"effort":level.unwrap_or("max")},
                "provider":{"max_price":{"prompt":0,"completion":0,"request":0}}
            }));
        }
        for bad in ["off", "medium", "xhigh", "disabled"] {
            assert!(api.apply_effort(&mut serde_json::json!({}), "chat", Some(bad)).is_err());
        }
    }

    #[test]
    fn openrouter_requires_exact_free_model_and_zero_price() {
        let api = Provider::OpenRouter;
        let mut catalog = serde_json::json!({"data":[{"id":"z-ai/glm-5.3","pricing":{"prompt":"0","completion":"0"}}]});
        assert!(api.check_catalog(&catalog).is_err());
        catalog["data"][0]["id"] = Value::from("z-ai/glm-5.3:free");
        assert!(api.check_catalog(&catalog).is_ok());
        for field in ["prompt", "completion", "request"] {
            let mut priced = catalog.clone();
            priced["data"][0]["pricing"][field] = Value::from("0.01");
            assert!(api.check_catalog(&priced).is_err());
        }
        catalog["data"][0]["pricing"] = Value::Null;
        assert!(api.check_catalog(&catalog).is_err());
        assert!(api.http_error(429).contains("额度"));
    }
}
