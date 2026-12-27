//! Windows 本地语音。设备和回放由前端持有，模型只接收内存中的单声道采样或文字。
use crate::R;
use base64::Engine;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sherpa_onnx::{
    GenerationConfig, OfflineQwen3ASRModelConfig, OfflineRecognizer, OfflineRecognizerConfig,
    OfflineTts, OfflineTtsConfig, OfflineTtsKokoroModelConfig,
};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};

const ASR: &str = "Qwen3-ASR";
const TTS: &str = "Kokoro";
const RUNTIME: &[(&str, &str)] = &[
    (
        "onnxruntime.dll",
        "7f66f939a881baf4f46a2216496798edf4a1429878b646d12674aa62f27d8a25",
    ),
    (
        "onnxruntime_providers_shared.dll",
        "551d0e1fe4c227d8542314ba718d52f4379e0c7bfe729a37c59833a884e27b4d",
    ),
    (
        "sherpa-onnx-c-api.dll",
        "31e8f5556639c8688dee865499f7684f40751bf4b7ffbc506bfdd5d1181991e4",
    ),
];

// 固定官方 x64 CPU 包。只从程序自己的语音目录和系统目录解析依赖。
fn runtime() -> R<()> {
    use windows::{
        core::HSTRING,
        Win32::System::LibraryLoader::{
            LoadLibraryExW, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR, LOAD_LIBRARY_SEARCH_SYSTEM32,
        },
    };
    static LOADED: Mutex<bool> = Mutex::new(false);
    let mut loaded = LOADED.lock().map_err(|_| "请重启知时再使用语音。")?;
    if *loaded {
        return Ok(());
    }
    let dir = models()?.join("runtime");
    for (name, expected) in RUNTIME {
        let data = std::fs::read(dir.join(name))
            .map_err(|_| "语音运行库缺失，请补全程序旁的「语音模型」文件夹。")?;
        let hash: String = Sha256::digest(data)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        if hash != *expected {
            return Err("语音运行库与版本不匹配，请重新安装语音包。".into());
        }
    }
    let path = HSTRING::from(dir.join("sherpa-onnx-c-api.dll").as_os_str());
    // 延迟导入表会持有过程地址，模块随进程退出释放。
    unsafe {
        LoadLibraryExW(
            &path,
            None,
            LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32,
        )
        .map_err(|_| "本地语音运行库无法加载，请检查 Windows x64 语音包。")?;
    }
    *loaded = true;
    Ok(())
}
const QWEN_FILES: &[&str] = &[
    "conv_frontend.onnx",
    "encoder.int8.onnx",
    "decoder.int8.onnx",
    "tokenizer/merges.txt",
    "tokenizer/vocab.json",
    "tokenizer/tokenizer_config.json",
];
const KOKORO_FILES: &[&str] = &[
    "model.int8.onnx",
    "voices.bin",
    "tokens.txt",
    "lexicon-zh.txt",
    "lexicon-us-en.txt",
];

fn models() -> R<PathBuf> {
    #[cfg(test)]
    if let Some(root) = std::env::var_os("ZHISHI_TEST_MODELS") {
        return Ok(PathBuf::from(root));
    }
    Ok(std::env::current_exe()
        .map_err(|_| "无法定位本机语音模型")?
        .with_file_name("语音模型"))
}

fn check(root: &Path, name: &str, files: &[&str]) -> R<PathBuf> {
    let dir = root.join(name);
    if files.iter().all(|f| {
        dir.join(f)
            .metadata()
            .is_ok_and(|m| m.is_file() && m.len() > 0)
    }) {
        Ok(dir)
    } else {
        Err(format!(
            "缺少 {name} 文件，请检查程序旁的「语音模型」文件夹。"
        ))
    }
}

pub fn status() -> Value {
    let root = models();
    let ready = root.as_ref().is_ok_and(|r| {
        RUNTIME
            .iter()
            .all(|(name, _)| r.join("runtime").join(name).is_file())
    });
    json!({
        "asr":ready && root.as_ref().is_ok_and(|r| check(r,ASR,QWEN_FILES).is_ok()),
        "tts":ready && root.as_ref().is_ok_and(|r| check(r,TTS,KOKORO_FILES).is_ok())
    })
}

fn file(dir: &Path, name: &str) -> String {
    dir.join(name).to_string_lossy().into_owned()
}

// 每个模型独立串行使用，避免重复加载。最后一轮结束后限时释放模型内存。
struct Model<T>(Mutex<Option<(T, Instant)>>);
impl<T: Send + 'static> Model<T> {
    const fn new() -> Self {
        Self(Mutex::new(None))
    }

    fn run<B>(&'static self, load: fn() -> R<T>, run: impl FnOnce(&T) -> R<B>) -> R<B> {
        let mut guard = self.0.lock().map_err(|_| "本机语音异常，请重启知时。")?;
        if guard.is_none() {
            let model = load()?;
            std::thread::Builder::new()
                .spawn(move || {
                    let idle = Duration::from_secs(120);
                    let mut delay = idle;
                    loop {
                        std::thread::sleep(delay);
                        let Ok(mut guard) = self.0.lock() else { return };
                        let Some((_, last)) = guard.as_ref() else {
                            return;
                        };
                        delay = idle.saturating_sub(last.elapsed());
                        if delay.is_zero() {
                            *guard = None;
                            return;
                        }
                    }
                })
                .map_err(|_| "无法启动本机语音工作线程")?;
            *guard = Some((model, Instant::now()));
        }
        let (model, used) = guard.as_mut().unwrap();
        let result = run(model);
        *used = Instant::now();
        result
    }
}

