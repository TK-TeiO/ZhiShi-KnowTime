//! 仅安装固定的发行包。网页不能指定地址、目录、文件名或命令。
#[path = "voice_packs.rs"]
pub mod packs;
use crate::R;
use reqwest::{Client, StatusCode};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{Read, Seek, Write},
    os::windows::fs::MetadataExt,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};

struct Package {
    title: &'static str,
    url: &'static str,
    sha: &'static str,
    size: u64,
    directory: &'static str,
    files: &'static [(&'static str, u64)],
}

const MODEL: Package = Package {
    title: "千问语音模型",
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25.tar.bz2",
    sha: "393f8a14e2f5fb96746aaab342997a40641001fbd5bf9592a080a8329178ee96",
    size: 878702423,
    directory: "Qwen3-ASR",
    files: &[
        ("conv_frontend.onnx", 44148281), ("decoder.int8.onnx", 755914231),
        ("encoder.int8.onnx", 182491662), ("tokenizer/merges.txt", 1671853),
        ("tokenizer/vocab.json", 2776833), ("tokenizer/tokenizer_config.json", 12487),
    ],
};
const LIB: Package = Package {
    title: "语音运行库",
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-win-x64-shared-MT-Release-lib.tar.bz2",
    sha: "895a0160132486804490370626028fc97eac9c2fa3fcf6284b838ebbe4d15050",
    size: 8720908,
    directory: "runtime",
    files: &[("onnxruntime.dll", 17799168), ("onnxruntime_providers_shared.dll", 104960),
             ("sherpa-onnx-c-api.dll", 5864960)],
};
const TOTAL: u64 = MODEL.size + LIB.size;
const DISK: &str = "无法写入语音包。请确认知时所在目录可写，并留出至少 2.2 GB 空间。";
const NETWORK: &str = "连接模型下载源失败。请检查网络后重试。";
const DAMAGED: &str = "官方语音包校验失败，已停止安装。请重新下载。";
const CANCELLED: &str = "已取消安装。";
static CANCEL: AtomicBool = AtomicBool::new(false);
static STATE: Mutex<Option<Value>> = Mutex::new(None);

pub fn available(root: &Path) -> bool {
    [&LIB, &MODEL].iter().all(|p| {
        p.files.iter().all(|(name, size)| {
            root.join(p.directory)
                .join(name)
                .metadata()
                .is_ok_and(|m| m.is_file() && m.len() == *size)
        })
    })
}

pub fn progress() -> Option<Value> {
    STATE.lock().unwrap().clone()
}
fn report(stage: &str, downloaded: u64, percent: u64) {
    report_total(stage, downloaded, percent, TOTAL)
}
fn report_total(stage: &str, downloaded: u64, percent: u64, total: u64) {
    *STATE.lock().unwrap() = Some(json!({"active":true, "stage":stage, "bytes":downloaded,
        "total":total, "percent":percent.min(99)}));
}

fn check_cancel() -> R<()> {
    if CANCEL.load(Ordering::Relaxed) {
        Err(CANCELLED.into())
    } else {
        Ok(())
    }
}
pub fn cancel() {
    CANCEL.store(true, Ordering::Relaxed);
}
pub fn start() -> R<()> {
    let root = super::models()?;
    let mut state = STATE.lock().unwrap();
    if state.as_ref().is_some_and(|s| s["active"] == true) || available(&root) {
        return Ok(());
    }
    CANCEL.store(false, Ordering::Relaxed);
    *state = Some(
        json!({"active":true, "stage":"正在连接 GitHub", "bytes":0, "total":TOTAL, "percent":0}),
    );
    tauri::async_runtime::spawn(async move {
        let result = install(&root).await;
        *STATE.lock().unwrap() = result.err().map(|msg| json!({"active":false,"error":msg}));
    });
    Ok(())
}

// 即使网络没有返回数据，也能响应取消。
async fn interruptible<T>(fut: impl std::future::Future<Output = reqwest::Result<T>>) -> R<T> {
    let mut future = std::pin::pin!(fut);
    loop {
        check_cancel()?;
        if let Ok(done) = tokio::time::timeout(Duration::from_millis(350), &mut future).await {
            return done.map_err(|_| NETWORK.to_owned());
        }
    }
}

