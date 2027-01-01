//! Windows 本地语音。设备和回放由前端持有，模型只接收内存中的单声道采样。
#[path = "voice_files.rs"]
mod files;
#[path = "voice_host.rs"]
pub mod host;
#[path = "voice_native.rs"]
pub mod native;
use crate::R;
#[path = "voice_install.rs"]
pub mod install;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sherpa_onnx::{OfflineQwen3ASRModelConfig, OfflineRecognizer, OfflineRecognizerConfig};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};

const ASR: &str = "Qwen3-ASR";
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
    verify_runtime(&dir)?;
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
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn verify_runtime(dir: &Path) -> R<()> {
    for (name, expected) in RUNTIME {
        let data = std::fs::read(dir.join(name))
            .map_err(|_| "请到「设置 → 桌宠与语音」一键安装语音包。")?;
        if hex(&Sha256::digest(data)) != *expected {
            return Err("语音运行库与版本不匹配，请重新安装语音包。".into());
        }
    }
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
            "缺少 {name} 文件，请到「设置 → 桌宠与语音」一键安装语音包。"
        ))
    }
}

pub fn status() -> Value {
    let root = models();
    let config = host::settings();
    json!({
        "asr":root.as_ref().is_ok_and(|r| install::available(r)||install::packs::ready(r,config["model"].as_str().unwrap_or(""))), "local":config,
        "install":install::progress(),
        "asrState":if config["model"]!="small"{match config["device"].as_str(){Some("正在加载")=>"busy",Some("按需启动")=>"idle",Some("加载失败")=>"error",_=>"loaded"}}else{match RECOGNIZER.0.try_lock(){
            Ok(guard) if guard.is_some()=>"loaded",
            Ok(_)=>"idle",
            Err(std::sync::TryLockError::WouldBlock)=>"busy",
            Err(_)=>"error",
        }}
    })
}

fn file(dir: &Path, name: &str) -> String {
    dir.join(name).to_string_lossy().into_owned()
}

// 麦克风和共享对白串行使用识别器，避免重复加载。最后一轮结束后限时释放模型内存。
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_files_do_not_initialize_engine() {
        let empty = tempfile::tempdir().unwrap();
        assert!(check(empty.path(), ASR, QWEN_FILES).is_err());
    }

    #[test]
    #[ignore = "需要已安装的本地语音包，仅初始化识别器和创建独立流"]
    fn load_qwen() {
        let engine = load_asr().unwrap();
        let _stream = engine.create_stream();
    }
}
