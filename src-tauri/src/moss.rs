//! English practice and opt-in Chinese companion replies. The webview never chooses a host or receives a stored key.
use super::{data_dir, local_protection::protect, R};
#[path = "moss_pet.rs"]
pub mod pet;
use reqwest::{redirect::Policy, Client, RequestBuilder};
use serde_json::{json, Value};
use std::{
    env, fs,
    io::Write,
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use zeroize::Zeroizing;

const ENV: &str = "MOSSTTS_API_KEY";
const VOICES: &str = "https://api.moss.cn/v1/audio/voices/public?language=en-US&limit=100";
const SPEECH: &str = "https://api.moss.cn/v1/audio/speech";
const FLASH: &str = "moss-tts-2.0-flash-preview";
const PRO: &str = "moss-tts-2.0-pro-preview";
const NO_CONFIG: &str = "请先到「设置 → 桌宠与语音 → MOSS 英语朗读」连接账户。";
const INVALID: &str = "无法读取 MOSS 设置，请重新连接或清除配置。";
const NETWORK: &str = "连接 MOSS 超时或中断，请检查网络后手动重试。";
const CHANGED: &str = "朗读设置已更改，请重新选择。";
static WRITES: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn main_only(window: &tauri::WebviewWindow) -> R<()> {
    if window.label() != "main" {
        return Err("请在知时主窗口朗读。".into());
    }
    Ok(())
}

fn env_key() -> Option<Zeroizing<String>> {
    env::var(ENV)
        .ok()
        .map(Zeroizing::new)
        .filter(|v| !v.trim().is_empty())
}

fn validate_key(key: &str) -> R<()> {
    if !(12..=512).contains(&key.len()) || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("请填写完整的 MOSS API Key，不能包含空格或换行。".into());
    }
    Ok(())
}

pub(super) fn revision() -> String {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos()
        .to_string()
}

fn voice_exists(list: &Value, id: &Value) -> bool {
    id.is_string()
        && list
            .as_array()
            .is_some_and(|rows| rows.iter().any(|v| v["id"] == *id))
}

fn model_allowed(model: &Value) -> bool {
    model == FLASH || model == PRO
}

struct Profile {
    // Empty when the user explicitly chose the process environment.
    key: Zeroizing<String>,
    prefs: Value,
}

impl Profile {
    fn auth(&self) -> R<Zeroizing<String>> {
        let key = if self.key.is_empty() {
            env_key().ok_or("知时没有读到 MOSSTTS_API_KEY，请检查环境变量并重新启动。")?
        } else {
            self.key.clone()
        };
        validate_key(key.trim())?;
        Ok(key)
    }

    fn save(&self, path: &Path) -> R<()> {
        let fail = "未能保存 MOSS 配置，原设置保留。";
        let clear = Zeroizing::new(
            serde_json::to_vec(&(self.key.as_str(), &self.prefs)).map_err(|_| fail)?,
        );
        if clear.len() > 128 * 1024 {
            return Err(fail.into());
        }
        let cipher = protect(&clear, true)?;
        let mut file =
            tempfile::NamedTempFile::new_in(path.parent().ok_or(fail)?).map_err(|_| fail)?;
        file.write_all(&cipher).map_err(|_| fail)?;
        file.as_file().sync_all().map_err(|_| fail)?;
        file.persist(path).map_err(|_| fail)?;
        Ok(())
    }

    fn load(path: &Path) -> R<Option<Self>> {
        let bytes = match fs::read(path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Ok(bytes) if bytes.len() <= 144 * 1024 => bytes,
            _ => return Err(INVALID.into()),
        };
        let clear = Zeroizing::new(protect(&bytes, false).map_err(|_| INVALID)?);
        let (raw, prefs): (String, Value) = serde_json::from_slice(&clear).map_err(|_| INVALID)?;
        let key = Zeroizing::new(raw);
        if !model_allowed(&prefs["model"])
            || !voice_exists(&prefs["voices"], &prefs["voice"])
            || !prefs["auto"].is_boolean()
            || !prefs["rev"].is_string()
        {
            return Err(INVALID.into());
        }
        Ok(Some(Self { key, prefs }))
    }

    fn public(&self) -> Value {
        json!({"source":if self.key.is_empty() {"environment"} else {"local"},
            "voices":self.prefs["voices"], "voice":self.prefs["voice"],
            "model":self.prefs["model"], "auto":self.prefs["auto"], "rev":self.prefs["rev"]})
    }