async fn download(client: &Client, p: &Package, file: &mut File, offset: u64, total: u64) -> R<()> {
    let mut received = 0;
    let mut hash = Sha256::new();
    for attempt in 0..3 {
        check_cancel()?;
        let label = if attempt == 0 {
            format!("下载{}", p.title)
        } else {
            format!("网络中断，正在重试 {attempt}/2")
        };
        report_total(
            &label,
            offset + received,
            (offset + received) * (if total == TOTAL { 80 } else { 99 }) / total,
            total,
        );
        let mut request = client.get(p.url);
        if received > 0 {
            request = request.header("Range", format!("bytes={received}-"));
        }
        let Ok(mut response) = interruptible(request.send()).await else {
            continue;
        };
        match response.status() {
            StatusCode::OK => {
                file.rewind().map_err(|_| DISK)?;
                file.set_len(0).map_err(|_| DISK)?;
                received = 0;
                hash = Sha256::new();
            }
            StatusCode::PARTIAL_CONTENT if received > 0 => {
                let expected = format!("bytes {received}-{}/{}", p.size - 1, p.size);
                if response
                    .headers()
                    .get("content-range")
                    .and_then(|v| v.to_str().ok())
                    != Some(expected.as_str())
                {
                    return Err(DAMAGED.into());
                }
            }
            _ => continue,
        }
        if response
            .content_length()
            .is_some_and(|n| n != p.size - received)
        {
            return Err(DAMAGED.into());
        }
        let mut last = 0;
        let label = format!("下载{}", p.title);
        while let Ok(Some(chunk)) = interruptible(response.chunk()).await {
            received += chunk.len() as u64;
            if received > p.size {
                return Err(DAMAGED.into());
            }
            file.write_all(&chunk).map_err(|_| DISK)?;
            hash.update(&chunk);
            if received - last >= 512 * 1024 || received == p.size {
                report_total(
                    &label,
                    offset + received,
                    (offset + received) * (if total == TOTAL { 80 } else { 99 }) / total,
                    total,
                );
                last = received;
            }
        }
        check_cancel()?;
        if received == p.size {
            if super::hex(&hash.finalize()) != p.sha {
                return Err(DAMAGED.into());
            }
            file.rewind().map_err(|_| DISK)?;
            return Ok(());
        }
    }
    check_cancel()?;
    Err(NETWORK.into())
}

// 只写入固定的九个普通文件，压缩包里的路径从不作为写入目标。
fn extract(file: File, p: &Package, staging: &Path) -> R<()> {
    let dest = staging.join(p.directory);
    fs::create_dir_all(&dest).map_err(|_| DISK)?;
    let mut archive = tar::Archive::new(bzip2::read::BzDecoder::new(file).take(1_300_000_000));
    let mut count = 0;
    let mut written = 0;
    let mut buf = vec![0u8; 256 * 1024];
    let label = format!("校验并解压{}", p.title);
    let total: u64 = p.files.iter().map(|x| x.1).sum();
    for entry in archive.entries().map_err(|_| DAMAGED)? {
        check_cancel()?;
        let mut entry = entry.map_err(|_| DAMAGED)?;
        if !entry.header().entry_type().is_file() {
            continue;
        }
        let path = entry.path().map_err(|_| DAMAGED)?;
        let Some(&(name, len)) = p.files.iter().find(|(name, _)| path.ends_with(name)) else {
            continue;
        };
        if entry.size() != len {
            return Err(DAMAGED.into());
        }
        let target = dest.join(name);
        fs::create_dir_all(target.parent().unwrap()).map_err(|_| DISK)?;
        let mut out = File::create_new(target).map_err(|_| DISK)?;
        let mut remaining = len;
        while remaining > 0 {
            check_cancel()?;
            let n = entry.read(&mut buf).map_err(|_| DAMAGED)?;
            if n == 0 {
                return Err(DAMAGED.into());
            }
            out.write_all(&buf[..n]).map_err(|_| DISK)?;
            remaining -= n as u64;
            written += n as u64;
            let pct = if p.directory == "runtime" {
                81
            } else {
                82 + written * 16 / total
            };
            report(&label, TOTAL, pct);
        }
        out.sync_all().map_err(|_| DISK)?;
        count += 1;
    }
    if count != p.files.len() {
        return Err(DAMAGED.into());
    }
    Ok(())
}

