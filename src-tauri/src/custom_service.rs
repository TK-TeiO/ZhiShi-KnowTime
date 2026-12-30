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
// A credential belongs to one immutable destination. A profile may hold a
// family of model IDs. Each additional model is independently assignable.
// Existing single-model files work untouched. All edits replace one file.
fn account_path(dir: &Path, owner: &str) -> R<PathBuf> {
    if super::provider_api::Provider::resolve(owner).is_ok() {
        return Ok(dir.join(format!("official-{owner}.dpapi")));
    }
    profile_path(dir, owner)
}

fn account(dir: &Path, owner: &str) -> R<Profile> {
    let path = account_path(dir, owner)?;
    if let Ok(api) = super::provider_api::Provider::resolve(owner) {
        if !path.try_exists().map_err(|_| CHANGED)? {
            return Ok(Profile {
                info: json!({"id":owner,"kind":"chat","rev":"","label":"","model":api.model(),
               "endpoint":api.endpoint(),"local":false,"voice":"","auto":false}),
                key: Zeroizing::new(String::new()),
            });
        }
    }
    read(&path, owner)
}

fn models(info: &Value) -> impl Iterator<Item = &Value> {
    info["variants"].as_array().into_iter().flatten()
}
fn visible(info: &Value, model: &Value) -> Value {
    let owner = field(info, "id");
    let rev = field(info, "rev");
    let primary = model["id"] == owner;
    let mut entry = json!({"id":model["id"],"label":model["label"],"kind":info["kind"],
        "endpoint":info["endpoint"],"model":model["model"],"local":info["local"],
        "voice":model["voice"],"auto":model["auto"],"account":owner,
        "rev":if primary {rev.to_string()} else {format!("{owner}:{rev}")}});
    if !model["options"].is_null() {
        entry["options"] = model["options"].clone()
    }
    if !owner.starts_with("svc-") {
        entry["official"] = json!(owner);
        entry["builtin"] = json!(primary);
    }
    entry
}
fn lookup(dir: &Path, id: &str, kind: &str, rev: &str) -> R<(Profile, Value)> {
    let (owner, stamp) = rev.split_once(':').unwrap_or((id, rev));
    let p = account(dir, owner)?;
    if p.info["kind"] != kind
        || p.info["rev"] != stamp
        || (stamp.is_empty() && owner.starts_with("svc-"))
    {
        return Err(CHANGED.into());
    }
    let m = if id == owner {
        &p.info
    } else {
        models(&p.info).find(|m| m["id"] == id).ok_or(CHANGED)?
    };
    let public = visible(&p.info, m);
    if public["rev"] != rev {
        return Err(CHANGED.into());
    }
    Ok((p, public))
}
fn checked(dir: &Path, id: &str, kind: &str, rev: &str) -> R<Profile> {
    let (p, info) = lookup(dir, id, kind, rev)?;
    Ok(Profile { info, key: p.key })
}
pub fn resolve(id: &str, kind: &str, rev: &str) -> R<Profile> {
    let mut p = checked(&directory()?, id, kind, rev)?;
    if let Some(name) = p.info["official"].as_str() {
        let api = super::provider_api::Provider::resolve(name)?;
        if kind != "chat" || p.info["endpoint"] != api.endpoint() {
            return Err(CHANGED.into());
        }
        p.key = api.auth("chat")?;
    }
    Ok(p)
}
pub fn official_options(id: &str) -> R<Value> {
    let dir = directory()?;
    let p = account(&dir, id)?;
    Ok(p.info["options"].clone())
}
fn field<'a>(input: &'a Value, name: &str) -> &'a str {
    input[name].as_str().unwrap_or_default().trim()
}
fn persist(dir: &Path, info: &mut Value, key: &str) -> R<()> {
    let path = account_path(dir, field(info, "id"))?;
    info["rev"] = json!(moss::revision());
    let plain = Zeroizing::new(serde_json::to_vec(&(&info, key)).map_err(|_| SAVE)?);
    let encrypted = protect(&plain, true)?;
    if encrypted.len() > 32768 {
        return Err("当前账户已达到配置大小上限，请先移除不用的模型。".into());
    }
    fs::create_dir_all(dir).map_err(|_| SAVE)?;
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|_| SAVE)?;
    file.write_all(&encrypted).map_err(|_| SAVE)?;
    file.as_file().sync_all().map_err(|_| SAVE)?;
    file.persist(path).map_err(|_| SAVE)?;
    Ok(())
}
fn save(dir: &Path, input: &Value, mut key: Zeroizing<String>) -> R<Value> {
    let id = field(input, "id");
    let from = field(input, "from");
    let kind = field(input, "kind");
    let rev = field(input, "rev");
    let model = field(input, "model");
    let label = field(input, "label");
    let voice = if kind == "tts" {
        field(input, "voice")
    } else {
        ""
    };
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
    if [model, label, voice, endpoint].iter().any(|s| {
        s.split(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_')
            .any(|word| word.starts_with("sk-") && word.len() >= 16)
    }) {
        return Err("请只在密钥栏填写密钥，地址和名称中不能包含密钥。".into());
    }
    if model.is_empty()
        || [model, label, voice]
            .iter()
            .any(|s| s.len() > 256 || s.chars().any(char::is_control))
        || (kind == "asr" && model.contains(super::speech::BOUNDARY))
    {
        return Err("请填写模型名。名称和音色不能过长或包含换行。".into());
    }
    let adding = !from.is_empty();
    let existing = adding || !rev.is_empty() || !id.starts_with("svc-");
    let mut info = if existing {
        let (p, old) = lookup(dir, if adding { from } else { id }, kind, rev)?;
        if old["endpoint"] != url.as_str() || (!adding && old["model"] != model) {
            return Err("更换接口地址或模型时，请保留原配置并另存。".into());
        }
        if adding {
            if profile_path(dir, id)?.exists() || models(&p.info).any(|m| m["id"] == id) {
                return Err(CHANGED.into());
            }
            if models(&p.info).count() >= 63 {
                return Err("该账户最多保留 64 个模型。".into());
            }
            if p.info["model"] == model || models(&p.info).any(|m| m["model"] == model) {
                return Err("此账户已有该模型，请直接选择或编辑。".into());
            }
        }
        if !key.is_empty() && (adding || p.info["id"] != id || !id.starts_with("svc-")) {
            return Err("请在账户的密钥栏更换共用密钥。".into());
        }
        if key.is_empty() {
            key = p.key
        }
        p.info
    } else {
        if profile_path(dir, id)?.exists() {
            return Err(CHANGED.into());
        }
        json!({"id":id,"kind":kind,"endpoint":url.as_str(),"local":local(&url)})
    };
    let owner = field(&info, "id").to_owned();
    let official = super::provider_api::Provider::resolve(&owner).ok();
    if adding && matches!(owner.as_str(), "glm" | "glm-vision") {
        let other = account(dir, if owner == "glm" { "glm-vision" } else { "glm" })?;
        if other.info["model"] == model || models(&other.info).any(|m| m["model"] == model) {
            return Err("该智谱账户已有此模型，请从「管理模型」中选择。".into());
        }
    }
    if (official.is_none() && !local(&url) && key.is_empty())
        || key.len() > 4096
        || !key.bytes().all(|b| b.is_ascii_graphic())
    {
        return Err("请填写该服务的 API 密钥，不能含空格或换行。".into());
    }
    if let Some(api) = official {
        if kind != "chat" || api.endpoint() != url.as_str() || (owner == id && model != api.model())
        {
            return Err(CHANGED.into());
        }
    }
    let opts = super::model_options::validate(&input["options"], kind, official, model)?;
    let name = if label.is_empty() && !(official.is_some() && id == owner) {
        model
    } else {
        label
    };
    let record = json!({"id":id,"model":model,"label":name,"options":opts,
        "voice":voice,"auto":kind=="tts"&&input["auto"]==true});
    if id == owner {
        info.as_object_mut()
            .ok_or(CHANGED)?
            .extend(record.as_object().unwrap().clone());
    } else {
        if info["variants"].is_null() {
            info["variants"] = json!([])
        }
        let children = info["variants"].as_array_mut().ok_or(CHANGED)?;
        if adding {
            children.push(record)
        } else {
            *children.iter_mut().find(|m| m["id"] == id).ok_or(CHANGED)? = record
        }
    }
    if key.len() >= 8 && info.to_string().contains(key.as_str()) {
        return Err("请只在密钥栏填写密钥。".into());
    }
    persist(dir, &mut info, &key)?;
    let saved = if id == owner {
        &info
    } else {
        models(&info).find(|m| m["id"] == id).ok_or(CHANGED)?
    };
    Ok(visible(&info, saved))
}
fn remove(dir: &Path, input: &Value) -> R<()> {
    let id = field(input, "id");
    let (mut p, _) = lookup(dir, id, field(input, "kind"), field(input, "rev"))?;
    if p.info["id"] == id {
        if models(&p.info).next().is_some() {
            return Err("请先移除该账户下其他模型，再移除账户。".into());
        }
        fs::remove_file(profile_path(dir, id)?).map_err(|_| "未能移除服务。".into())
    } else {
        p.info["variants"]
            .as_array_mut()
            .ok_or(CHANGED)?
            .retain(|m| m["id"] != id);
        persist(dir, &mut p.info, &p.key)
    }
}
fn list(dir: &Path) -> R<Value> {
    let mut items = vec![];
    if dir.exists() {
        for entry in fs::read_dir(dir).map_err(|_| CHANGED)?.flatten() {
            let filename = entry.file_name();
            if let Some(stem) = filename.to_str().and_then(|s| s.strip_suffix(".dpapi")) {
                let id = stem.strip_prefix("official-").unwrap_or(stem);
                if let Ok(path) = account_path(dir, id) {
                    if entry.path() != path {
                        continue;
                    }
                    if let Ok(p) = read(&path, id) {
                        items.push(visible(&p.info, &p.info));
                        items.extend(models(&p.info).map(|m| visible(&p.info, m)));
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
        "remove" => remove(&dir, &input)?,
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
    fn one_credential_binds_all_variants_to_one_destination() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        let keep = || Zeroizing::new(String::new());
        let base = save(dir, &input(), Zeroizing::new("first-example-only".into())).unwrap();
        let mut child = base.clone();
        child["from"] = base["id"].clone();
        child["id"] = json!("svc-11112222333344445555666677778888");
        child["model"] = json!("variant");
        let id = field(&child, "id");
        for (k, v) in [
            ("kind", "tts"),
            ("endpoint", "http://localhost:8001/chat"),
            ("model", "my-model:v1"),
        ] {
            let mut bad = child.clone();
            bad[k] = json!(v);
            assert!(save(dir, &bad, keep()).is_err());
        }
        assert!(save(dir, &child, Zeroizing::new("another-example".into())).is_err());
        let saved = save(dir, &child, keep()).unwrap();
        assert!(!list(dir)
            .unwrap()
            .to_string()
            .contains("first-example-only"));
        assert_eq!(fs::read_dir(dir).unwrap().count(), 1);
        let rev = field(&saved, "rev");
        assert_eq!(
            checked(dir, id, "chat", rev).unwrap().key.as_str(),
            "first-example-only"
        );
        assert!(save(dir, &base, keep()).is_err());
        let parent = account(dir, field(&base, "id")).unwrap().info;
        assert!(remove(dir, &parent).is_err());
        save(dir, &parent, Zeroizing::new("new-example-only".into())).unwrap();
        assert!(checked(dir, id, "chat", rev).is_err());
        let profiles = list(dir).unwrap();
        let updated = profiles
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["id"] == id)
            .unwrap();
        assert_eq!(
            checked(dir, id, "chat", field(updated, "rev"))
                .unwrap()
                .key
                .as_str(),
            "new-example-only"
        );
        remove(dir, updated).unwrap();
        assert!(checked(dir, id, "chat", field(updated, "rev")).is_err());
        assert_eq!(list(dir).unwrap().as_array().unwrap().len(), 1);
    }
    #[test]
    #[cfg(windows)]
    fn official_settings_never_accept_replacement_urls_or_credentials() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        let mut prefs = account(dir, "deepseek").unwrap().info;
        prefs["options"] = json!({"effort":"max","stream":false});
        assert!(save(dir, &prefs, Zeroizing::new("not-an-actual-key".into())).is_err());
        let mut saved = save(dir, &prefs, Zeroizing::new(String::new())).unwrap();
        assert_eq!(saved["builtin"], true);
        assert_eq!(saved["options"]["effort"], "max");
        saved["endpoint"] = json!("https://example.org/v1/chat/completions");
        assert!(save(dir, &saved, Zeroizing::new(String::new())).is_err());
        assert!(account(dir, "deepseek").unwrap().key.is_empty());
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
