//! Reusable profiles for Chat Completions, audio transcriptions and speech.
//! Each destination is immutable. An edit may change its name, voice or credential.
use super::{data_dir, local_protection::protect, moss, R};
use reqwest::{redirect::Policy, Url};
use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use zeroize::Zeroizing;

const CHANGED: &str = "服务已移除或设置已变化，请重新选择。";
const SAVE: &str = "无法保存服务，请检查目录写入权限。";
static CHANGE: Mutex<()> = Mutex::new(());

pub struct Profile {
    pub info: Value,
    pub key: Zeroizing<String>,
}
pub fn local(url: &Url) -> bool {
    matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
}
fn profile_path(dir: &Path, id: &str) -> R<PathBuf> {
    if id.len() != 36
        || !id.starts_with("svc-")
        || !id[4..]
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
    {
        return Err(CHANGED.into());
    }
    Ok(dir.join(format!("{id}.dpapi")))
}
fn directory() -> R<PathBuf> {
    Ok(data_dir().map_err(|_| SAVE)?.join("services"))
}
fn read(path: &Path, id: &str) -> R<Profile> {
    let data = fs::read(path).map_err(|_| CHANGED)?;
    if data.len() > 32768 {
        return Err(CHANGED.into());
    }
    let plain = Zeroizing::new(protect(&data, false)?);
    let (info, key): (Value, String) = serde_json::from_slice(&plain).map_err(|_| CHANGED)?;
    if info["id"] != id {
        return Err(CHANGED.into());
    }
    Ok(Profile {
        info,
        key: Zeroizing::new(key),
    })
}
fn checked(dir: &Path, id: &str, kind: &str, rev: &str) -> R<Profile> {
    let p = read(&profile_path(dir, id)?, id)?;
    if p.info["kind"] != kind || p.info["rev"] != rev || rev.is_empty() {
        return Err(CHANGED.into());
    }
    Ok(p)
}
pub fn resolve(id: &str, kind: &str, rev: &str) -> R<Profile> {
    checked(&directory()?, id, kind, rev)
}
fn field<'a>(input: &'a Value, name: &str) -> &'a str {
    input[name].as_str().unwrap_or_default().trim()
}
fn save(dir: &Path, input: &Value, mut key: Zeroizing<String>) -> R<Value> {
    let id = field(input, "id");
    let path = profile_path(dir, id)?;
    let kind = field(input, "kind");
    if !matches!(kind, "chat" | "asr" | "tts") {
        return Err("请选择服务类型。".into());
    }
    let endpoint = field(input, "endpoint");
    let warning = "请填完整的 HTTPS 接口地址，不能含账号、查询参数或片段。本机可用 HTTP。";
    let url = Url::parse(endpoint).map_err(|_| warning)?;
    if endpoint.len() > 1024
        || url.host_str().is_none()
        || url.query().is_some()
        || url.fragment().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() == "/"
        || !(url.scheme() == "https" || (local(&url) && url.scheme() == "http"))
    {
        return Err(warning.into());
    }
    if input["localOnly"] == true && !local(&url) {
        return Err("本地模型只允许本机回环地址。".into());
    }
    let model = field(input, "model");
    let label = field(input, "label");
    let voice = if kind == "tts" {
        field(input, "voice")
    } else {
        ""
    };
    if model.is_empty()
        || [model, label, voice]
            .iter()
            .any(|s| s.len() > 256 || s.chars().any(char::is_control))
        || (kind == "asr" && model.contains(super::speech::BOUNDARY))
    {
        return Err("请填写模型名。名称和音色不能过长或包含换行。".into());
    }
    let rev = field(input, "rev");
    if !rev.is_empty() {
        let old = checked(dir, id, kind, rev)?;
        if old.info["endpoint"] != url.as_str() || old.info["model"] != model {
            return Err("更换地址或模型请添加新服务。".into());
        }
        if key.is_empty() {
            key = old.key;
        }
    } else if path.exists() {
        return Err(CHANGED.into());
    }
    if (!local(&url) && key.is_empty())
        || key.len() > 4096
        || !key.bytes().all(|b| b.is_ascii_graphic())
    {
        return Err("请填写该服务的 API 密钥，不能含空格或换行。".into());
    }
    if key.len() >= 8
        && [label, model, voice, endpoint]
            .iter()
            .any(|v| v.contains(key.as_str()))
    {
        return Err("请只在密钥栏填写密钥。".into());
    }
    let info = json!({"id":id,"rev":moss::revision(),"kind":kind,"model":model,
        "label":if label.is_empty(){model}else{label},"endpoint":url.as_str(),"local":local(&url),
        "voice":voice,"auto":kind=="tts"&&input["auto"]==true});
    let plain = Zeroizing::new(serde_json::to_vec(&(&info, key.as_str())).map_err(|_| SAVE)?);
    let encrypted = protect(&plain, true)?;
    fs::create_dir_all(dir).map_err(|_| SAVE)?;
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|_| SAVE)?;
    file.write_all(&encrypted).map_err(|_| SAVE)?;
    file.as_file().sync_all().map_err(|_| SAVE)?;
    file.persist(path).map_err(|_| SAVE)?;
    Ok(info)
}
fn list(dir: &Path) -> R<Value> {
    let mut items = vec![];
    if dir.exists() {
        for entry in fs::read_dir(dir).map_err(|_| CHANGED)?.flatten() {
            let filename = entry.file_name();
            if let Some(id) = filename.to_str().and_then(|s| s.strip_suffix(".dpapi")) {
                if let Ok(path) = profile_path(dir, id) {
                    if let Ok(p) = read(&path, id) {
                        items.push(p.info);
                    }
                }
            }
        }
    }
    items.sort_by(|a, b| a["label"].as_str().cmp(&b["label"].as_str()));
    Ok(Value::Array(items))
}