fn publish(root: &Path, stage: &Path) -> R<()> {
    if !available(stage) {
        return Err(DAMAGED.into());
    }
    super::verify_runtime(&stage.join("runtime"))?;
    check_cancel()?;
    report("正在安装", TOTAL, 99);
    if !root.try_exists().map_err(|_| DISK)? {
        return fs::rename(stage, root).map_err(|_| DISK.into());
    }
    // 旧包不完整时，保留其他文件。仅在九个目标路径中更新，失败则逆序恢复。
    let old = tempfile::Builder::new()
        .prefix("知时语音备份-")
        .tempdir_in(root)
        .map_err(|_| DISK)?;
    let mut changed = Vec::new();
    let result = (|| -> R<()> {
        for p in [&LIB, &MODEL] {
            for (name, _) in p.files {
                let rel = Path::new(p.directory).join(name);
                let target = root.join(&rel);
                let backup = old.path().join(&rel);
                let mut parent = root.to_owned();
                for part in rel.parent().unwrap().components() {
                    parent.push(part);
                    if !parent.try_exists().map_err(|_| DISK)? {
                        fs::create_dir(&parent).map_err(|_| DISK)?;
                    }
                    check_dir(&parent)?;
                }
                if target.try_exists().map_err(|_| DISK)? {
                    let m = target.symlink_metadata().map_err(|_| DISK)?;
                    if !m.is_file() || m.file_attributes() & 0x400 != 0 {
                        return Err(DISK.into());
                    }
                    fs::create_dir_all(backup.parent().unwrap()).map_err(|_| DISK)?;
                    fs::rename(&target, &backup).map_err(|_| DISK)?;
                }
                changed.push(rel.clone());
                fs::rename(stage.join(&rel), target).map_err(|_| DISK)?;
            }
        }
        Ok(())
    })();
    if result.is_err() {
        for rel in changed.iter().rev() {
            let target = root.join(rel);
            let saved = old.path().join(rel);
            if (target.exists() && fs::rename(&target, stage.join(rel)).is_err())
                || (saved.exists() && fs::rename(saved, &target).is_err())
            {
                let _ = old.keep();
                return Err("安装遇到占用，旧文件保留在语音模型目录的知时语音备份文件夹。".into());
            }
        }
    }
    result
}
fn check_dir(path: &Path) -> R<()> {
    let m = path.symlink_metadata().map_err(|_| DISK)?;
    if !m.is_dir() || m.file_attributes() & 0x400 != 0 {
        return Err("语音目录不能是链接，请检查安装位置。".into());
    }
    Ok(())
}

async fn install(root: &Path) -> R<()> {
    let parent = root.parent().ok_or(DISK)?;
    if root.try_exists().map_err(|_| DISK)? {
        check_dir(root)?;
    }
    let dir = tempfile::Builder::new()
        .prefix(".zhishi-voice-")
        .tempdir_in(parent)
        .map_err(|_| DISK)?;
    let client = Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(18))
        .read_timeout(Duration::from_secs(35))
        .user_agent("ZhiShi-Voice")
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            let url = attempt.url();
            if attempt.previous().len() < 6
                && url.scheme() == "https"
                && url
                    .host_str()
                    .is_some_and(|h| h == "github.com" || h.ends_with(".githubusercontent.com"))
            {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .build()
        .map_err(|_| NETWORK)?;
    let mut lib = tempfile::tempfile_in(dir.path()).map_err(|_| DISK)?;
    let mut model = tempfile::tempfile_in(dir.path()).map_err(|_| DISK)?;
    download(&client, &LIB, &mut lib, 0, TOTAL).await?;
    download(&client, &MODEL, &mut model, LIB.size, TOTAL).await?;
    let target = root.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let ready = dir.path().join("ready");
        extract(lib, &LIB, &ready)?;
        extract(model, &MODEL, &ready)?;
        publish(&target, &ready)
    })
    .await
    .map_err(|_| "语音包安装中断，请重试。")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn incomplete_package_keeps_existing_files() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("语音模型");
        fs::create_dir(&target).unwrap();
        fs::write(target.join("original"), b"keep").unwrap();
        assert!(publish(&target, &dir.path().join("missing")).is_err());
        assert_eq!(fs::read(target.join("original")).unwrap(), b"keep");
        assert!(!available(&target));
    }

    #[test]
    fn invalid_archive_is_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let file = tempfile::tempfile().unwrap();
        assert!(extract(file, &LIB, dir.path()).is_err());
        assert!(!available(dir.path()));
    }

    #[test]
    #[ignore = "下载官方语音包，在独立空目录验证文件、模型加载和模拟音频"]
    fn official_install() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("语音模型");
        let done = std::sync::Arc::new(AtomicBool::new(false));
        let flag = done.clone();
        std::thread::spawn(move || {
            while !flag.load(Ordering::Relaxed) {
                eprintln!("{:?}", progress());
                std::thread::sleep(Duration::from_secs(8));
            }
        });
        let result = tauri::async_runtime::block_on(install(&path));
        done.store(true, Ordering::Relaxed);
        result.unwrap();
        assert!(available(&path));
        std::env::set_var("ZHISHI_TEST_MODELS", &path);
        let engine = super::super::load_asr().unwrap();
        let stream = engine.create_stream();
        stream.accept_waveform(16000, &vec![0.0; 16000]);
        engine.decode(&stream);
        assert!(stream.get_result().is_some());
    }
}
