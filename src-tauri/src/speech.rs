//! One-shot dictation is separate from live companion audio and every chat credential.
use super::{data_dir, local_protection::protect, R};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{redirect::Policy, Url};
use serde_json::{json, Value};
use std::{fs, io::Write, path::Path, time::Duration};
use zeroize::Zeroizing;

fn main_window(window: &tauri::WebviewWindow) -> R<()> {
    if window.label() != "main" {
        return Err("请在知时主窗口操作。".into());
    }
    Ok(())
}

struct Profile {
    url: Url,
    model: String,
    key: Zeroizing<String>,
}
impl Profile {
    fn new(endpoint: &str, model: &str, key: String) -> R<Self> {
        let key = Zeroizing::new(key);
        let warning = "请填完整的 HTTPS 转写接口地址，不能含账号、查询参数或片段。";
        let url = Url::parse(endpoint).map_err(|_| warning)?;
        let local = matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
        if endpoint.len() > 1024
            || !(url.scheme() == "https" || (local && url.scheme() == "http"))
            || url.host_str().is_none()
            || url.query().is_some()
            || url.fragment().is_some()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.path() == "/"
        {
            return Err(warning.into());
        }
        if model.is_empty()
            || model.len() > 160
            || !model
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-._/:".contains(&b))
        {
            return Err("请填写语音模型名，不能有空格或换行。".into());
        }
        if (!local && key.is_empty())
            || key.len() > 1024
            || !key.bytes().all(|b| b.is_ascii_graphic())
        {
            return Err("请填写专用的语音密钥，不含空格或换行。".into());
        }
        Ok(Self {
            url,
            model: model.into(),
            key,
        })
    }
    fn public(&self) -> Value {
        json!({"endpoint":self.url.as_str(), "model":self.model})
    }
    fn save(&self, path: &Path) -> R<()> {
        let error = "语音配置未保存，请检查目录写入权限。";
        let bytes = Zeroizing::new(
            serde_json::to_vec(&(self.url.as_str(), &self.model, self.key.as_str()))
                .map_err(|_| error)?,
        );
        let encrypted = protect(&bytes, true)?;
        let mut file =
            tempfile::NamedTempFile::new_in(path.parent().ok_or(error)?).map_err(|_| error)?;
        file.write_all(&encrypted).map_err(|_| error)?;
        file.as_file().sync_all().map_err(|_| error)?;
        file.persist(path).map_err(|_| error)?;
        Ok(())
    }
    fn load(path: &Path) -> R<Option<Self>> {
        let error = "无法读取语音配置，请重新设置或切回本机。";
        let bytes = match fs::read(path) {
            Ok(b) if b.len() <= 16384 => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            _ => return Err(error.into()),
        };
        let clear = Zeroizing::new(protect(&bytes, false)?);
        let (url, model, key): (String, String, String) =
            serde_json::from_slice(&clear).map_err(|_| error)?;
        Self::new(&url, &model, key).map(Some)
    }
}

#[tauri::command]
pub fn speech_profile(
    window: tauri::WebviewWindow,
    action: String,
    endpoint: Option<String>,
    model: Option<String>,
    key: Option<String>,
) -> R<Value> {
    main_window(&window)?;
    let path = data_dir()
        .map_err(|_| "未找到语音配置目录。")?
        .join("dictation.dpapi");
    let config = match action.as_str() {
        "get" => Profile::load(&path)?,
        "save" => {
            let p = Profile::new(
                &endpoint.unwrap_or_default(),
                &model.unwrap_or_default(),
                key.unwrap_or_default(),
            )?;
            p.save(&path)?;
            Some(p)
        }
        "clear" => {
            if let Err(e) = fs::remove_file(path) {
                if e.kind() != std::io::ErrorKind::NotFound {
                    return Err("未能清除语音配置。".into());
                }
            }
            None
        }
        _ => return Err("未知的语音设置操作。".into()),
    };
    Ok(config.map(|p| p.public()).unwrap_or(Value::Null))
}

