//! Session-only Chinese voices. A new connection or profile change invalidates the selection.
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::sync::Mutex;
use tauri::ipc::Channel;
const ZH: &str =
    "https://api.moss.cn/v1/audio/voices/public?language=zh-CN&accent=standard-mandarin&limit=100";
const LIMIT: usize = 6 * 1024 * 1024;
const STOP: &str = "已停止语音回复。";
static CATALOG: Mutex<Option<(String, Value)>> = Mutex::new(None);

fn profile() -> R<Profile> {
    Profile::load(&data_dir().map_err(|_| INVALID)?.join("moss-tts.dpapi"))?
        .ok_or_else(|| "请在设置的 AI 服务中心连接 MOSS 账户。".to_string())
}

#[tauri::command]
pub async fn pet_moss_voices(window: tauri::WebviewWindow) -> R<Value> {
    main_only(&window)?;
    let p = profile()?;
    let key = p.auth()?;
    let rev = p.prefs["rev"].as_str().ok_or(INVALID)?.to_owned();
    let bytes = fetch(client()?.get(ZH), key.trim(), 3 * 1024 * 1024).await?;
    let rows = public_voices(
        &serde_json::from_slice(&bytes).map_err(|_| INVALID)?,
        key.trim(),
        "zh-CN",
    )?;
    profile()?.check_rev(&rev)?;
    *CATALOG.lock().map_err(|_| INVALID)? = Some((rev.clone(), rows.clone()));
    Ok(json!({"rev":rev,"voices":rows}))
}

fn body(text: &str, voice: &str, stream: bool) -> R<Value> {
    let t = text.trim();
    if t.is_empty()
        || t.chars().count() > 96
        || t.chars()
            .any(|c| c.is_control() || "[]{}<>【】@\\\x60".contains(c))
        || [
            "密码",
            "密钥",
            "口令",
            "验证码",
            "账号",
            "身份证",
            "电话",
            "银行卡",
            "住址",
            "邮箱",
            "私信",
        ]
        .iter()
        .any(|w| t.contains(w))
    {
        return Err("回答过长或含敏感信息，保留文字。".into());
    }
    check_private(t)?;
    let mut request =
        json!({"model":FLASH,"input":t,"voice_id":voice,"language":"Chinese","stream":stream});
    if stream {
        request["response_format"] = json!("pcm");
        request["stream_format"] = json!("audio");
    } else {
        request["response_format"] = json!("wav");
    }
    Ok(request)
}

fn rate(headers: &reqwest::header::HeaderMap) -> R<u32> {
    let get = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
    let content = get("content-type").unwrap_or("");
    let hz = [
        "x-audio-sample-rate",
        "x-sample-rate",
        "x-pcm-sample-rate",
        "x-audio-sample-rate-hz",
    ]
    .iter()
    .find_map(|k| get(k))
    .or_else(|| {
        content
            .split(';')
            .map(str::trim)
            .find_map(|s| s.strip_prefix("rate="))
    });
    if content.contains("json")
        || content.contains("text/")
        || get("x-audio-channels").is_some_and(|c| c != "1")
        || get("x-audio-bits-per-sample").is_some_and(|b| b != "16")
    {
        return Err("音频格式不支持，请切换到整句模式。".into());
    }
    hz.and_then(|h| h.parse().ok())
        .filter(|h| matches!(h, 16000 | 22050 | 24000 | 32000 | 44100 | 48000))
        .ok_or_else(|| "无法确认采样率，请切换到整句模式。".into())
}

async fn deliver(
    request: RequestBuilder,
    key: &str,
    stream: bool,
    progress: Channel<Value>,
) -> R<String> {
    if !stream {
        let wav = check_audio(fetch(request, key, LIMIT).await?)?;
        return Ok(STANDARD.encode(wav));
    }
    let mut res = request.bearer_auth(key).send().await.map_err(|_| NETWORK)?;
    if !res.status().is_success() {
        return Err(http_error(res.status().as_u16()));
    }
    let hz = rate(res.headers())?;
    let mut pending = Vec::new();
    let mut total = 0;
    while let Some(bytes) = res.chunk().await.map_err(|_| NETWORK)? {
        total += bytes.len();
        if total > LIMIT {
            return Err("语音过长，已停止。".into());
        }
        pending.extend_from_slice(&bytes);
        if pending.len() >= 2048 {
            let n = pending.len() & !1;
            progress
                .send(json!({"hz":hz,"pcm":STANDARD.encode(&pending[..n])}))
                .map_err(|_| STOP)?;
            pending.drain(..n);
        }
    }
    if total == 0 || total % 2 != 0 {
        return Err("语音流不完整。".into());
    }
    if !pending.is_empty() {
        progress
            .send(json!({"hz":hz,"pcm":STANDARD.encode(pending)}))
            .map_err(|_| STOP)?;
    }
    progress.send(json!({"done":true})).map_err(|_| STOP)?;
    Ok(String::new())
}

#[tauri::command]
pub async fn pet_moss_reply(
    window: tauri::WebviewWindow,
    rev: String,
    voice: String,
    text: String,
    stream: bool,
    progress: Channel<Value>,
) -> R<String> {
    main_only(&window)?;
    let p = profile()?;
    p.check_rev(&rev)?;
    {
        let catalog = CATALOG.lock().map_err(|_| INVALID)?;
        if !catalog
            .as_ref()
            .is_some_and(|(r, list)| r == &rev && voice_exists(list, &json!(voice)))
        {
            return Err("请重新选择中文音色。".into());
        }
    }
    let key = p.auth()?;
    if text.contains(key.trim()) {
        return Err(INVALID.into());
    }
    let request = client()?
        .post(SPEECH)
        .timeout(Duration::from_secs(18))
        .json(&body(&text, &voice, stream)?);
    let channel = progress.clone();
    let turn = crate::codex_reply::Request::pet(progress.id(), move |stage| {
        let _ = channel.send(json!({"stage":stage}));
    })?;
    turn.api(deliver(request, key.trim(), stream, progress))
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn chinese_only_and_no_private_payload() {
        let list=public_voices(&json!({"data":[{"id":"abc","language":"zh-CN","name":"测试","url":"private"},{"id":"two","language":"en-US"}]}),"fixture-key","zh-CN").unwrap();
        assert_eq!(list.as_array().unwrap().len(), 1);
        assert!(list[0].get("url").is_none());
        assert_eq!(
            body("守住了！", "abc", true).unwrap(),
            json!({"voice_id":"abc","language":"Chinese","input":"守住了！","model":FLASH,"stream":true,"stream_format":"audio","response_format":"pcm"})
        );
        assert_eq!(
            body("这波稳了", "abc", false).unwrap()["response_format"],
            "wav"
        );
        for s in [
            "[记下]",
            "【记忆】隐藏",
            "验证码",
            "http://example.org",
            "12345678901",
            &"句".repeat(97),
        ] {
            assert!(body(s, "abc", true).is_err());
        }
    }
    #[test]
    fn reject_unknown_stream() {
        let mut headers = reqwest::header::HeaderMap::new();
        assert!(rate(&headers).is_err());
        headers.insert("x-audio-sample-rate", "24000".parse().unwrap());
        assert_eq!(rate(&headers).unwrap(), 24000);
        headers.insert("x-audio-channels", "2".parse().unwrap());
        assert!(rate(&headers).is_err());
    }
}