    fn check_rev(&self, rev: &str) -> R<()> {
        if self.prefs["rev"] != rev {
            return Err(CHANGED.into());
        }
        Ok(())
    }

    fn choose(&mut self, voice: &str, model: &str, auto: bool) -> R<()> {
        if !voice_exists(&self.prefs["voices"], &json!(voice)) || !model_allowed(&json!(model)) {
            return Err("请重新选择 MOSS 音色和模型。".into());
        }
        if self.prefs["voice"] != voice || self.prefs["model"] != model {
            self.prefs["rev"] = json!(revision());
        }
        self.prefs["voice"] = json!(voice);
        self.prefs["model"] = json!(model);
        self.prefs["auto"] = json!(auto);
        Ok(())
    }
}

fn client() -> R<Client> {
    Client::builder()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(50))
        .build()
        .map_err(|_| NETWORK.into())
}

fn http_error(status: u16) -> String {
    let error = match status {
        300..=399 => "已阻止转到其他地址。",
        401 | 403 => "请检查密钥和语音模型权限。",
        402 => "请在 MOSS 控制台核对剩余额度。",
        404 => "音色或模型不可用，请刷新音色或更换模型。",
        429 => "请求过多或额度不足，请稍后重试。",
        500..=599 => "服务暂时不可用，请稍后重试。",
        _ => "未能完成请求，请检查配置或缩短句子。",
    };
    format!("MOSS {status} · {error}")
}

async fn fetch(request: RequestBuilder, key: &str, max: usize) -> R<Vec<u8>> {
    let mut res = request.bearer_auth(key).send().await.map_err(|_| NETWORK)?;
    if !res.status().is_success() {
        return Err(http_error(res.status().as_u16()));
    }
    let mut data = vec![];
    while let Some(chunk) = res.chunk().await.map_err(|_| NETWORK)? {
        if data.len() + chunk.len() > max {
            return Err("MOSS 返回内容过大，已停止。".into());
        }
        data.extend_from_slice(&chunk);
    }
    Ok(data)
}

// Retain only public voice labels, never preview URLs, private voices or response metadata.
fn voices(data: &Value, key: &str) -> R<Value> {
    public_voices(data, key, "en-US")
}
fn public_voices(data: &Value, key: &str, language: &str) -> R<Value> {
    let mut rows = Vec::new();
    let entries = data["data"].as_array().ok_or("MOSS 音色列表格式不符。")?;
    for item in entries.iter().take(100) {
        if item["language"] != language {
            continue;
        }
        let Some(id) = item["id"].as_str().or_else(|| item["voice_id"].as_str()) else {
            continue;
        };
        if id.is_empty()
            || id.len() > 128
            || !id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
            || rows.iter().any(|r: &Value| r["id"] == id)
        {
            continue;
        }
        let name = item["name"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| item["voice_name"].as_str())
            .unwrap_or(id);
        if name.contains(key) || id.contains(key) || name.chars().any(char::is_control) {
            continue;
        }
        let accent = match item["accent"].as_str() {
            _ if language == "zh-CN" => "中文",
            Some("american") => "美式",
            Some("british") => "英式",
            _ => "英语",
        };
        let gender = match item["gender"].as_str() {
            Some("female") => "女声",
            Some("male") => "男声",
            _ => "",
        };
        rows.push(
            json!({"id":id,"name":name.chars().take(100).collect::<String>(),
            "accent":accent,"gender":gender}),
        );
    }
    if rows.is_empty() {
        return Err("没有可用的 MOSS 音色，原设置保留。".into());
    }
    rows.sort_by_key(|v| {
        let name = v["name"].as_str().unwrap_or_default();
        (
            !name.starts_with("Jacqueline - Clear"),
            v["accent"] != "美式",
            v["gender"] != "女声",
            !name.contains("Clear"),
            name.to_lowercase(),
        )
    });
    Ok(Value::Array(rows))
}