#[tauri::command]
pub fn custom_service(
    window: tauri::WebviewWindow,
    action: String,
    input: Option<Value>,
    key: Option<String>,
) -> R<Value> {
    if window.label() != "main" {
        return Err("请在知时主窗口操作。".into());
    }
    let _guard = CHANGE.lock().map_err(|_| CHANGED)?;
    let dir = directory()?;
    let input = input.unwrap_or_default();
    match action.as_str() {
        "list" => {}
        "save" => {
            save(&dir, &input, Zeroizing::new(key.unwrap_or_default()))?;
        }
        "remove" => {
            let id = field(&input, "id");
            checked(&dir, id, field(&input, "kind"), field(&input, "rev"))?;
            fs::remove_file(profile_path(&dir, id)?).map_err(|_| "未能移除服务。")?;
        }
        _ => return Err("未知的服务操作。".into()),
    }
    list(&dir)
}
#[tauri::command]
pub async fn synthesize_custom(
    window: tauri::WebviewWindow,
    id: String,
    rev: String,
    text: String,
    automatic: bool,
) -> R<tauri::ipc::Response> {
    if window.label() != "main" {
        return Err("请在知时主窗口操作。".into());
    }
    let p = resolve(&id, "tts", &rev)?;
    if automatic && p.info["auto"] != true {
        return Err(CHANGED.into());
    }
    let text = moss::validate_text(&text)?;
    if !p.key.is_empty() && text.contains(p.key.as_str()) {
        return Err("已阻止朗读密钥。".into());
    }
    let mut body = json!({"model":p.info["model"],"input":text,"response_format":"wav"});
    if p.info["voice"] != "" {
        body["voice"] = p.info["voice"].clone();
    }
    let fail = "无法连接语音合成服务，请检查接口地址和模型。";
    let mut builder = reqwest::Client::builder()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(90));
    if p.info["local"] == true {
        builder = builder.no_proxy();
    }
    let mut request = builder
        .build()
        .map_err(|_| fail)?
        .post(field(&p.info, "endpoint"))
        .json(&body);
    if !p.key.is_empty() {
        request = request.bearer_auth(p.key.as_str());
    }
    let mut reply = request.send().await.map_err(|_| fail)?;
    if !reply.status().is_success() {
        return Err(format!(
            "语音合成返回 {}，请检查模型、音色和权限。",
            reply.status().as_u16()
        ));
    }
    let mut audio = vec![];
    while let Some(chunk) = reply.chunk().await.map_err(|_| fail)? {
        if audio.len() + chunk.len() > 8 * 1024 * 1024 {
            return Err("语音过长，请缩短文字。".into());
        }
        audio.extend_from_slice(&chunk);
    }
    if audio.len() <= 44
        || !((audio.starts_with(b"RIFF") && &audio[8..12] == b"WAVE")
            || audio.starts_with(b"ID3")
            || (audio[0] == 255 && audio[1] & 0xe0 == 0xe0))
    {
        return Err("此接口需要直接返回 WAV 或 MP3 音频。".into());
    }
    Ok(tauri::ipc::Response::new(audio))
}
#[cfg(test)]
mod tests {
    use super::*;
    fn input() -> Value {
        json!({"id":"svc-123456789abcdef0123456789abcdef0","model":"my-model:v1","endpoint":"http://127.0.0.1:8000/v1/chat/completions","kind":"chat","localOnly":true})
    }
    #[test]
    fn local_only_and_no_path_injection() {
        let dir = tempfile::tempdir().unwrap();
        let mut value = input();
        for endpoint in [
            "https://example.org/chat",
            "http://127.0.0.1.evil.test/chat",
            "http://user@localhost/chat",
            "http://localhost/chat?token=x",
        ] {
            value["endpoint"] = json!(endpoint);
            assert!(save(dir.path(), &value, Zeroizing::new("test".into())).is_err());
        }
        assert!(profile_path(dir.path(), "../services").is_err());
    }
    #[test]
    #[cfg(windows)]
    fn profiles_bind_kind_revision_and_destination() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        let mut p = save(
            dir,
            &input(),
            Zeroizing::new("test-local-credential".into()),
        )
        .unwrap();
        let id = field(&p, "id").to_owned();
        let rev = field(&p, "rev").to_owned();
        assert!(!list(dir)
            .unwrap()
            .to_string()
            .contains("test-local-credential"));
        assert!(checked(dir, &id, "asr", &rev).is_err());
        let edited = save(dir, &p, Zeroizing::new(String::new())).unwrap();
        assert!(checked(dir, &id, "chat", &rev).is_err());
        assert_eq!(
            checked(dir, &id, "chat", field(&edited, "rev"))
                .unwrap()
                .key
                .as_str(),
            "test-local-credential"
        );
        p = edited;
        p["endpoint"] = json!("http://localhost:8080/chat");
        assert!(save(dir, &p, Zeroizing::new(String::new())).is_err());
    }
}