// Mono PCM16 at 16 kHz. Only this bounded clip and the model name enter the request.
const BOUNDARY: &str = "zhishi-clip-9c1f3ff07bf54d3e9b54";
fn upload(pcm: &[u8], model: &str) -> R<Vec<u8>> {
    if !(3200..=512000).contains(&pcm.len())
        || pcm.len() % 2 != 0
        || pcm
            .windows(BOUNDARY.len())
            .any(|s| s == BOUNDARY.as_bytes())
    {
        return Err("录音无效，请在 15 秒内说完一句。".into());
    }
    let mut data=format!("--{BOUNDARY}\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n{model}\r\n--{BOUNDARY}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"clip.wav\"\r\nContent-Type: audio/wav\r\n\r\nRIFF").into_bytes();
    data.extend_from_slice(&(pcm.len() as u32 + 36).to_le_bytes());
    data.extend_from_slice(b"WAVEfmt ");
    for n in [16u32, 0x00010001, 16000, 32000, 0x00100002] {
        data.extend_from_slice(&n.to_le_bytes());
    }
    data.extend_from_slice(b"data");
    data.extend_from_slice(&(pcm.len() as u32).to_le_bytes());
    data.extend_from_slice(pcm);
    data.extend_from_slice(format!("\r\n--{BOUNDARY}--\r\n").as_bytes());
    Ok(data)
}

async fn recognize(p: Profile, pcm: &[u8]) -> R<String> {
    let fail = "无法连接语音服务，请检查地址和网络。";
    let client = reqwest::Client::builder()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|_| fail)?;
    let mut request = client
        .post(p.url)
        .header(
            "Content-Type",
            format!("multipart/form-data; boundary={BOUNDARY}"),
        )
        .body(upload(pcm, &p.model)?);
    if !p.key.is_empty() {
        request = request.bearer_auth(p.key.as_str());
    }
    let mut reply = request.send().await.map_err(|_| fail)?;
    if !reply.status().is_success() {
        let status = reply.status().as_u16();
        let tip = match status {
            300..=399 => "服务要求重定向，已停止。请直接填写最终地址。",
            401 | 403 => "请检查语音密钥及模型权限。",
            429 => "请稍后重试或检查语音额度。",
            _ => "请检查转写接口和模型名。",
        };
        return Err(format!("语音服务返回 {status}。{tip}"));
    }
    let mut data = Vec::new();
    while let Some(chunk) = reply.chunk().await.map_err(|_| fail)? {
        if data.len() + chunk.len() > 128 * 1024 {
            return Err("转写结果过大。".into());
        }
        data.extend_from_slice(&chunk);
    }
    let bad = "没有读到文字，请检查接口是否返回含 text 的 JSON。";
    let result: Value = serde_json::from_slice(&data).map_err(|_| bad)?;
    let text = result["text"].as_str().ok_or(bad)?.trim();
    if text.is_empty() || text.len() > 16384 || (!p.key.is_empty() && text.contains(p.key.as_str()))
    {
        return Err("未识别到有效语句，请重试。".into());
    }
    Ok(text.to_owned())
}

#[tauri::command]
pub async fn transcribe_clip(
    window: tauri::WebviewWindow,
    endpoint: String,
    model: String,
    pcm: String,
) -> R<String> {
    main_window(&window)?;
    if pcm.len() > 683000 {
        return Err("录音过长。".into());
    }
    let path = data_dir()
        .map_err(|_| "未找到语音配置目录。")?
        .join("dictation.dpapi");
    let profile = Profile::load(&path)?
        .filter(|p| p.url.as_str() == endpoint && p.model == model)
        .ok_or("语音配置已变化，请重新确认。")?;
    let bytes = STANDARD.decode(pcm).map_err(|_| "无效的录音。")?;
    recognize(profile, &bytes).await
}