static RECOGNIZER: Model<OfflineRecognizer> = Model::new();
static READER: Model<OfflineTts> = Model::new();

fn load_asr() -> R<OfflineRecognizer> {
    let dir = check(&models()?, ASR, QWEN_FILES)?;
    runtime()?;
    let mut config = OfflineRecognizerConfig::default();
    let model = &mut config.model_config;
    model.qwen3_asr = OfflineQwen3ASRModelConfig {
        conv_frontend: Some(file(&dir, "conv_frontend.onnx")),
        encoder: Some(file(&dir, "encoder.int8.onnx")),
        decoder: Some(file(&dir, "decoder.int8.onnx")),
        tokenizer: Some(file(&dir, "tokenizer")),
        ..Default::default()
    };
    model.tokens = Some(String::new());
    model.provider = Some("cpu".into());
    model.num_threads = 4;
    OfflineRecognizer::create(&config)
        .ok_or_else(|| "千问本机识别加载失败，请检查模型文件和可用内存。".into())
}

fn load_tts() -> R<OfflineTts> {
    let dir = check(&models()?, TTS, KOKORO_FILES)?;
    runtime()?;
    let mut config = OfflineTtsConfig::default();
    config.model.kokoro = OfflineTtsKokoroModelConfig {
        model: Some(file(&dir, "model.int8.onnx")),
        voices: Some(file(&dir, "voices.bin")),
        tokens: Some(file(&dir, "tokens.txt")),
        lexicon: Some(
            [
                file(&dir, "lexicon-zh.txt"),
                file(&dir, "lexicon-us-en.txt"),
            ]
            .join(","),
        ),
        ..Default::default()
    };
    config.model.provider = Some("cpu".into());
    config.model.num_threads = 3;
    config.max_num_sentences = 1;
    config.silence_scale = 0.25;
    // 可选 FST 组件不支持 Windows 中文路径。基础数字读法在朗读前处理。
    OfflineTts::create(&config)
        .filter(|tts| tts.num_speakers() == 103 && tts.sample_rate() == 24000)
        .ok_or_else(|| "Kokoro 中文音色包加载失败，请检查模型版本。".into())
}

pub fn transcribe(pcm: &[u8]) -> R<String> {
    let samples: Vec<_> = pcm
        .chunks_exact(2)
        .map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0)
        .collect();
    RECOGNIZER.run(load_asr, |engine| {
        let stream = engine.create_stream();
        stream.accept_waveform(16000, &samples);
        engine.decode(&stream);
        stream
            .get_result()
            .map(|r| r.text.trim().to_owned())
            .ok_or_else(|| "千问未返回听写结果，请重新说一次。".into())
    })
}

pub fn synthesize(text: &str, speaker: i32) -> R<Value> {
    if !(3..=102).contains(&speaker) {
        return Err("请选择有效的 Kokoro 中文音色。".into());
    }
    READER.run(load_tts, |engine| {
        let options = GenerationConfig { sid: speaker, ..Default::default() };
        let audio = engine.generate_with_config(text, &options, None::<fn(&[f32], f32) -> bool>)
            .ok_or("Kokoro 未生成声音，请换一段文字重试。")?;
        let samples = audio.samples();
        if samples.is_empty() || samples.len() > 24000 * 120 {
            return Err("Kokoro 生成的音频长度异常。".into());
        }
        let pcm: Vec<u8> = samples.iter()
            .flat_map(|s| ((s.clamp(-1.0, 1.0) * 32767.0).round() as i16).to_le_bytes())
            .collect();
        Ok(json!({"sampleRate":audio.sample_rate(), "pcm":base64::engine::general_purpose::STANDARD.encode(pcm)}))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reject_unknown_speakers_before_loading() {
        for sid in [-1, 0, 2, 103] {
            assert!(synthesize("你好", sid).is_err());
        }
    }

    #[test]
    fn missing_files_do_not_initialize_engine() {
        let empty = tempfile::tempdir().unwrap();
        assert!(check(empty.path(), ASR, QWEN_FILES).is_err());
        assert!(check(empty.path(), TTS, KOKORO_FILES).is_err());
    }

    #[test]
    #[ignore = "需要已安装的本地语音包，仅初始化识别器和创建独立流"]
    fn load_qwen() {
        let engine = load_asr().unwrap();
        let _stream = engine.create_stream();
    }

    #[test]
    #[ignore = "需要 Kokoro 中文包，只核对试听输出，不送入识别器"]
    fn preview_voices() {
        let mut previous = String::new();
        for sid in [3, 57, 58, 102] {
            let reply = synthesize("别着急，我们一起看看下一步。", sid).unwrap();
            assert_eq!(reply["sampleRate"], 24000);
            let data = reply["pcm"].as_str().unwrap();
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(data)
                .unwrap();
            assert!(bytes.len() > 24000 && bytes.len() % 2 == 0);
            assert!(bytes
                .chunks_exact(2)
                .any(|s| i16::from_le_bytes([s[0], s[1]]).unsigned_abs() > 200));
            assert!(previous != data);
            previous = data.to_owned();
        }
    }
}
