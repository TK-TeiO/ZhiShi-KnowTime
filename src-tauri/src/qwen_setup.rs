//! Only fixed archives, pinned by digest. No system Python, shell or package manager.
use crate::R;
use reqwest::{Client, StatusCode};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Seek, Write},
    os::windows::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};
use zip::ZipArchive;

const MANIFEST: &str = include_str!("qwen/packages.json");
const PACK: &str = "Qwen3-TTS-0.6B-v1";
const DISK: &str = "无法写入千问朗读包，请确认知时目录可写，并预留 17 GB 空间。";
const BAD: &str = "千问朗读包文件不完整，请重试安装。";
const STOP: &str = "安装已取消。下次安装会复用已下载的文件。";
const DEVICE:&str="当前加速包需要支持 CUDA 的 NVIDIA 显卡（计算能力 7.5、8.0、8.6、8.9 或 9.0，显存至少 4 GB）及兼容驱动。";
static CANCEL: AtomicBool = AtomicBool::new(false);
static STATE: Mutex<Option<Value>> = Mutex::new(None);
pub fn root() -> R<PathBuf> {
    Ok(std::env::current_exe()
        .map_err(|_| DISK)?
        .with_file_name("语音模型")
        .join(PACK))
}
fn receipt() -> String {
    hex(&Sha256::digest(MANIFEST.as_bytes()))
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn plain(path: &Path) -> bool {
    path.symlink_metadata()
        .is_ok_and(|m| m.file_attributes() & 0x400 == 0)
}
pub fn ready(base: &Path) -> bool {
    plain(base) && fs::read_to_string(base.join("installed")).is_ok_and(|s|s==receipt())
    && ["runtime/python.exe","runtime/python312.dll","runtime/Lib/site-packages/torch/lib/torch_cuda.dll",
        "runtime/Lib/site-packages/qwen_tts/core/tokenizer_12hz/modeling_qwen3_tts_tokenizer_v2.py",
        "model/model.safetensors","model/config.json","model/speech_tokenizer/model.safetensors"]
        .iter().all(|f|base.join(f).is_file())
}
pub fn status() -> Value {
    json!({"installed":root().is_ok_and(|r|ready(&r)),"install":STATE.lock().unwrap().clone()})
}
fn update(stage: &str, percent: u64) {
    *STATE.lock().unwrap() = Some(json!({"active":true,"stage":stage,"percent":percent.min(99)}));
}
fn check() -> R<()> {
    if CANCEL.load(Ordering::Relaxed) {
        Err(STOP.into())
    } else {
        Ok(())
    }
}
pub fn cancel() {
    CANCEL.store(true, Ordering::Relaxed);
}
pub fn start() -> R<()> {
    let dest = root()?;
    let mut state = STATE.lock().unwrap();
    if state.as_ref().is_some_and(|s| s["active"] == true) || ready(&dest) {
        return Ok(());
    }
    CANCEL.store(false, Ordering::Relaxed);
    *state = Some(json!({"active":true,"stage":"检查显卡与安装目录","percent":0}));
    tauri::async_runtime::spawn(async move {
        let result = install(dest).await;
        *STATE.lock().unwrap() = result.err().map(|e| json!({"active":false,"error":e}));
    });
    Ok(())
}

fn supported(line: &str) -> bool {
    let Some((cap, memory)) = line.split_once(',') else {
        return false;
    };
    matches!(cap.trim(), "7.5" | "8.0" | "8.6" | "8.9" | "9.0")
        && memory.trim().parse::<u32>().unwrap_or_default() >= 4000
}
async fn gpu() -> R<()> {
    let root = PathBuf::from(std::env::var_os("SystemRoot").ok_or(DEVICE)?);
    let mut cmd = tokio::process::Command::new(root.join("System32/nvidia-smi.exe"));
    cmd.creation_flags(0x08000000).kill_on_drop(true).args([
        "--query-gpu=compute_cap,memory.total",
        "--format=csv,noheader,nounits",
    ]);
    let out = tokio::time::timeout(Duration::from_secs(12), cmd.output())
        .await
        .map_err(|_| DEVICE)?
        .map_err(|_| DEVICE)?;
    if !out.status.success()
        || !String::from_utf8_lossy(&out.stdout)
            .lines()
            .next()
            .is_some_and(supported)
    {
        return Err(DEVICE.into());
    }
    Ok(())
}
fn folder(path: &Path) -> R<()> {
    fs::create_dir_all(path).map_err(|_| DISK)?;
    if !plain(path) {
        return Err(DISK.into());
    }
    Ok(())
}
fn package_path(cache: &Path, p: &Value) -> PathBuf {
    cache.join(format!("{}.part", p["sha"].as_str().unwrap()))
}
fn size(p: &Value) -> u64 {
    p["bytes"].as_u64().unwrap()
}
fn download_urls(p: &Value) -> Vec<String> {
    let url = p["url"].as_str().unwrap().to_owned();
    let mut urls = vec![url.clone()];
    if p["kind"] == "model" {
        urls.push(format!(
            "https://modelscope.cn/models/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice/resolve/master/{}",
            p["path"].as_str().unwrap()
        ));
    } else if url.starts_with("https://download-r2.pytorch.org/") {
        urls.push(url.replace("download-r2.", "download."));
    }
    urls
}
async fn until_cancel<T>(task: impl std::future::Future<Output = reqwest::Result<T>>) -> R<T> {
    let mut job = std::pin::pin!(task);
    loop {
        check()?;
        if let Ok(r) = tokio::time::timeout(Duration::from_millis(400), &mut job).await {
            return r.map_err(|_| "连接中断".to_owned());
        }
    }
}
fn verify(f: &mut File, p: &Value) -> R<bool> {
    f.rewind().map_err(|_| DISK)?;
    let mut sum = Sha256::new();
    let mut buf = vec![0; 1024 * 1024];
    loop {
        check()?;
        let n = f.read(&mut buf).map_err(|_| DISK)?;
        if n == 0 {
            break;
        }
        sum.update(&buf[..n]);
    }
    f.rewind().map_err(|_| DISK)?;
    Ok(hex(&sum.finalize()) == p["sha"].as_str().unwrap())
}
async fn fetch(client: &Client, cache: &Path, p: &Value, done: u64, total: u64) -> R<File> {
    let path = package_path(cache, p);
    let name = p["path"].as_str().unwrap();
    let label = if p["kind"] == "model" {
        "千问原权重与分词器"
    } else if name.starts_with("torch-") {
        "CUDA 运行库"
    } else {
        "语音运行环境"
    };
    if path.exists() && !plain(&path) {
        return Err(DISK.into());
    }
    let mut f = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .share_mode(0)
        .custom_flags(0x00200000)
        .open(&path)
        .map_err(|_| DISK)?;
    let urls = download_urls(p);
    let mut last_issue = "网络连接失败";
    for attempt in 0..5 {
        check()?;
        let mut at = f.metadata().map_err(|_| DISK)?.len();
        if at == size(p) {
            update(&format!("检查{label}"), (done + at) * 64 / total);
            if verify(&mut f, p)? {
                return Ok(f);
            }
            last_issue = "文件与原版不一致";
        }
        if at >= size(p) {
            f.set_len(0).map_err(|_| DISK)?;
            at = 0;
        }
        if attempt == 4 {
            break;
        }
        update(&format!("下载{label}"), (done + at) * 64 / total);
        let mut req = client.get(&urls[attempt % urls.len()]);
        if at > 0 {
            req = req.header("Range", format!("bytes={at}-"));
        }
        let Ok(mut resp) = until_cancel(req.send()).await else {
            continue;
        };
        match resp.status() {
            StatusCode::OK => {
                at = 0;
                f.set_len(0).map_err(|_| DISK)?;
            }
            StatusCode::PARTIAL_CONTENT if at > 0 => {
                let range = format!("bytes {at}-{}/{}", size(p) - 1, size(p));
                if resp
                    .headers()
                    .get("content-range")
                    .and_then(|s| s.to_str().ok())
                    != Some(range.as_str())
                {
                    continue;
                }
            }
            StatusCode::RANGE_NOT_SATISFIABLE => {
                f.set_len(0).map_err(|_| DISK)?;
                continue;
            }
            _ => continue,
        }
        if resp.content_length().is_some_and(|n| n != size(p) - at) {
            continue;
        }
        f.seek(std::io::SeekFrom::Start(at)).map_err(|_| DISK)?;
        let mut last = at;
        while let Ok(Some(chunk)) = until_cancel(resp.chunk()).await {
            if chunk.len() as u64 > size(p) - at {
                return Err(BAD.into());
            }
            f.write_all(&chunk).map_err(|_| DISK)?;
            at += chunk.len() as u64;
            if at - last >= 4 * 1024 * 1024 {
                update(
                    &format!(
                        "下载{label} · {:.2} / {:.2} GB",
                        (done + at) as f64 / 1e9,
                        total as f64 / 1e9
                    ),
                    (done + at) * 64 / total,
                );
                last = at;
            }
        }
        f.sync_all().map_err(|_| DISK)?;
    }
    check()?;
    Err(format!(
        "{label}{last_issue}，请检查网络后重试。已下载的完整文件会保留。"
    ))
}
fn copy(reader: &mut impl Read, dest: &Path, bytes: u64, mut progress: impl FnMut(u64)) -> R<()> {
    fs::create_dir_all(dest.parent().ok_or(DISK)?).map_err(|_| DISK)?;
    let mut f = File::create_new(dest).map_err(|_| DISK)?;
    let mut buf = vec![0; 128 * 1024];
    let mut count = 0;
    loop {
        check()?;
        let n = reader.read(&mut buf).map_err(|_| BAD)?;
        if n == 0 {
            break;
        }
        count += n as u64;
        if count > bytes {
            return Err(BAD.into());
        }
        f.write_all(&buf[..n]).map_err(|_| DISK)?;
        progress(n as u64);
    }
    if count != bytes {
        return Err(BAD.into());
    }
    Ok(())
}
fn expand(files: Vec<(Value, File)>, dest: &Path) -> R<()> {
    let mut written = 0u64;
    let mut next = 0;
    let mut progress = |n: u64| {
        written += n;
        if written >= next {
            update(
                &format!("安装加速引擎和模型 · 已展开 {:.2} GB", written as f64 / 1e9),
                64 + (written * 34 / 10_000_000_000).min(34),
            );
            next = written + 16777216;
        }
    };
    for (p, mut f) in files {
        check()?;
        if p["kind"] == "model" {
            copy(
                &mut f,
                &dest.join("model").join(p["path"].as_str().unwrap()),
                size(&p),
                &mut progress,
            )?;
            continue;
        }
        let mut base = dest.join("runtime");
        if p["kind"] == "wheel" {
            base.push("Lib/site-packages");
        }
        let mut zip = ZipArchive::new(f).map_err(|_| BAD)?;
        let mut limit = 8_000_000_000u64;
        for idx in 0..zip.len() {
            check()?;
            let mut entry = zip.by_index(idx).map_err(|_| BAD)?;
            if entry.is_dir() {
                continue;
            }
            let rel = entry.enclosed_name().ok_or(BAD)?;
            let bytes = entry.size();
            if entry.is_symlink() || entry.name().map_err(|_| BAD)?.contains(':') || bytes > limit {
                return Err(BAD.into());
            }
            limit -= bytes;
            copy(&mut entry, &base.join(rel), bytes, &mut progress)?;
        }
    }
    fs::write(dest.join("installed"), receipt()).map_err(|_| DISK)?;
    if !ready(dest) {
        return Err(BAD.into());
    }
    Ok(())
}
async fn install(dest: PathBuf) -> R<()> {
    gpu().await?;
    let parent = dest.parent().ok_or(DISK)?;
    let store = parent.parent().ok_or(DISK)?.join("语音模型下载");
    let cache = store.join(PACK);
    for path in [parent, &store, &cache] {
        folder(path)?;
    }
    if dest.exists() && (!plain(&dest) || !dest.join("installed").is_file()) {
        return Err("千问朗读目录已被其他文件占用，请检查安装目录。".into());
    }
    let client = Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(25))
        .read_timeout(Duration::from_secs(50))
        .user_agent("ZhiShi-Voice/1")
        .build()
        .map_err(|_| BAD)?;
    let list: Vec<Value> = serde_json::from_str(MANIFEST).map_err(|_| BAD)?;
    let total = list.iter().map(size).sum();
    let mut done = 0;
    let mut files = Vec::new();
    for p in &list {
        let f = fetch(&client, &cache, p, done, total).await?;
        files.push((p.clone(), f));
        done += size(p);
    }
    let stage = tempfile::Builder::new()
        .prefix(".tts-stage-")
        .tempdir_in(parent)
        .map_err(|_| DISK)?;
    let path = stage.path().to_owned();
    tauri::async_runtime::spawn_blocking(move || expand(files, &path))
        .await
        .map_err(|_| BAD)??;
    check()?;
    update("正在启用千问朗读", 99);
    let backup = stage.path().with_extension("previous");
    let replacing = dest.exists();
    if replacing {
        fs::rename(&dest, &backup).map_err(|_| DISK)?;
    }
    if fs::rename(stage.path(), &dest).is_err() {
        if replacing {
            let _ = fs::rename(&backup, &dest);
        }
        return Err(DISK.into());
    }
    for p in &list {
        let _ = fs::remove_file(package_path(&cache, p));
    }
    let _ = fs::remove_dir(cache);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn official_packages_are_fixed_and_complete() {
        let files: Vec<Value> = serde_json::from_str(MANIFEST).unwrap();
        assert_eq!(files.len(), 40);
        let mut paths = std::collections::HashSet::new();
        for file in &files {
            let path = file["path"].as_str().unwrap();
            assert!(paths.insert(path));
            assert!(file["sha"]
                .as_str()
                .is_some_and(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit())));
            assert!(size(file) > 0 && !path.contains("..") && !Path::new(path).is_absolute());
            for url in download_urls(file) {
                let u = reqwest::Url::parse(&url).unwrap();
                assert_eq!(u.scheme(), "https");
                assert!(matches!(
                    u.host_str(),
                    Some(
                        "files.pythonhosted.org"
                            | "www.python.org"
                            | "huggingface.co"
                            | "modelscope.cn"
                            | "download-r2.pytorch.org"
                            | "download.pytorch.org"
                    )
                ));
            }
        }
        assert!(paths.contains("speech_tokenizer/model.safetensors"));
        assert!(paths.contains("model.safetensors"));
    }
    #[test]
    fn acceleration_requires_a_supported_gpu() {
        assert!(supported("7.5, 6144"));
        assert!(supported("8.9, 12282"));
        assert!(!supported("6.1, 8192"));
        assert!(!supported("7.5, 2048"));
        assert!(!supported("unknown"));
    }
}