async fn connect(stored: Zeroizing<String>, previous: Option<&Value>) -> R<Profile> {
    let mut profile = Profile {
        key: stored,
        prefs: Value::Null,
    };
    let key = profile.auth()?;
    let raw = fetch(client()?.get(VOICES), key.trim(), 3 * 1024 * 1024).await?;
    let data = serde_json::from_slice(&raw).map_err(|_| "无法解析 MOSS 英文音色。")?;
    let list = voices(&data, key.trim())?;
    let prior = previous.unwrap_or(&Value::Null);
    let selected = if voice_exists(&list, &prior["voice"]) {
        &prior["voice"]
    } else {
        &list[0]["id"]
    };
    let model = prior["model"].as_str().unwrap_or(FLASH);
    profile.prefs = json!({"voice":selected,"voices":list,"model":model,
        "auto":prior["auto"] == true,"rev":revision()});
    Ok(profile)
}

#[tauri::command]
pub async fn moss_profile(
    window: tauri::WebviewWindow,
    action: String,
    key: Option<String>,
    voice: Option<String>,
    model: Option<String>,
    auto: Option<bool>,
    rev: Option<String>,
) -> R<Value> {
    main_only(&window)?;
    let _guard = WRITES.lock().await;
    let path = data_dir().map_err(|_| INVALID)?.join("moss-tts.dpapi");
    let profile = match action.as_str() {
        "get" => Profile::load(&path)?,
        "clear" => {
            if let Err(e) = fs::remove_file(&path) {
                if e.kind() != std::io::ErrorKind::NotFound {
                    return Err("清除 MOSS 设置失败。".into());
                }
            }
            None
        }
        "save" | "env" => {
            let stored = if action == "save" {
                let raw = Zeroizing::new(key.unwrap_or_default());
                validate_key(raw.trim())?;
                Zeroizing::new(raw.trim().to_owned())
            } else {
                Zeroizing::new(String::new())
            };
            let profile = connect(stored, None).await?;
            profile.save(&path)?;
            Some(profile)
        }
        "refresh" | "choose" => {
            let mut profile = Profile::load(&path)?.ok_or(NO_CONFIG)?;
            profile.check_rev(rev.as_deref().unwrap_or_default())?;
            if action == "refresh" {
                profile = connect(profile.key, Some(&profile.prefs)).await?;
            } else {
                profile.choose(
                    &voice.ok_or(CHANGED)?,
                    &model.ok_or(CHANGED)?,
                    auto.ok_or(CHANGED)?,
                )?;
            }
            profile.save(&path)?;
            Some(profile)
        }
        _ => return Err("未知朗读设置操作。".into()),
    };
    Ok(json!({"hasEnv":env_key().is_some(),"profile":profile.as_ref().map(Profile::public)}))
}

fn speech_body(profile: &Profile, text: &str, automatic: bool) -> R<Value> {
    if automatic && profile.prefs["auto"] != true {
        return Err(CHANGED.into());
    }
    let text = validate_text(text)?;
    Ok(
        json!({"model":profile.prefs["model"],"voice_id":profile.prefs["voice"],
        "input":text,"language":"English","response_format":"wav","stream":false,"delivery_method":"audio"}),
    )
}

pub(super) fn validate_text(text: &str) -> R<&str> {
    let text = text.trim();
    if !text.bytes().any(|b| b.is_ascii_alphabetic())
        || text.chars().count() > 480
        || text.chars().any(|c| {
            c.is_control() || "<>[]{}@\\\x60".contains(c) || ('\u{3400}'..='\u{9fff}').contains(&c)
        })
    {
        return Err("请用 480 字以内的英文单词或短句试听。".into());
    }
    check_private(text)
}

fn check_private(text: &str) -> R<&str> {
    let lower = text.to_ascii_lowercase();
    if lower.contains("://")
        || lower.contains("www.")
        || [
            "bearer ",
            "api_key=",
            "password=",
            "github_pat_",
            "-----begin ",
        ]
        .iter()
        .any(|w| lower.contains(*w))
        || text
            .split(|c: char| !c.is_ascii_alphanumeric() && !"_+-".contains(c))
            .any(|w| {
                w.len() >= 30
                    || (w.len() >= 12 && w.to_ascii_lowercase().starts_with("sk-"))
                    || (w.len() >= 10 && w.bytes().all(|c| c.is_ascii_digit()))
            })
    {
        return Err("这句话可能含链接、密钥或号码，已暂停云端朗读。".into());
    }
    Ok(text)
}

fn check_audio(data: Vec<u8>) -> R<Vec<u8>> {
    if data.len() <= 44 || !data.starts_with(b"RIFF") || &data[8..12] != b"WAVE" {
        return Err("MOSS 没有返回可播放的 WAV，请检查音色或额度。".into());
    }
    Ok(data)
}