// WebView2 can expose zero speechSynthesis voices even with Windows voice packs.
// Plain text only, never SSML. Return a WAV so the webview can stop or repeat it.
#[cfg(windows)]
fn english_wav(text: &str) -> R<Vec<u8>> {
    use windows::{
        core::HSTRING, Media::SpeechSynthesis::SpeechSynthesizer, Storage::Streams::DataReader,
    };
    let missing = "请在 Windows 的「时间和语言 → 语音」中添加英语声音。";
    let fail = "Windows 英文朗读未完成，请稍后重试。";
    let voices = SpeechSynthesizer::AllVoices().map_err(|_| missing)?;
    let voice = voices
        .into_iter()
        .filter_map(|v| {
            let language = v.Language().ok()?.to_string().to_lowercase();
            if !language.starts_with("en-") {
                return None;
            }
            let zira = v
                .DisplayName()
                .is_ok_and(|n| n.to_string().contains("Zira"));
            Some(((language == "en-us", zira), v))
        })
        .max_by_key(|(priority, _)| *priority)
        .ok_or(missing)?
        .1;
    let synth = SpeechSynthesizer::new().map_err(|_| fail)?;
    synth.SetVoice(&voice).map_err(|_| fail)?;
    let wav = synth
        .SynthesizeTextToStreamAsync(&HSTRING::from(text))
        .and_then(|job| job.join())
        .map_err(|_| fail)?;
    let size = wav.Size().map_err(|_| fail)?;
    if !(44..=8 * 1024 * 1024).contains(&size) {
        return Err("示范太长，请分句播放。".into());
    }
    let input = wav.GetInputStreamAt(0).map_err(|_| fail)?;
    let reader = DataReader::CreateDataReader(&input).map_err(|_| fail)?;
    let loaded = reader
        .LoadAsync(size as u32)
        .and_then(|op| op.join())
        .map_err(|_| fail)?;
    if loaded as u64 != size {
        return Err(fail.into());
    }
    let mut bytes = vec![0; size as usize];
    reader.ReadBytes(&mut bytes).map_err(|_| fail)?;
    Ok(bytes)
}

#[tauri::command]
pub async fn read_english(window: tauri::WebviewWindow, text: String) -> R<tauri::ipc::Response> {
    main_window(&window)?;
    if !text.contains(|c: char| c.is_ascii_alphabetic()) || text.chars().count() > 480 {
        return Err("请提供 480 字以内的英文短句。".into());
    }
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || english_wav(&text))
        .await
        .map_err(|_| "Windows 英文语音不可用。")?
        .map(tauri::ipc::Response::new);
    #[cfg(not(windows))]
    Err("本机示范朗读仅支持 Windows。".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dictation_is_bound_to_its_own_service() {
        for url in [
            "http://example.org/asr",
            "https://example.org/v1?q=private",
            "https://u:p@example.org/a",
            "file:///v1",
            "https://example.org/",
        ] {
            assert!(Profile::new(url, "asr", "fake".into()).is_err());
        }
        let url = "https://example.org/v1/audio/transcriptions";
        assert!(Profile::new(url, "bad\r\nmodel", "fake".into()).is_err());
        assert!(Profile::new(url, "asr", "".into()).is_err());
        let p = Profile::new(url, "voice/asr", "fake".into()).unwrap();
        assert_eq!(p.public(), json!({"endpoint":url,"model":"voice/asr"}));
        assert!(Profile::new("http://127.0.0.1:9191/asr", "model", "".into()).is_ok());
    }
    #[test]
    fn wav_has_bounded_mono_samples() {
        assert!(upload(&[0; 3201], "voice").is_err());
        assert!(upload(&vec![0; 512002], "voice").is_err());
        let samples = vec![42; 16000];
        let data = upload(&samples, "voice").unwrap();
        let i = data.windows(4).position(|s| s == b"RIFF").unwrap();
        let wav = &data[i..];
        assert_eq!(&wav[8..16], b"WAVEfmt ");
        assert_eq!(&wav[20..24], &[1, 0, 1, 0]);
        assert_eq!(&wav[24..28], &16000u32.to_le_bytes());
        assert_eq!(&wav[32..36], &[2, 0, 16, 0]);
        assert_eq!(&wav[40..44], &16000u32.to_le_bytes());
        assert_eq!(&wav[44..44 + samples.len()], &samples);
    }
}