#[tauri::command]
pub async fn read_english(
    window: tauri::WebviewWindow,
    text: String,
    rev: String,
    automatic: bool,
) -> R<tauri::ipc::Response> {
    main_only(&window)?;
    let path = data_dir().map_err(|_| INVALID)?.join("moss-tts.dpapi");
    let profile = Profile::load(&path)?.ok_or(NO_CONFIG)?;
    profile.check_rev(&rev)?;
    let body = speech_body(&profile, &text, automatic)?;
    let key = profile.auth()?;
    if text.contains(key.trim()) {
        return Err("已阻止朗读密钥。".into());
    }
    let wav = fetch(
        client()?.post(SPEECH).json(&body),
        key.trim(),
        8 * 1024 * 1024,
    )
    .await?;
    check_audio(wav).map(tauri::ipc::Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Profile {
        Profile {
            key: Zeroizing::new("local-fixture-only".into()),
            prefs: json!({"voice":"one","model":FLASH,"auto":false,"rev":"test",
                "voices":[{"id":"one"},{"id":"two"}]}),
        }
    }

    #[test]
    fn public_voice_list_ignores_other_languages_urls_and_duplicates() {
        let list = voices(&json!({"data":[
            {"id":"other","language":"zh-CN"},
            {"id":"one","language":"en-US","name":"A","preview":"unused"},
            {"voice_id":"two","language":"en-US","voice_name":"Clear","accent":"american","gender":"female"},
            {"id":"two","language":"en-US"},
            {"id":"http://example.invalid","language":"en-US"},
            {"id":"three","language":"en-US","name":"private-test"}
        ]}),"private-test").unwrap();
        assert_eq!(list.as_array().unwrap().len(), 2);
        assert_eq!(list[0]["id"], "two");
        assert_eq!(list[0]["accent"], "美式");
        assert!(list[1].get("preview").is_none());
        assert!(voices(&json!({"data":[]}), "private-test").is_err());
    }

    #[test]
    fn only_one_english_phrase_is_sent_with_the_public_voice() {
        let mut p = sample();
        let text = "Why does the moon look different every night?";
        assert!(speech_body(&p, text, true).is_err());
        let body = speech_body(&p, text, false).unwrap();
        assert_eq!(
            body,
            json!({"model":FLASH,"voice_id":"one","language":"English",
            "input":text,"stream":false,"response_format":"wav","delivery_method":"audio"})
        );
        assert!(p.choose("unknown", FLASH, true).is_err());
        assert!(p.choose("one", "custom", true).is_err());
        p.choose("two", PRO, true).unwrap();
        assert!(p.check_rev("test").is_err());
        let word = speech_body(&p, "different", true).unwrap();
        assert_eq!(word["voice_id"], "two");
        assert_eq!(word["model"], PRO);
        assert!(!p.public().to_string().contains(p.key.as_str()));
    }

    #[test]
    fn reading_rejects_private_data_and_non_audio_errors() {
        for text in [
            "",
            "中文 answer",
            "reader@localhost",
            "[pause 1s] test",
            "site https://example.org",
            "My password=private",
            "Call 12345678901",
            "first\nsecond",
            &"hello ".repeat(90),
        ] {
            assert!(speech_body(&sample(), text, false).is_err());
        }
        assert!(check_audio(vec![]).is_err());
        assert!(check_audio(br#"{"error":"private-test"}"#.to_vec()).is_err());
        assert!(http_error(302).contains("阻止"));
        assert!(http_error(429).contains("额度"));
        assert!(validate_key("broken\ninvalid").is_err());
    }

    #[test]
    #[cfg(windows)]
    fn moss_credentials_stay_in_their_own_encrypted_file() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("moss-tts.dpapi");
        let p = sample();
        p.save(&file).unwrap();
        assert!(!fs::read(&file)
            .unwrap()
            .windows(p.key.len())
            .any(|v| v == p.key.as_bytes()));
        let restored = Profile::load(&file).unwrap().unwrap();
        assert_eq!(restored.public(), p.public());
        assert_eq!(restored.auth().unwrap().as_str(), p.key.as_str());
        assert!(Profile::load(&root.path().join("dictation.dpapi"))
            .unwrap()
            .is_none());
        fs::write(&file, b"broken").unwrap();
        assert!(Profile::load(&file).is_err());
    }
}
